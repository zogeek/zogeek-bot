import type { Client, Guild } from 'discord.js';
import { z } from 'zod';

import { logger } from '../../core/logger';
import { defineTask } from '../../core/module';
import { prisma } from '../../database/client';
import type { Giveaway } from '../../generated/prisma/client';
import { wakeThread } from '../../lib/channels';
import { isGone } from '../../lib/discord-errors';
import { refreshGiveaway, resultMessage } from './giveaway.message';
import { countEntries, drawGiveaway, type IsEligible } from './giveaway.service';

/** Le gagnant doit encore être sur le serveur et avoir le rôle demandé. */
export function eligibility(guild: Guild, giveaway: Giveaway): IsEligible {
  const { requiredRole } = giveaway;
  // Rôle supprimé : personne ne l'a. Demander chaque participant à Discord prendrait des minutes.
  if (requiredRole && !guild.roles.cache.has(requiredRole)) return () => Promise.resolve(false);
  return async (userId) => {
    try {
      const member = await guild.members.fetch(userId);
      return !requiredRole || member.roles.cache.has(requiredRole);
    } catch (error) {
      if (isGone(error)) return false;
      throw error;
    }
  };
}

export const endTask = defineTask({
  type: 'giveaways.end',
  schema: z.object({ giveawayId: z.string() }),
  async run({ giveawayId }, { client }) {
    const giveaway = await prisma.giveaway.findUnique({ where: { id: giveawayId } });
    if (!giveaway || giveaway.announcedAt) return;
    try {
      const guild = await client.guilds.fetch(giveaway.guildId);
      // Pendant une panne, ses rôles peuvent manquer : le rôle demandé semblerait supprimé.
      if (!guild.available) throw new Error('Serveur Discord indisponible');
      await announce(client, await drawGiveaway(giveaway, eligibility(guild, giveaway)));
    } catch (error) {
      if (!isGone(error)) throw error;
      logger.warn({ err: error, giveawayId }, 'Résultat de giveaway impossible à annoncer');
    }
    await prisma.giveaway.updateMany({
      where: { id: giveawayId },
      data: { announcedAt: new Date() },
    });
  },
});

async function announce(client: Client, giveaway: Giveaway): Promise<void> {
  const channel = await client.channels.fetch(giveaway.channelId);
  if (!channel?.isSendable()) return;
  if (giveaway.messageId) {
    const { messageId } = giveaway;
    await wakeThread(channel);
    // Message effacé : annoncer quand même les gagnants.
    await refreshGiveaway(giveaway.id, (message) =>
      channel.messages.edit(messageId, message),
    ).catch((error: unknown) => {
      if (!isGone(error)) throw error;
    });
  }
  await channel.send(resultMessage(giveaway, { entries: await countEntries(giveaway.id) }));
}
