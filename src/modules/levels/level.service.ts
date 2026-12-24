import { prisma } from '../../database/client';
import { getOrCreateUser, lockUsers } from '../../database/users';
import type { User } from '../../generated/prisma/client';

export function levelForXp(xp: number): number {
  return Math.floor(Math.sqrt(xp / 100));
}

/** XP totale à partir de laquelle un membre a ce niveau. */
export function xpForLevel(level: number): number {
  return level ** 2 * 100;
}

/** Ajoute l'XP d'un message et indique si le membre change de niveau. */
export async function addXp(
  userId: string,
  guildId: string,
  xp: number,
): Promise<{ user: User; levelUp: boolean; oldLevel: number }> {
  return prisma.$transaction(async (tx) => {
    const [before] = await lockUsers(tx, guildId, [userId]);
    const level = levelForXp(before.xp + xp);
    const user = await tx.user.update({
      where: { id: before.id },
      data: {
        xp: { increment: xp },
        level,
        messages: { increment: 1 },
        lastMessage: new Date(),
      },
    });
    return { user, levelUp: level > before.level, oldLevel: before.level };
  });
}

const ranked = (guildId: string) => ({ guildId, xp: { gt: 0 } });

export function getLeaderboard(guildId: string, limit = 10, skip = 0) {
  return prisma.user.findMany({
    where: ranked(guildId),
    // À XP égale, garder un ordre fixe : sinon un membre pourrait apparaître sur deux pages.
    orderBy: [{ xp: 'desc' }, { userId: 'asc' }],
    skip,
    take: limit,
    select: { userId: true, xp: true, level: true },
  });
}

export function countRanked(guildId: string): Promise<number> {
  return prisma.user.count({ where: ranked(guildId) });
}

/** Profil d'un membre et sa place, ou `null` s'il n'a pas encore d'XP. */
export async function getRank(
  userId: string,
  guildId: string,
): Promise<{ user: User; rank: number | null }> {
  const user = await getOrCreateUser(userId, guildId);
  if (user.xp === 0) return { user, rank: null };
  // Même ordre que `getLeaderboard`, égalités comprises.
  const ahead = await prisma.user.count({
    where: { guildId, OR: [{ xp: { gt: user.xp } }, { xp: user.xp, userId: { lt: userId } }] },
  });
  return { user, rank: ahead + 1 };
}
