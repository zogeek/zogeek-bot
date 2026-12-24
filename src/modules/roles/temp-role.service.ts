import type { Guild, GuildMember, PartialGuildMember, Role } from 'discord.js';
import { z } from 'zod';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { defineTask } from '../../core/module';
import { cancelTask, scheduleTask } from '../../core/scheduler';
import { discordTransaction, prisma } from '../../database/client';
import type { Prisma, TempRole } from '../../generated/prisma/client';
import { isGone } from '../../lib/discord-errors';
import { paginate } from '../../lib/pagination';
import { roleProblem } from '../../lib/roles';
import { announceEnd, reportStuck } from './temp-role.message';

type Key = Pick<TempRole, 'guildId' | 'userId' | 'roleId'>;
type Db = Prisma.TransactionClient;

const taskKey = ({ guildId, userId, roleId }: Key) => `${guildId}:${userId}:${roleId}`;

/** Un seul changement à la fois pour ce rôle de ce membre, appel à Discord compris. */
async function lockRole(tx: Db, key: Key): Promise<TempRole | null> {
  const lock = `temprole:${taskKey(key)}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
  return tx.tempRole.findUnique({ where: { guildId_userId_roleId: pick(key) } });
}

const pick = ({ guildId, userId, roleId }: Key): Key => ({ guildId, userId, roleId });

async function forget(tx: Db, key: Key): Promise<void> {
  await tx.tempRole.deleteMany({ where: pick(key) });
}

/** Membre à jour, ou `null` s'il est parti. Le cache peut avoir un rôle de retard. */
async function freshMember(guild: Guild, userId: string): Promise<GuildMember | null> {
  try {
    return await guild.members.fetch({ user: userId, force: true });
  } catch (error) {
    if (isGone(error)) return null;
    throw error;
  }
}

/**
 * Donne un rôle jusqu'à `expiresAt`, ou déplace la fin s'il est déjà temporaire : `moved` contient
 * alors l'ancienne date.
 */
export async function giveTempRole(
  member: GuildMember,
  role: Role,
  { expiresAt, givenBy, reason }: { expiresAt: Date; givenBy: string; reason: string },
): Promise<{ moved: Date | null }> {
  const key = { guildId: member.guild.id, userId: member.id, roleId: role.id };
  return discordTransaction(
    async (tx) => {
      const current = await lockRole(tx, key);
      if (!current && member.roles.cache.has(role.id)) {
        throw new UserError(
          `${member} a déjà ${role} sans date de fin. Retire-le-lui d'abord si tu veux qu'il devienne temporaire.`,
        );
      }
      await tx.tempRole.upsert({
        where: { guildId_userId_roleId: key },
        create: { ...key, expiresAt, givenBy },
        update: { expiresAt, givenBy },
      });
      await scheduleTask(
        tempRoleEndTask,
        {
          key: taskKey(key),
          runAt: expiresAt,
          payload: { userId: member.id, roleId: role.id },
          guildId: key.guildId,
        },
        tx,
      );
      // Même s'il l'a déjà : il a pu lui être retiré à la main pendant un arrêt du bot.
      await member.roles.add(role, reason);
      return { moved: current?.expiresAt ?? null };
    },
    { moderation: true },
  );
}

/**
 * Retire un rôle temporaire avant la fin. Renvoie le membre à qui il a été retiré, ou `null` s'il
 * a quitté le serveur ou ne l'avait déjà plus.
 */
export async function removeTempRole(
  guild: Guild,
  userId: string,
  role: Role,
  reason: string,
): Promise<GuildMember | null> {
  const key = { guildId: guild.id, userId, roleId: role.id };
  return discordTransaction(
    async (tx) => {
      if (!(await lockRole(tx, key))) {
        throw new UserError(
          `Ce membre n'a pas ${role} de façon temporaire. Regarde les rôles en cours avec \`/temprole list\`.`,
        );
      }
      await forget(tx, key);
      await cancelTask(tempRoleEndTask, taskKey(key), tx);
      const member = await freshMember(guild, userId);
      if (!member?.roles.cache.has(role.id)) return null;
      if (!role.editable) {
        throw new UserError(
          `Je ne peux pas retirer ${role} : mon rôle est trop bas. Il faut le placer au-dessus dans Paramètres du serveur > Rôles.`,
        );
      }
      await member.roles.remove(role, reason);
      return member;
    },
    { moderation: true },
  );
}

/** Le membre a atteint entre-temps le niveau qui donne ce rôle : il lui revient pour de bon. */
async function isEarned(tx: Db, { guildId, userId, roleId }: Key): Promise<boolean> {
  const user = await tx.user.findUnique({ where: { userId_guildId: { userId, guildId } } });
  const reward = await tx.levelReward.findFirst({
    where: { guildId, roleId, level: { lte: user?.level ?? 0 } },
  });
  return reward !== null;
}

/** Fins refusées par Discord et déjà signalées : l'équipe n'a pas besoin d'un message par essai. */
const reported = new Set<string>();

/** Termine un rôle temporaire. Sans effet si sa fin a été déplacée ou s'il a déjà été retiré. */
export async function endTempRole(
  guild: Guild,
  userId: string,
  roleId: string,
  { attempt = 1, now = new Date() } = {},
): Promise<void> {
  // Pendant une panne, ses rôles peuvent manquer : celui-ci semblerait supprimé.
  if (!guild.available) throw new Error('Serveur Discord indisponible');
  const key = { guildId: guild.id, userId, roleId };
  let ended: GuildMember | null = null;
  try {
    ended = await discordTransaction(async (tx) => {
      const row = await lockRole(tx, key);
      if (!row || row.expiresAt > now) return null;
      await forget(tx, key);
      const member = await freshMember(guild, userId);
      if (!member?.roles.cache.has(roleId) || (await isEarned(tx, key))) return null;
      await member.roles.remove(roleId, 'Fin du rôle temporaire');
      return member;
    });
  } catch (error) {
    // Rôle du bot descendu ou permission retirée : l'équipe a le temps de réparer avant l'abandon.
    // Pas seulement au premier essai : il a pu tomber pendant une panne de Discord.
    const id = taskKey(key);
    if (isGone(error) && (attempt === 1 || !reported.has(id))) {
      reported.add(id);
      await reportStuck(guild, userId, roleId);
    }
    throw error;
  }
  reported.delete(taskKey(key));
  if (ended) await announceEnd(ended, roleId);
}

export const tempRoleEndTask = defineTask({
  type: 'roles.temp-end',
  schema: z.object({ userId: z.string(), roleId: z.string() }),
  async run({ userId, roleId }, { client, guildId, attempt }) {
    if (!guildId) throw new Error('Rôle temporaire sans serveur');
    const guild = client.guilds.cache.get(guildId);
    // Le bot n'est plus sur ce serveur : il ne peut plus rien y retirer.
    if (!guild) {
      await prisma.tempRole.deleteMany({ where: { guildId, userId, roleId } });
      return;
    }
    await endTempRole(guild, userId, roleId, { attempt });
  },
});

/**
 * Rend ses rôles temporaires à un membre revenu avant leur fin : partir et revenir ne doit pas
 * faire perdre un avantage, ni effacer une restriction.
 */
export async function giveBackTempRoles(member: GuildMember, now = new Date()): Promise<void> {
  // Un rôle dispense d'accepter les règles du serveur : attendre, comme pour le rôle automatique.
  if (member.pending) return;
  const { guild, id: userId } = member;
  const rows = await prisma.tempRole.findMany({
    where: { guildId: guild.id, userId, expiresAt: { gt: now } },
  });
  for (const row of rows) {
    const role = guild.roles.cache.get(row.roleId);
    if (!role || roleProblem(role) !== null) continue;
    try {
      await discordTransaction(async (tx) => {
        const current = await lockRole(tx, row);
        if (current && current.expiresAt > now) await member.roles.add(role, 'Rôle temporaire');
      });
    } catch (error) {
      logger.warn({ err: error, guildId: guild.id }, 'Rôle temporaire non rendu');
    }
  }
}

/** `pending` est inconnu pour un membre absent du cache. */
export async function giveBackAfterRules(
  before: GuildMember | PartialGuildMember,
  after: GuildMember,
): Promise<void> {
  if (before.pending === true && !after.pending) await giveBackTempRoles(after);
}

/**
 * Un rôle retiré à la main n'est plus temporaire : redonné ensuite, il doit rester. Les
 * anciens rôles d'un membre absent du cache sont inconnus : un rôle temporaire qu'il n'a pas suffit.
 */
export async function forgetRemovedRoles(
  before: GuildMember | PartialGuildMember,
  after: GuildMember,
): Promise<void> {
  const { guild, id: userId } = after;
  let roleId: Prisma.StringFilter;
  if (before.partial) {
    // Revenu sans avoir accepté les règles : ses rôles lui seront rendus ensuite.
    if (after.pending) return;
    roleId = { notIn: [...after.roles.cache.keys()] };
  } else {
    const removed = [...before.roles.cache.keys()].filter((id) => !after.roles.cache.has(id));
    if (removed.length === 0) return;
    roleId = { in: removed };
  }
  const rows = await prisma.tempRole.findMany({ where: { guildId: guild.id, userId, roleId } });
  for (const row of rows) {
    await discordTransaction(async (tx) => {
      if (!(await lockRole(tx, row))) return;
      // `/temprole add` a pu le redonner pendant que cet événement arrivait.
      const member = await freshMember(guild, userId);
      // Parti : ses rôles lui seront rendus s'il revient.
      if (!member || member.roles.cache.has(row.roleId)) return;
      await forget(tx, row);
      await cancelTask(tempRoleEndTask, taskKey(row), tx);
    });
  }
}

/** Rôle supprimé du serveur : plus rien à retirer. Ses tâches restantes ne feront rien. */
export async function forgetRole({ id, guild }: Role): Promise<void> {
  await prisma.tempRole.deleteMany({ where: { guildId: guild.id, roleId: id } });
}

export async function listTempRoles(
  guildId: string,
  userId: string | null,
  size: number,
  page: number,
) {
  const where = { guildId, ...(userId ? { userId } : {}) };
  const total = await prisma.tempRole.count({ where });
  const pages = paginate(total, size, page);
  const rows = await prisma.tempRole.findMany({
    where,
    orderBy: [{ expiresAt: 'asc' }, { userId: 'asc' }, { roleId: 'asc' }],
    skip: pages.skip,
    take: size,
  });
  return { total, pages, rows };
}
