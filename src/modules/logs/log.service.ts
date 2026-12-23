import type { EmbedBuilder, Guild, GuildBasedChannel, SendableChannels } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';

export const LOGS_MODULE = 'logs';

/** Salon du journal, ou `null` si le journal n'est pas réglé ou est désactivé. */
export async function getLogChannel(
  guild: Guild,
): Promise<(GuildBasedChannel & SendableChannels) | null> {
  const { config, disabledModules } = await getGuildSettings(guild.id);
  if (!config.logsChannel || disabledModules.has(LOGS_MODULE)) return null;
  const channel = guild.channels.cache.get(config.logsChannel);
  return channel?.isSendable() ? channel : null;
}

/** Écrit dans le journal du serveur, s'il est configuré. Ne lève jamais d'erreur. */
export async function sendLog(guild: Guild, embed: EmbedBuilder): Promise<void> {
  try {
    const channel = await getLogChannel(guild);
    await channel?.send({ embeds: [embed.setTimestamp()], allowedMentions: { parse: [] } });
  } catch (error) {
    logger.warn({ err: error, guildId: guild.id }, "Impossible d'écrire dans le journal");
  }
}
