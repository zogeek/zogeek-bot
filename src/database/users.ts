import type { Prisma, User } from '../generated/prisma/client';
import { prisma } from './client';

/** Récupère le profil d'un membre sur un serveur, en le créant au besoin. */
export async function getOrCreateUser(userId: string, guildId: string): Promise<User> {
  await prisma.user.createMany({ data: { userId, guildId }, skipDuplicates: true });
  return prisma.user.findUniqueOrThrow({ where: { userId_guildId: { userId, guildId } } });
}

/**
 * Verrouille un ou plusieurs profils jusqu'à la fin de la transaction, puis les renvoie
 * dans l'ordre demandé. Tant que le verrou est tenu, le solde lu ne peut pas changer.
 * Prendre tous les profils en un seul appel : l'ordre fixe évite les interblocages.
 */
export async function lockUsers<const Ids extends readonly string[]>(
  tx: Prisma.TransactionClient,
  guildId: string,
  userIds: Ids,
): Promise<{ -readonly [K in keyof Ids]: User }> {
  const sorted = [...new Set(userIds)].sort();
  await tx.user.createMany({
    data: sorted.map((userId) => ({ userId, guildId })),
    skipDuplicates: true,
  });
  await tx.$queryRaw`
    SELECT "id" FROM "User"
    WHERE "guildId" = ${guildId} AND "userId" = ANY(${sorted})
    ORDER BY "userId"
    FOR UPDATE`;

  const users = await tx.user.findMany({ where: { guildId, userId: { in: sorted } } });
  const byId = new Map(users.map((user) => [user.userId, user]));
  return userIds.map((userId) => {
    const user = byId.get(userId);
    if (!user) throw new Error(`Profil introuvable : ${userId}`);
    return user;
  }) as { -readonly [K in keyof Ids]: User };
}
