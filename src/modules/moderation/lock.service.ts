import { UserError } from '../../core/errors';
import { discordTransaction, prisma } from '../../database/client';

/** Réglages de @everyone dans un salon. `null` : le salon suit ceux du serveur. */
export interface WriteAccess {
  sendMessages: boolean | null;
  sendMessagesInThreads: boolean | null;
}

/** Retient les permissions actuelles, puis verrouille. Si Discord refuse, rien n'est gardé. */
export async function lockChannel(
  guildId: string,
  channelId: string,
  current: WriteAccess,
  apply: () => Promise<unknown>,
): Promise<void> {
  await discordTransaction(
    async (tx) => {
      await tx.channelLock.upsert({
        where: { channelId },
        create: { channelId, guildId, ...current },
        update: current,
      });
      await apply();
    },
    { moderation: true },
  );
}

/**
 * Rend les permissions d'avant `lockChannel`. Un salon fermé autrement reprend celles du serveur.
 * Refuse un salon déjà ouvert : il perdrait l'autorisation d'écrire qui lui est propre.
 */
export async function unlockChannel(
  channelId: string,
  isClosed: () => boolean,
  apply: (access: WriteAccess) => Promise<unknown>,
): Promise<void> {
  await discordTransaction(
    async (tx) => {
      // Lire et effacer d'un coup : deux /unlock simultanés ne rendent pas deux fois le même état.
      const [saved] = await tx.$queryRaw<WriteAccess[]>`
      DELETE FROM "ChannelLock" WHERE "channelId" = ${channelId}
      RETURNING "sendMessages", "sendMessagesInThreads"`;
      if (!saved && !isClosed())
        throw new UserError("Ce salon n'est pas verrouillé. Verrouille-le avec `/lock`.");
      await apply(saved ?? { sendMessages: null, sendMessagesInThreads: null });
    },
    { moderation: true },
  );
}

/** Le salon a été supprimé. */
export async function forgetLock(channelId: string): Promise<void> {
  await prisma.channelLock.deleteMany({ where: { channelId } });
}
