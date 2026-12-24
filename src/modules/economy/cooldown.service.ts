import { prisma } from '../../database/client';
import type { CooldownType, Prisma } from '../../generated/prisma/client';

/**
 * Démarre un délai s'il n'y en a pas déjà un en cours. Deux appels simultanés n'en démarrent qu'un.
 * Renvoie `null` si c'est fait, sinon la date de fin du délai en cours.
 */
export async function acquireCooldown(
  tx: Prisma.TransactionClient,
  userId: string,
  guildId: string,
  type: CooldownType,
  durationMs: number,
): Promise<Date | null> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + durationMs);

  const created = await tx.cooldown.createMany({
    data: { userId, guildId, type, expiresAt },
    skipDuplicates: true,
  });
  if (created.count > 0) return null;

  const renewed = await tx.cooldown.updateMany({
    where: { userId, guildId, type, expiresAt: { lte: now } },
    data: { expiresAt },
  });
  if (renewed.count > 0) return null;

  const current = await tx.cooldown.findUnique({
    where: { userId_guildId_type: { userId, guildId, type } },
  });
  // Délai terminé, effacé entre-temps par le nettoyage : la place est libre.
  if (!current) return acquireCooldown(tx, userId, guildId, type, durationMs);
  return current.expiresAt;
}

/** Annule un délai (utile pour un item bonus, par exemple). */
export async function removeCooldown(
  userId: string,
  guildId: string,
  type: CooldownType,
): Promise<void> {
  await prisma.cooldown.deleteMany({ where: { userId, guildId, type } });
}

export async function deleteExpiredCooldowns(): Promise<number> {
  const { count } = await prisma.cooldown.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return count;
}
