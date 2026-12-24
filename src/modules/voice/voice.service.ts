import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { DISCORD_TRANSACTION, prisma } from '../../database/client';
import type { Prisma, TempVoice } from '../../generated/prisma/client';

/** Une action à la fois par membre, sans bloquer les autres membres du serveur. */
async function lockOwner(
  tx: Prisma.TransactionClient,
  guildId: string,
  ownerId: string,
): Promise<void> {
  const key = `voice:${guildId}:${ownerId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/** Renvoie le salon du membre, en le créant au besoin. Un membre n'en a jamais deux. */
export async function openVoice(options: {
  guildId: string;
  ownerId: string;
  hubId: string;
  channelExists: (channelId: string) => boolean;
  createChannel: () => Promise<{ id: string; delete: () => Promise<unknown> }>;
}): Promise<TempVoice> {
  const { guildId, ownerId, hubId, channelExists, createChannel } = options;
  let channel: Awaited<ReturnType<typeof createChannel>> | undefined;
  try {
    return await prisma.$transaction(async (tx) => {
      await lockOwner(tx, guildId, ownerId);
      // Attend aussi la fin d'une suppression en cours de ce salon (voir `releaseVoice`).
      await tx.$queryRaw`
        SELECT "channelId" FROM "TempVoice"
        WHERE "guildId" = ${guildId} AND "ownerId" = ${ownerId} FOR UPDATE`;
      const current = await tx.tempVoice.findUnique({
        where: { guildId_ownerId: { guildId, ownerId } },
      });
      if (current && channelExists(current.channelId)) return current;
      // Salon supprimé pendant que le bot était éteint.
      if (current) await tx.tempVoice.deleteMany({ where: { channelId: current.channelId } });

      channel = await createChannel();
      return tx.tempVoice.create({ data: { channelId: channel.id, guildId, ownerId, hubId } });
    }, DISCORD_TRANSACTION);
  } catch (error) {
    // Ne pas laisser un salon que la base ne connaît pas.
    await channel?.delete().catch((deleteError: unknown) => {
      logger.warn({ err: deleteError, guildId }, 'Salon vocal orphelin');
    });
    throw error;
  }
}

/**
 * Supprime le salon s'il est temporaire et vide. Si Discord refuse, il reste enregistré
 * et le nettoyage régulier réessaiera.
 */
export async function releaseVoice(
  channelId: string,
  isEmpty: () => boolean,
  remove: () => Promise<unknown>,
): Promise<boolean> {
  // Sans requête : la plupart des départs laissent un salon encore occupé.
  if (!isEmpty()) return false;
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<unknown[]>`
      SELECT "channelId" FROM "TempVoice" WHERE "channelId" = ${channelId} FOR UPDATE`;
    // Quelqu'un a pu entrer pendant l'attente.
    if (rows.length === 0 || !isEmpty()) return false;
    await tx.tempVoice.delete({ where: { channelId } });
    await remove();
    return true;
  }, DISCORD_TRANSACTION);
}

export async function isTempVoice(channelId: string): Promise<boolean> {
  return (await prisma.tempVoice.count({ where: { channelId } })) > 0;
}

export async function getOwnedVoice(guildId: string, ownerId: string): Promise<TempVoice> {
  const voice = await prisma.tempVoice.findUnique({
    where: { guildId_ownerId: { guildId, ownerId } },
  });
  if (!voice)
    throw new UserError(
      "Tu n'as pas de salon vocal temporaire. Rejoins le salon vocal de création pour en avoir un, ou reprends celui où tu es avec `/voice claim`.",
    );
  return voice;
}

/** Donne le salon à `userId` si son propriétaire l'a quitté. */
export async function claimVoice(
  options: {
    guildId: string;
    channelId: string;
    userId: string;
    isPresent: (ownerId: string) => boolean;
  },
  apply: () => Promise<unknown>,
): Promise<void> {
  const { guildId, channelId, userId, isPresent } = options;
  await prisma.$transaction(async (tx) => {
    await lockOwner(tx, guildId, userId);
    const voice = await tx.tempVoice.findFirst({ where: { channelId, guildId } });
    if (!voice)
      throw new UserError(
        "Ce salon n'est pas temporaire, il ne se reprend pas. Rejoins le salon vocal de création pour avoir le tien.",
      );
    if (voice.ownerId === userId)
      throw new UserError('Ce salon est déjà à toi. Règle-le avec `/voice`.');
    if (isPresent(voice.ownerId))
      throw new UserError(
        'Le propriétaire est encore dans le salon. Tu pourras le reprendre après son départ.',
      );
    const other = await tx.tempVoice.findUnique({
      where: { guildId_ownerId: { guildId, ownerId: userId } },
    });
    if (other)
      throw new UserError(
        `Tu as déjà un salon : <#${other.channelId}>. Il disparaît quand tout le monde le quitte.`,
      );

    const { count } = await tx.tempVoice.updateMany({
      where: { channelId, ownerId: voice.ownerId },
      data: { ownerId: userId },
    });
    if (count === 0)
      throw new UserError(
        "Quelqu'un d'autre vient de reprendre ce salon. Demande-lui de le régler.",
      );
    await apply();
  }, DISCORD_TRANSACTION);
}

/** Le salon a été supprimé à la main. */
export async function forgetVoice(channelId: string): Promise<void> {
  await prisma.tempVoice.deleteMany({ where: { channelId } });
}
