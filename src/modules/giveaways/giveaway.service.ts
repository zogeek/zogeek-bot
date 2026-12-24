import { randomInt } from 'node:crypto';

import { UserError } from '../../core/errors';
import { prisma } from '../../database/client';
import type { Giveaway } from '../../generated/prisma/client';

export type IsEligible = (userId: string) => Promise<boolean>;

export function getGiveaways(guildId: string, limit = 25): Promise<Giveaway[]> {
  return prisma.giveaway.findMany({
    where: { guildId },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

export async function getGiveaway(
  guildId: string,
  id: string,
  unknown = 'Ce giveaway est inconnu. Choisis-en un dans la liste proposée. Si elle est vide, aucun giveaway ne convient : lances-en un avec `/giveaway create`.',
): Promise<Giveaway> {
  const giveaway = await prisma.giveaway.findFirst({ where: { id, guildId } });
  if (!giveaway) throw new UserError(unknown);
  return giveaway;
}

export const isRunning = (giveaway: Giveaway) =>
  giveaway.drawnAt === null && giveaway.endsAt > new Date();

/**
 * Inscrit le membre, ou le désinscrit s'il participait déjà. Renvoie `true` s'il participe.
 * Le verrou empêche une inscription de se glisser pendant ou après le tirage.
 */
export async function toggleEntry(giveawayId: string, userId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // Partagé : les participants ne s'attendent pas entre eux, seul le tirage attend.
    await tx.$queryRaw`SELECT "id" FROM "Giveaway" WHERE "id" = ${giveawayId} FOR SHARE`;
    const giveaway = await tx.giveaway.findUnique({ where: { id: giveawayId } });
    if (!giveaway || !isRunning(giveaway)) {
      throw new UserError('Ce giveaway est terminé. Guette le prochain !');
    }
    const key = { giveawayId, userId };
    const { count } = await tx.giveawayEntry.createMany({ data: key, skipDuplicates: true });
    if (count === 0) await tx.giveawayEntry.deleteMany({ where: key });
    return count > 0;
  });
}

export function countEntries(giveawayId: string): Promise<number> {
  return prisma.giveawayEntry.count({ where: { giveawayId } });
}

/**
 * Tire les gagnants. Un seul tirage est retenu, même s'il est lancé deux fois :
 * les appels suivants renvoient le résultat enregistré.
 */
export async function drawGiveaway(giveaway: Giveaway, isEligible: IsEligible): Promise<Giveaway> {
  if (!giveaway.drawnAt) {
    // Attend les inscriptions en cours. Les suivantes sont refusées : la fin est passée.
    await prisma.$queryRaw`SELECT "id" FROM "Giveaway" WHERE "id" = ${giveaway.id} FOR UPDATE`;
    const winnerIds = await pickWinners(giveaway, giveaway.winnerCount, isEligible);
    await prisma.giveaway.updateMany({
      where: { id: giveaway.id, drawnAt: null },
      data: { winnerIds, drawnAt: new Date() },
    });
  }
  return prisma.giveaway.findUniqueOrThrow({ where: { id: giveaway.id } });
}

/** Remplace tous les gagnants par de nouveaux, jamais déjà tirés cette fois-ci. */
export async function rerollGiveaway(
  giveaway: Giveaway,
  isEligible: IsEligible,
): Promise<string[]> {
  if (!giveaway.drawnAt)
    throw new UserError("Ce giveaway n'est pas terminé. Termine-le d'abord avec `/giveaway end`.");
  const winnerIds = await pickWinners(giveaway, giveaway.winnerCount, isEligible);
  if (winnerIds.length === 0)
    throw new UserError(
      "Il n'y a plus d'autre participant à tirer. Les gagnants actuels sont gardés.",
    );
  const { count } = await prisma.giveaway.updateMany({
    where: { id: giveaway.id, winnerIds: { equals: giveaway.winnerIds } },
    data: { winnerIds },
  });
  if (count === 0)
    throw new UserError(
      "Un autre tirage vient d'avoir lieu. Regarde le résultat dans le salon du giveaway.",
    );
  return winnerIds;
}

async function pickWinners(
  giveaway: Giveaway,
  wanted: number,
  isEligible: IsEligible,
): Promise<string[]> {
  const entries = await prisma.giveawayEntry.findMany({
    where: { giveawayId: giveaway.id, userId: { notIn: giveaway.winnerIds } },
    select: { userId: true },
  });
  const pool = entries.map((entry) => entry.userId);
  const winners: string[] = [];
  while (pool.length > 0 && winners.length < wanted) {
    const [candidate] = pool.splice(randomInt(pool.length), 1);
    if (candidate && (await isEligible(candidate))) winners.push(candidate);
  }
  return winners;
}
