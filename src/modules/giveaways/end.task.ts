import { EmbedBuilder, channelMention, userMention, type Client, type Guild } from 'discord.js';
import { z } from 'zod';

import { logger } from '../../core/logger';
import { defineTask } from '../../core/module';
import { prisma } from '../../database/client';
import type { Giveaway } from '../../generated/prisma/client';
import { wakeThread } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { isGone } from '../../lib/discord-errors';
import { getLogChannel, isPublic, sendLog, wouldExpose } from '../logs/log.service';
import { mentions, refreshGiveaway, resultMessage } from './giveaway.message';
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
      const drawn = await drawGiveaway(giveaway, eligibility(guild, giveaway));
      try {
        await announce(client, drawn);
      } catch (error) {
        if (!isGone(error)) throw error;
        logger.warn({ err: error, giveawayId }, 'Résultat de giveaway impossible à annoncer');
        await reportUnannounced(guild, drawn);
      }
    } catch (error) {
      if (!isGone(error)) throw error;
      logger.warn({ err: error, giveawayId }, 'Serveur du giveaway inaccessible');
    }
    await prisma.giveaway.updateMany({
      where: { id: giveawayId },
      data: { announcedAt: new Date() },
    });
  },
});

/** Personne n'a lancé de commande : sans ce message, les gagnants resteraient inconnus. */
async function reportUnannounced(guild: Guild, giveaway: Giveaway): Promise<void> {
  const { channelId, hostId, prize, winnerIds } = giveaway;
  const journal = await getLogChannel(guild);
  if (!journal) return;
  const source = guild.channels.cache.get(channelId);
  // Salon supprimé : on ne sait plus qui voyait le giveaway.
  const hidden = await (source ? wouldExpose(source, journal) : isPublic(journal));
  const result = hidden
    ? 'Je ne donne pas le résultat ici, car ce journal est lu par des membres qui ne voient pas ce salon. Pour tirer de nouveaux gagnants : `/giveaway reroll`.'
    : `**Lot :** ${prize}\n**Gagnants :** ${mentions(winnerIds) || 'personne'}` +
      (winnerIds.length > 0 ? '\nPréviens-les toi-même.' : '');
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.danger)
      .setTitle('⚠️ Résultat de giveaway non annoncé')
      .setDescription(
        `Le giveaway de ${userMention(hostId)} est terminé, mais je ne peux plus écrire dans ${channelMention(channelId)}. Vérifie que ce salon existe et que j'ai le droit d'y écrire.\n${result}`,
      ),
  );
}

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
