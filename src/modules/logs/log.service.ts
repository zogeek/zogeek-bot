import {
  ChannelType,
  PermissionFlagsBits,
  type EmbedBuilder,
  type Guild,
  type GuildAuditLogsEntry,
  type GuildBasedChannel,
  type Role,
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

/** Rôles des simples membres : @everyone et ceux donnés à tous. */
async function commonRoles({ id, roles }: Guild): Promise<Role[]> {
  const { config } = await getGuildSettings(id);
  const given = [config.verifiedRole, config.autoRole].map((role) =>
    role ? roles.cache.get(role) : undefined,
  );
  return [roles.everyone, ...given].filter((role) => role !== undefined);
}

function canRead(channel: GuildBasedChannel, role: Role): boolean {
  if (channel.type === ChannelType.PrivateThread) return false;
  // Les messages d'un salon vocal ne se lisent qu'avec le droit d'y entrer (voir `/voice lock`).
  const isVoice =
    channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice;
  const needed = [
    PermissionFlagsBits.ViewChannel,
    ...(isVoice ? [PermissionFlagsBits.Connect] : []),
  ];
  return channel.permissionsFor(role)?.has(needed) ?? false;
}

/** Vrai si les simples membres lisent ce salon, par @everyone ou par un rôle donné à tous. */
export async function isPublic(channel: GuildBasedChannel): Promise<boolean> {
  return (await commonRoles(channel.guild)).some((role) => canRead(channel, role));
}

/**
 * Recopier `source` dans ce journal le montrerait-il à des membres qui ne le voient pas ?
 * Rôle par rôle : un salon réservé aux vérifiés n'est pas public pour les autres.
 */
export async function wouldExpose(
  source: GuildBasedChannel,
  journal: GuildBasedChannel,
): Promise<boolean> {
  const common = await commonRoles(journal.guild);
  return common.some((role) => canRead(journal, role) && !canRead(source, role));
}

/** Même question pour une action du journal d'audit, dont les détails citent le nom et le sujet. */
export async function auditWouldExpose(
  guild: Guild,
  { targetType, targetId }: Pick<GuildAuditLogsEntry, 'targetType' | 'targetId'>,
): Promise<boolean> {
  if (targetType !== 'Channel') return false;
  const journal = await getLogChannel(guild);
  if (!journal) return false;
  const channel = guild.channels.cache.get(targetId ?? '');
  // Supprimé : on ne sait plus qui le voyait.
  return channel ? wouldExpose(channel, journal) : isPublic(journal);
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
