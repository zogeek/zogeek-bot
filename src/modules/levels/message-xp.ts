import { randomInt } from 'node:crypto';

import type { Message } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { RateLimiter } from '../../core/rate-limiter';
import { addXp } from './level.service';
import { giveRewards } from './reward.service';

/** Donne de l'XP pour un message, au plus une fois par `xpCooldown` et par membre. */
export function createXpListener(): (message: Message) => Promise<void> {
  // En mémoire pour ne pas écrire en base à chaque message.
  const rateLimiter = new RateLimiter();

  return async (message) => {
    if (!message.inGuild() || message.author.bot || message.webhookId || message.system) return;

    const { guildId, author } = message;
    const { config } = await getGuildSettings(guildId);
    if (rateLimiter.hit(`${guildId}:${author.id}`, config.xpCooldown) > 0) return;

    const xp = randomInt(config.xpMin, config.xpMax + 1);
    const { user, levelUp } = await addXp(author.id, guildId, xp);
    if (!levelUp) return;
    await announce(message, user.level, config.levelUpChannel);
    if (message.member) await giveRewards(message.member, user.level);
  };
}

async function announce(
  message: Message<true>,
  level: number,
  channelId: string | null,
): Promise<void> {
  const configured = channelId ? message.guild.channels.cache.get(channelId) : undefined;
  const channel = configured?.isSendable() ? configured : message.channel;
  try {
    await channel.send(`🎉 Bravo ${message.author}, tu passes au niveau **${level}** !`);
  } catch (error) {
    // Souvent un salon où le bot ne peut pas écrire : l'XP est déjà enregistrée.
    logger.warn(
      { err: error, guildId: message.guildId, channelId: channel.id },
      "Impossible d'annoncer un niveau",
    );
  }
}
