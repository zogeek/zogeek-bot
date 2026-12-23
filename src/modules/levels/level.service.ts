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

export function getLeaderboard(guildId: string, limit = 10) {
  return prisma.user.findMany({
    where: { guildId, xp: { gt: 0 } },
    orderBy: { xp: 'desc' },
    take: limit,
    select: { userId: true, xp: true, level: true },
  });
}

/** Profil d'un membre et sa place, ou `null` s'il n'a pas encore d'XP. */
export async function getRank(
  userId: string,
  guildId: string,
): Promise<{ user: User; rank: number | null }> {
  const user = await getOrCreateUser(userId, guildId);
  if (user.xp === 0) return { user, rank: null };
  const ahead = await prisma.user.count({ where: { guildId, xp: { gt: user.xp } } });
  return { user, rank: ahead + 1 };
}
