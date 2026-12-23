import { prisma } from '../../database/client';
import { getOrCreateUser, lockUsers } from '../../database/users';
import type { User } from '../../generated/prisma/client';

export function levelForXp(xp: number): number {
  return Math.floor(Math.sqrt(xp / 100));
}

/** XP totale à atteindre pour passer au niveau suivant. */
export function xpForNextLevel(level: number): number {
  return (level + 1) ** 2 * 100;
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
    where: { guildId },
    orderBy: { xp: 'desc' },
    take: limit,
    select: { userId: true, xp: true, level: true, messages: true },
  });
}

export async function getRank(userId: string, guildId: string): Promise<number> {
  const user = await getOrCreateUser(userId, guildId);
  const ahead = await prisma.user.count({ where: { guildId, xp: { gt: user.xp } } });
  return ahead + 1;
}
