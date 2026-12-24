import {
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  type CategoryChannel,
  type Guild,
  type VoiceChannel,
} from 'discord.js';

import { missingPermissions } from '../../lib/permissions';

const {
  Administrator,
  Connect,
  ManageChannels,
  ManageRoles,
  MoveMembers,
  SendMessages,
  Speak,
  Stream,
  ViewChannel,
} = PermissionFlagsBits;

export const MEMBER_ACCESS = ViewChannel | Connect;
const BOT_ACCESS = MEMBER_ACCESS | ManageChannels | MoveMembers;
/** Un membre qui a l'un de ces pouvoirs fait partie de l'équipe. */
export const STAFF = ManageChannels | MoveMembers;

/** Interdictions à ne jamais perdre en copiant un salon, par exemple celles d'un rôle muet. */
const PROTECTED = MEMBER_ACCESS | Speak | Stream | SendMessages;

export interface Overwrite {
  id: string;
  type: OverwriteType;
  allow: bigint;
  deny: bigint;
}

export function readOverwrites(channel: VoiceChannel | CategoryChannel): Overwrite[] {
  return [...channel.permissionOverwrites.cache.values()].map(({ id, type, allow, deny }) => ({
    id,
    type,
    allow: allow.bitfield,
    deny: deny.bitfield,
  }));
}

/** Autorise `bits` à cette cible, en gardant ses autres permissions. */
export function grant(
  overwrites: Overwrite[],
  id: string,
  type: OverwriteType,
  bits: bigint,
): Overwrite[] {
  const current = overwrites.find((overwrite) => overwrite.id === id);
  return [
    ...overwrites.filter((overwrite) => overwrite.id !== id),
    { id, type, allow: (current?.allow ?? 0n) | bits, deny: (current?.deny ?? 0n) & ~bits },
  ];
}

/** Discord refuse qu'un bot règle une permission qu'il n'a pas lui-même sur le serveur. */
export function grantable(guild: Guild): bigint {
  const own = guild.members.me?.permissions ?? new PermissionsBitField();
  if (own.has(Administrator)) return PermissionsBitField.All;
  return own.bitfield & ~ManageRoles;
}

/** Sans les permissions que le bot n'a pas : Discord refuserait tout le salon. */
export const copyOverwrites = (hub: Overwrite[], allowed: bigint): Overwrite[] =>
  hub.map((overwrite) => ({
    ...overwrite,
    allow: overwrite.allow & allowed,
    deny: overwrite.deny & allowed,
  }));

/** Permissions d'un nouveau salon : celles du salon de création, plus l'accès du membre. */
export function initialOverwrites(
  hub: Overwrite[],
  options: { ownerId: string; botId: string; allowed: bigint },
): Overwrite[] {
  const { ownerId, botId, allowed } = options;
  const withOwner = grant(
    copyOverwrites(hub, allowed),
    ownerId,
    OverwriteType.Member,
    MEMBER_ACCESS,
  );
  return grant(withOwner, botId, OverwriteType.Member, BOT_ACCESS);
}

/** Ferme le salon à tous les rôles, sauf à ceux de l'équipe. Les membres invités gardent l'accès. */
export function lockedOverwrites(
  current: Overwrite[],
  everyoneId: string,
  staffRoles: string[],
): Overwrite[] {
  const everyone = current.some(({ id }) => id === everyoneId)
    ? current
    : [...current, { id: everyoneId, type: OverwriteType.Role, allow: 0n, deny: 0n }];
  const closed = everyone.map((overwrite) =>
    overwrite.type === OverwriteType.Role
      ? { ...overwrite, allow: overwrite.allow & ~Connect, deny: overwrite.deny | Connect }
      : overwrite,
  );
  return staffRoles.reduce((all, id) => grant(all, id, OverwriteType.Role, Connect), closed);
}

/**
 * Rend aux rôles le seul droit d'entrer, celui du salon de création : `lockedOverwrites` n'a changé
 * que lui. Le reste a pu être réglé par l'équipe, par exemple avec `/lock` : le propriétaire du
 * salon ne doit pas pouvoir l'annuler.
 */
export function unlockedOverwrites(
  current: Overwrite[],
  hub: Overwrite[],
  allowed: bigint,
): Overwrite[] {
  const isRole = ({ type }: Overwrite) => type === OverwriteType.Role;
  const origin = new Map(
    copyOverwrites(hub, allowed).map((overwrite) => [overwrite.id, overwrite]),
  );
  const known = new Set(current.map(({ id }) => id));
  const added = hub
    .filter((overwrite) => isRole(overwrite) && !known.has(overwrite.id))
    .map((overwrite) => ({ ...overwrite, allow: 0n, deny: 0n }));
  return [...current, ...added]
    .map((overwrite) => {
      if (!isRole(overwrite)) return overwrite;
      const { allow = 0n, deny = 0n } = origin.get(overwrite.id) ?? {};
      return {
        ...overwrite,
        allow: (overwrite.allow & ~Connect) | (allow & Connect),
        deny: (overwrite.deny & ~Connect) | (deny & Connect),
      };
    })
    .filter((overwrite) => !isRole(overwrite) || (overwrite.allow | overwrite.deny) !== 0n);
}

export function staffRoles(guild: Guild): string[] {
  return guild.roles.cache
    .filter((role) => role.id !== guild.id && !role.managed && role.permissions.any(STAFF))
    .map((role) => role.id);
}

/** Raison pour laquelle le bot ne peut pas créer de salons à partir de celui-ci, ou `null`. */
export function hubProblem(hub: VoiceChannel): string | null {
  const { me } = hub.guild.members;
  if (!me) return 'Je ne retrouve pas mes permissions sur ce serveur. Réessaie dans un instant.';
  // Sur le serveur : Discord refuse sinon de les régler dans le nouveau salon.
  const denied = readOverwrites(hub).reduce((bits, { deny }) => bits | deny, 0n) & PROTECTED;
  const missing = me.permissions.missing(BOT_ACCESS | ManageRoles | denied);
  if (missing.length > 0) {
    return missingPermissions(missing, 'serveur');
  }
  const missingHere = hub.permissionsFor(me).missing(BOT_ACCESS);
  if (missingHere.length > 0) {
    return `Je ne peux pas utiliser ${hub}. ${missingPermissions(missingHere)}`;
  }
  return null;
}
