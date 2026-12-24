import type { Guild, GuildMember, Role } from 'discord.js';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { prisma } from '../../database/client';
import type { LevelReward } from '../../generated/prisma/client';
import { roleProblem } from '../../lib/roles';
import { clearBlocked, reportBlocked } from '../logs/blocked';

export const MAX_REWARDS = 25;

export function getRewards(guildId: string): Promise<LevelReward[]> {
  return prisma.levelReward.findMany({ where: { guildId }, orderBy: { level: 'asc' } });
}

export async function setReward(guildId: string, level: number, roleId: string): Promise<void> {
  const others = await prisma.levelReward.count({ where: { guildId, level: { not: level } } });
  if (others >= MAX_REWARDS) {
    throw new UserError(
      `Un serveur est limité à ${MAX_REWARDS} récompenses. Retires-en une avec \`/rewards remove\`.`,
    );
  }
  await prisma.levelReward.upsert({
    where: { guildId_level: { guildId, level } },
    create: { guildId, level, roleId },
    update: { roleId },
  });
}

export async function removeReward(guildId: string, level: number): Promise<void> {
  const { count } = await prisma.levelReward.deleteMany({ where: { guildId, level } });
  if (count === 0)
    throw new UserError(
      `Il n'y a pas de récompense au niveau ${level}. Regarde les niveaux réglés avec \`/rewards list\`.`,
    );
}

/** Prochain niveau qui donne un rôle, ou `null`. Laisse de côté un rôle que le bot ne peut pas donner. */
export async function getNextReward(
  guild: Guild,
  level: number,
): Promise<{ level: number; role: Role } | null> {
  const rewards = await prisma.levelReward.findMany({
    where: { guildId: guild.id, level: { gt: level } },
    orderBy: { level: 'asc' },
  });
  for (const reward of rewards) {
    const role = guild.roles.cache.get(reward.roleId);
    if (role && roleProblem(role) === null) return { level: reward.level, role };
  }
  return null;
}

/** Donne au membre les rôles mérités à ce niveau qu'il n'a pas encore. Renvoie ceux qu'il reçoit. */
export async function giveRewards(member: GuildMember, level: number): Promise<Role[]> {
  const rewards = await prisma.levelReward.findMany({
    where: { guildId: member.guild.id, level: { lte: level } },
  });
  const missing = rewards
    .map((reward) => member.guild.roles.cache.get(reward.roleId))
    .filter((role) => role !== undefined)
    .filter((role) => !member.roles.cache.has(role.id));
  const given: Role[] = [];
  // Un par un : avec une liste, discord.js renvoie tous les rôles du membre depuis son cache,
  // et annulerait un changement fait au même moment, par exemple un rôle muet.
  for (const role of missing) {
    const blocked = `reward:${role.id}`;
    const problem = roleProblem(role);
    if (problem) {
      await reportBlocked(member.guild, blocked, {
        title: 'Récompense de niveau non donnée',
        reason: `${problem}\nLes membres concernés le recevront à leur prochain passage de niveau.`,
      });
      continue;
    }
    try {
      await member.roles.add(role, `Niveau ${level}`);
      clearBlocked(blocked);
      given.push(role);
    } catch (error) {
      logger.warn({ err: error, guildId: member.guild.id }, 'Récompense de niveau non donnée');
    }
  }
  return given;
}
