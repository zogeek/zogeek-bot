import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  type Guild,
  type GuildChannel,
  type GuildChannelCreateOptions,
} from 'discord.js';
import { z } from 'zod';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { missingPermissions } from '../../lib/permissions';
import { SENSITIVE } from '../../lib/roles';

const SAVED_TYPES = [
  ChannelType.GuildCategory,
  ChannelType.GuildText,
  ChannelType.GuildVoice,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
  ChannelType.GuildStageVoice,
] as const;

/** Limite de Discord. */
const MEMBERS_PER_REQUEST = 100;

const permissions = z.string().regex(/^\d+$/);

export const snapshotSchema = z.object({
  roles: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      color: z.number(),
      hoist: z.boolean(),
      mentionable: z.boolean(),
      permissions,
    }),
  ),
  channels: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      type: z.literal(SAVED_TYPES),
      parentId: z.string().nullable(),
      topic: z.string().nullable(),
      nsfw: z.boolean(),
      slowmode: z.number(),
      userLimit: z.number(),
      overwrites: z.array(
        z.object({
          id: z.string(),
          type: z.enum(OverwriteType),
          allow: permissions,
          deny: permissions,
        }),
      ),
    }),
  ),
});
export type Snapshot = z.infer<typeof snapshotSchema>;
type SavedChannel = Snapshot['channels'][number];

/** Copie les rôles et les salons. Les messages et les membres ne sont pas sauvegardés. */
export function takeSnapshot(guild: Guild, ignoredChannels: ReadonlySet<string>): Snapshot {
  const roles = [...guild.roles.cache.values()]
    // Les rôles gérés appartiennent à un bot ou aux boosts : impossible de les recréer.
    .filter((role) => role.id !== guild.id && !role.managed)
    .sort((a, b) => b.position - a.position)
    .map((role) => ({
      id: role.id,
      name: role.name,
      color: role.colors.primaryColor,
      hoist: role.hoist,
      mentionable: role.mentionable,
      permissions: role.permissions.bitfield.toString(),
    }));

  const channels: SavedChannel[] = [];
  // Un salon recréé arrive en bas : garder ici l'ordre affiché sur le serveur.
  const ordered = [...guild.channels.cache.values()]
    .filter((channel) => !channel.isThread())
    .sort((a, b) => a.rawPosition - b.rawPosition);
  for (const channel of ordered) {
    if (ignoredChannels.has(channel.id)) continue;
    const type = SAVED_TYPES.find((saved) => saved === channel.type);
    if (type === undefined) continue;
    channels.push({
      id: channel.id,
      name: channel.name,
      type,
      parentId: channel.parentId,
      topic: 'topic' in channel ? channel.topic : null,
      nsfw: 'nsfw' in channel ? channel.nsfw : false,
      slowmode: 'rateLimitPerUser' in channel ? (channel.rateLimitPerUser ?? 0) : 0,
      userLimit: 'userLimit' in channel ? channel.userLimit : 0,
      overwrites: [...channel.permissionOverwrites.cache.values()].map((overwrite) => ({
        id: overwrite.id,
        type: overwrite.type,
        allow: overwrite.allow.bitfield.toString(),
        deny: overwrite.deny.bitfield.toString(),
      })),
    });
  }
  return { roles, channels };
}

/** Ce qui manque sur le serveur. Un élément renommé garde son ID : il ne manque pas. */
export function findMissing(guild: Guild, snapshot: Snapshot) {
  // Un élément reconnu à son ID ne peut pas en remplacer un autre du même nom.
  const known = (saved: { id: string }[], cache: { has(id: string): boolean }) =>
    new Set(saved.map(({ id }) => id).filter((id) => cache.has(id)));
  const takenRoles = known(snapshot.roles, guild.roles.cache);
  const takenChannels = known(snapshot.channels, guild.channels.cache);
  const roleIds = new Map<string, string>([[guild.id, guild.id]]);
  const roles = snapshot.roles.filter((saved) => {
    const existing =
      guild.roles.cache.get(saved.id) ??
      guild.roles.cache.find(
        (role) => role.name === saved.name && !role.managed && !takenRoles.has(role.id),
      );
    if (existing) {
      roleIds.set(saved.id, existing.id);
      takenRoles.add(existing.id);
    }
    return !existing;
  });

  const savedNames = new Map(snapshot.channels.map((channel) => [channel.id, channel.name]));
  const channelIds = new Map<string, string>();
  const channels = snapshot.channels.filter((saved) => {
    const parentName = saved.parentId ? savedNames.get(saved.parentId) : undefined;
    const existing =
      guild.channels.cache.get(saved.id) ??
      guild.channels.cache.find(
        (channel) =>
          channel.name === saved.name &&
          channel.type === saved.type &&
          !takenChannels.has(channel.id) &&
          channel.parent?.name === parentName,
      );
    if (existing) {
      channelIds.set(saved.id, existing.id);
      takenChannels.add(existing.id);
    }
    return !existing;
  });
  return { roles, channels, roleIds, channelIds };
}

/** Pouvoirs de modération qu'un rôle recréé ne reçoit qu'une fois à sa place. */
const HELD_BITS = [
  ...SENSITIVE,
  PermissionFlagsBits.ViewAuditLog,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ManageEvents,
  PermissionFlagsBits.ManageGuildExpressions,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.MuteMembers,
  PermissionFlagsBits.DeafenMembers,
].reduce((bits, bit) => bits | bit, 0n);

/** Interdictions qui rendent un salon privé ou en lecture seule. */
const ACCESS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
];

/**
 * Le bot ne peut pas interdire une permission qu'il n'a pas lui-même : le salon serait
 * recréé sans cette interdiction, donc ouvert à tous. Refuser avant de recréer quoi que ce soit.
 */
export function assertCanRestoreAccess(guild: Guild, channels: SavedChannel[]): void {
  const own = guild.members.me?.permissions ?? new PermissionsBitField();
  const denied = channels
    .flatMap((channel) => channel.overwrites)
    .reduce((bits, { deny }) => bits | BigInt(deny), 0n);
  const missing = ACCESS.filter((bit) => (denied & bit) !== 0n && !own.has(bit));
  if (missing.length > 0) {
    throw new UserError(
      'Des salons privés seraient recréés ouverts à tous. ' +
        missingPermissions(new PermissionsBitField(missing).toArray(), 'serveur'),
    );
  }
}

/**
 * Rôles reconnus à leur seul nom, mais plus bas que dans la sauvegarde. Un modérateur a pu créer
 * ou se donner un tel rôle : il ne remplace pas l'original.
 */
function findLowered(
  guild: Guild,
  snapshot: Snapshot,
  roleIds: ReadonlyMap<string, string>,
): Set<string> {
  const lowered = new Set<string>();
  snapshot.roles.forEach((saved, index) => {
    const role = guild.roles.cache.get(roleIds.get(saved.id) ?? '');
    if (!role || role.id === saved.id) return;
    const dominated = snapshot.roles.slice(index + 1).map(({ id }) => guild.roles.cache.get(id));
    if (dominated.some((other) => other && other.position >= role.position)) lowered.add(role.id);
  });
  return lowered;
}

interface RestoreResult {
  roles: number;
  channels: number;
  failed: number;
  /** Rôles plus bas que dans la sauvegarde : recréés sans tous leurs pouvoirs, ou sans accès. */
  limited: string[];
}

/** Recrée ce qui manque. Ne supprime et ne modifie jamais l'existant. */
export async function restoreSnapshot(guild: Guild, snapshot: Snapshot): Promise<RestoreResult> {
  const missing = findMissing(guild, snapshot);
  assertCanRestoreAccess(guild, missing.channels);
  const { roleIds, channelIds } = missing;
  const result: RestoreResult = { roles: 0, channels: 0, failed: 0, limited: [] };
  const reason = "Restauration d'une sauvegarde";

  // Le bot ne peut pas donner une permission qu'il n'a pas lui-même.
  const own = guild.members.me?.permissions ?? new PermissionsBitField();
  const allowed = (bits: string) =>
    own.has(PermissionFlagsBits.Administrator) ? BigInt(bits) : BigInt(bits) & own.bitfield;

  // Dans un salon, « Gérer les rôles » est réservé aux administrateurs : Discord refuserait le salon.
  const allowedInChannel = (bits: string) =>
    own.has(PermissionFlagsBits.Administrator)
      ? BigInt(bits)
      : allowed(bits) & ~PermissionFlagsBits.ManageRoles;

  const attempt = async (name: string, create: () => Promise<void>) => {
    try {
      await create();
    } catch (error) {
      result.failed++;
      logger.warn({ err: error, guildId: guild.id, name }, 'Élément non restauré');
    }
  };

  const lowered = findLowered(guild, snapshot, roleIds);
  const createdRoles = new Set<string>();
  // Un nouveau rôle arrive tout en bas, où un modérateur pourrait se le donner : ses permissions
  // sensibles attendent qu'il soit à sa place. Créer du plus haut au plus bas garde l'ordre.
  for (const role of missing.roles) {
    await attempt(role.name, async () => {
      const created = await guild.roles.create({
        name: role.name,
        colors: { primaryColor: role.color },
        hoist: role.hoist,
        mentionable: role.mentionable,
        permissions: allowed(role.permissions) & ~HELD_BITS,
        reason,
      });
      roleIds.set(role.id, created.id);
      createdRoles.add(created.id);
      result.roles++;
    });
  }

  const limited = new Set<string>();
  const placed = await placeRoles(guild, snapshot, roleIds, createdRoles);
  for (const role of missing.roles) {
    const id = roleIds.get(role.id);
    const wanted = allowed(role.permissions);
    if (!id || (wanted & HELD_BITS) === 0n) continue;
    try {
      if (!placed.has(id)) throw new Error('Rôle impossible à remettre à sa place');
      await guild.roles.edit(id, { permissions: wanted, reason });
    } catch (error) {
      limited.add(role.name);
      logger.warn({ err: error, guildId: guild.id, name: role.name }, 'Rôle restauré limité');
    }
  }

  // Trop bas, un rôle peut être pris par un modérateur : ne pas lui ouvrir de salon non plus.
  const misplaced = new Set([...lowered, ...[...createdRoles].filter((id) => !placed.has(id))]);
  for (const { id, name } of snapshot.roles) {
    const opensChannel = missing.channels.some(({ overwrites }) =>
      overwrites.some(
        (overwrite) => overwrite.id === id && allowedInChannel(overwrite.allow) !== 0n,
      ),
    );
    if (opensChannel && misplaced.has(roleIds.get(id) ?? '')) limited.add(name);
  }
  result.limited = [...limited];

  await loadMembers(guild, missing.channels);

  // Les catégories d'abord : les autres salons s'y rangent.
  const ordered = [...missing.channels].sort(
    (a, b) =>
      Number(b.type === ChannelType.GuildCategory) - Number(a.type === ChannelType.GuildCategory),
  );
  for (const channel of ordered) {
    await attempt(channel.name, async () => {
      const created = await guild.channels.create(
        channelOptions(guild, channel, {
          roleIds,
          channelIds,
          misplaced,
          allowed: allowedInChannel,
          reason,
        }),
      );
      channelIds.set(channel.id, created.id);
      result.channels++;
      await denyAbsent(guild, created, channel, { allowed: allowedInChannel, reason });
    });
  }
  return result;
}

/**
 * Remet les rôles recréés juste au-dessus de tous ceux qu'ils dominaient dans la sauvegarde.
 * Renvoie ceux qui ont retrouvé leur place : le bot ne peut rien placer au-dessus de son rôle.
 */
async function placeRoles(
  guild: Guild,
  snapshot: Snapshot,
  roleIds: ReadonlyMap<string, string>,
  created: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const placed = new Set<string>();
  const top = guild.members.me?.roles.highest.id;
  if (created.size === 0 || !top) return placed;
  // Du plus bas au plus haut, @everyone compris.
  const order = [...guild.roles.cache.values()]
    .sort((a, b) => a.position - b.position)
    .map(({ id }) => id)
    .filter((id) => !created.has(id));
  let below = guild.id;
  for (const saved of snapshot.roles.toReversed()) {
    const id = roleIds.get(saved.id);
    if (!id) continue;
    if (created.has(id)) {
      const ceiling = order.indexOf(top);
      const wanted = order.indexOf(below) + 1;
      order.splice(Math.min(wanted, ceiling), 0, id);
      // Hors de portée : les rôles qui le dominaient le sont aussi.
      if (wanted > ceiling) continue;
      placed.add(id);
    }
    // Un rôle descendu depuis ne doit pas entraîner plus bas ceux qui le dominaient.
    if (order.indexOf(id) > order.indexOf(below)) below = id;
  }
  try {
    // Sans le rôle du bot ni ceux au-dessus : s'ils ont des positions espacées, les renuméroter
    // reviendrait à les déplacer, et Discord refuserait toute la demande.
    const movable = order.slice(0, order.indexOf(top));
    await guild.roles.setPositions(movable.map((role, position) => ({ role, position })));
    return placed;
  } catch (error) {
    logger.warn({ err: error, guildId: guild.id }, 'Rôles restaurés non remis à leur place');
    return new Set();
  }
}

/** Charge les membres cités dans les permissions : après un redémarrage, le cache est presque vide. */
async function loadMembers(guild: Guild, channels: SavedChannel[]): Promise<void> {
  const ids = channels
    .flatMap((channel) => channel.overwrites)
    .filter(({ id, type }) => type === OverwriteType.Member && !guild.members.cache.has(id))
    .map(({ id }) => id);
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += MEMBERS_PER_REQUEST) {
    const user = unique.slice(i, i + MEMBERS_PER_REQUEST);
    try {
      await guild.members.fetch({ user, time: 15_000 });
    } catch (error) {
      logger.warn({ err: error, guildId: guild.id }, 'Membres non chargés pour la restauration');
    }
  }
}

/**
 * Remet les interdictions des membres absents : sinon, le salon leur serait ouvert à leur retour.
 * Une par une, après la création : si Discord en refuse une, le salon est quand même recréé.
 */
async function denyAbsent(
  guild: Guild,
  created: GuildChannel,
  { overwrites }: SavedChannel,
  { allowed, reason }: { allowed: (bits: string) => bigint; reason: string },
): Promise<void> {
  for (const { id, type, deny } of overwrites) {
    if (type !== OverwriteType.Member || guild.members.cache.has(id)) continue;
    const denied = new PermissionsBitField(allowed(deny)).toArray();
    if (denied.length === 0) continue;
    try {
      await created.permissionOverwrites.create(
        id,
        Object.fromEntries(denied.map((name) => [name, false])),
        { type, reason },
      );
    } catch (error) {
      logger.warn(
        { err: error, guildId: guild.id, channelId: created.id, userId: id },
        "Interdiction d'un membre absent non remise",
      );
    }
  }
}

function channelOptions(
  guild: Guild,
  channel: SavedChannel,
  context: {
    roleIds: ReadonlyMap<string, string>;
    channelIds: ReadonlyMap<string, string>;
    /** Rôles à qui ne rien autoriser. Leurs interdictions sont gardées. */
    misplaced: ReadonlySet<string>;
    allowed: (bits: string) => bigint;
    reason: string;
  },
): GuildChannelCreateOptions {
  const { roleIds, channelIds, misplaced, allowed, reason } = context;
  const overwrites = channel.overwrites.flatMap(({ id, type, allow, deny }) => {
    // Un rôle géré (bot, boosts) n'est pas dans la sauvegarde, mais il garde son ID.
    const present = type === OverwriteType.Role ? guild.roles.cache : guild.members.cache;
    const known = type === OverwriteType.Role ? roleIds.get(id) : undefined;
    const target = known ?? (present.has(id) ? id : undefined);
    if (!target) return [];
    const granted = misplaced.has(target) ? 0n : allowed(allow);
    return [{ id: target, type, allow: granted, deny: allowed(deny) }];
  });
  const isVoice =
    channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice;
  const isCategory = channel.type === ChannelType.GuildCategory;
  return {
    name: channel.name,
    type: channel.type,
    parent: channel.parentId ? channelIds.get(channel.parentId) : undefined,
    permissionOverwrites: overwrites,
    reason,
    ...(!isCategory && { nsfw: channel.nsfw, rateLimitPerUser: channel.slowmode }),
    ...(!isCategory && !isVoice && { topic: channel.topic ?? undefined }),
    ...(isVoice && { userLimit: channel.userLimit }),
  };
}
