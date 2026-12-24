import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { discordTransaction, prisma } from '../../database/client';
import type { Counter, CounterType } from '../../generated/prisma/client';

export const MAX_COUNTERS = 10;

const unknownCounter = () =>
  new UserError('Ce compteur est inconnu. Choisis-en un dans la liste, ou vois `/counter list`.');

export function getCounters(guildId: string): Promise<Counter[]> {
  return prisma.counter.findMany({
    where: { guildId },
    orderBy: [{ createdAt: 'asc' }, { channelId: 'asc' }],
  });
}

/** Crée le salon et l'enregistre. Un serveur n'a jamais deux compteurs du même nombre. */
export async function createCounter(options: {
  guildId: string;
  type: CounterType;
  roleId: string | null;
  template: string;
  channelExists: (channelId: string) => boolean;
  createChannel: () => Promise<{ id: string; delete: () => Promise<unknown> }>;
}): Promise<Counter> {
  const { guildId, type, roleId, template, channelExists, createChannel } = options;
  let channel: Awaited<ReturnType<typeof createChannel>> | undefined;
  try {
    return await discordTransaction(async (tx) => {
      const key = `counters:${guildId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const all = await tx.counter.findMany({ where: { guildId } });
      // Salon supprimé pendant que le bot était éteint.
      const lost = all.filter(({ channelId }) => !channelExists(channelId));
      await tx.counter.deleteMany({
        where: { channelId: { in: lost.map(({ channelId }) => channelId) } },
      });
      const current = all.filter((counter) => !lost.includes(counter));
      const same = current.find((counter) => counter.type === type && counter.roleId === roleId);
      if (same) {
        throw new UserError(
          `Ce nombre est déjà affiché par <#${same.channelId}>. Change son nom avec \`/counter rename\`.`,
        );
      }
      if (current.length >= MAX_COUNTERS) {
        throw new UserError(
          `Ce serveur a déjà ${MAX_COUNTERS} compteurs. Supprimes-en un avec \`/counter delete\`.`,
        );
      }
      channel = await createChannel();
      return tx.counter.create({
        data: { channelId: channel.id, guildId, type, roleId, template },
      });
    });
  } catch (error) {
    // Un salon inconnu de la base garderait le même nombre pour toujours.
    await channel?.delete().catch((deleteError: unknown) => {
      logger.warn({ err: deleteError, guildId }, 'Compteur orphelin');
    });
    throw error;
  }
}

export async function renameCounter(
  guildId: string,
  channelId: string,
  template: string,
): Promise<void> {
  const { count } = await prisma.counter.updateMany({
    where: { guildId, channelId },
    data: { template },
  });
  if (count === 0) throw unknownCounter();
}

/** Supprime le compteur et son salon. Si Discord refuse, les deux restent. */
export async function deleteCounter(
  guildId: string,
  channelId: string,
  removeChannel: () => Promise<unknown>,
): Promise<void> {
  await discordTransaction(async (tx) => {
    const { count } = await tx.counter.deleteMany({ where: { guildId, channelId } });
    if (count === 0) throw unknownCounter();
    await removeChannel();
  });
}

/** Le salon a été supprimé à la main. */
export async function forgetCounter(channelId: string): Promise<void> {
  await prisma.counter.deleteMany({ where: { channelId } });
}
