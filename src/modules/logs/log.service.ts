import {
  ChannelType,
  PermissionFlagsBits,
  type EmbedBuilder,
  type Guild,
  type GuildBasedChannel,
  type SendableChannels,
} from 'discord.js';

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

/** Vrai si les simples membres lisent ce salon, par @everyone ou par un rôle donné à tous. */
export async function isPublic(channel: GuildBasedChannel): Promise<boolean> {
  if (channel.type === ChannelType.PrivateThread) return false;
  const { roles } = channel.guild;
  const { config } = await getGuildSettings(channel.guild.id);
  const common = [
    roles.everyone,
    ...[config.verifiedRole, config.autoRole].map((id) => (id ? roles.cache.get(id) : undefined)),
  ];
  // Les messages d'un salon vocal ne se lisent qu'avec le droit d'y entrer (voir `/voice lock`).
  const isVoice =
    channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice;
  const needed = [
    PermissionFlagsBits.ViewChannel,
    ...(isVoice ? [PermissionFlagsBits.Connect] : []),
  ];
  return common.some((role) => role && channel.permissionsFor(role)?.has(needed));
}

/** Recopier `source` dans ce journal montrerait-il à tous un salon privé ? */
export async function wouldExpose(
  source: GuildBasedChannel,
  journal: GuildBasedChannel,
): Promise<boolean> {
  return (await isPublic(journal)) && !(await isPublic(source));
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
