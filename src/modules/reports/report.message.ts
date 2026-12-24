import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  DiscordAPIError,
  EmbedBuilder,
  RESTJSONErrorCodes,
  TimestampStyles,
  hyperlink,
  time,
  userMention,
  type APIEmbed,
  type Client,
  type Guild,
  type Message,
  type SendableChannels,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { logger } from '../../core/logger';
import { ReportStatus, type Report } from '../../generated/prisma/client';
import { fetchChannel } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { noMaskedLinks, plural, truncate } from '../../lib/format';
import { LatestRunner } from '../../lib/latest-runner';
import { nameOf } from '../logs/audit-entry';
import { countWarnings } from '../moderation/warn.service';
import { getDetails, movePost, type ReportDetails } from './report.service';

export const REPORTS_MODULE = 'reports';

const STATUS: Record<ReportStatus, { label: string; color: number }> = {
  OPEN: { label: '🚩 À traiter', color: Colors.danger },
  RESOLVED: { label: '✅ Traité', color: Colors.success },
  DISMISSED: { label: '🚫 Sans suite', color: Colors.neutral },
};

/** Copie du message signalé : son auteur peut le modifier ou le supprimer ensuite. */
export function quoteMessage(message: Message<true>): APIEmbed {
  const files = message.attachments.map((file) => `📎 ${file.name}`).join('\n');
  const text = [truncate(noMaskedLinks(message.content), 1500), truncate(files, 400)]
    .filter(Boolean)
    .join('\n\n');
  return new EmbedBuilder()
    .setColor(Colors.neutral)
    .setAuthor({
      name: truncate(message.author.displayName, 256),
      iconURL: message.author.displayAvatarURL(),
    })
    .setDescription(text || '*Message sans texte*')
    .setTimestamp(message.createdAt)
    .toJSON();
}

export const postLink = (guildId: string, channelId: string, messageId: string) =>
  `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;

/** Titre « n°3 », avec un lien si le message du signalement est connu. */
export function reportLabel({ guildId, number, channelId, postId }: Report): string {
  const label = `n°${number}`;
  return postId ? hyperlink(label, postLink(guildId, channelId, postId)) : label;
}

/** Mention suivie du nom : Discord affiche souvent un membre parti comme un simple numéro. */
export async function describeMember(client: Client, userId: string): Promise<string> {
  try {
    return `${userMention(userId)} · ${nameOf(await client.users.fetch(userId))}`;
  } catch (error) {
    logger.debug({ err: error, userId }, 'Nom du membre signalé introuvable');
    return userMention(userId);
  }
}

export interface TargetInfo {
  /** Voir `describeMember`. */
  target: string;
  /** Avertissements comptés. */
  warnings: number;
}

/** À lire avant une transaction : elle n'a pas à attendre Discord ni une seconde connexion. */
export async function getTargetInfo(
  client: Client,
  guildId: string,
  userId: string,
): Promise<TargetInfo> {
  const [target, warnings] = await Promise.all([
    describeMember(client, userId),
    countWarnings(guildId, userId),
  ]);
  return { target, warnings };
}

export function reportMessage(
  { report, entries, total, others }: ReportDetails,
  { target, warnings }: TargetInfo,
  quote?: APIEmbed,
) {
  const { id, guildId, number, targetId, sourceId, messageId, status, handledBy, handledAt } =
    report;
  const { label, color } = STATUS[status];
  // Tous les embeds d'un message partagent 6000 caractères.
  const maxReason = entries.length > 3 ? 300 : 1000;
  const reasons = entries.map(
    ({ reporterId, reason }) =>
      `• ${userMention(reporterId)}${reason ? ` : ${truncate(noMaskedLinks(reason), maxReason)}` : ''}`,
  );
  if (total > entries.length) reasons.push(`… et ${plural(total - entries.length, 'autre')}`);

  const lines = [`**Membre :** ${target} (\`${targetId}\`)`];
  if (sourceId && messageId) {
    lines.push(
      `**Message :** <#${sourceId}> · ${hyperlink('Voir le message', postLink(guildId, sourceId, messageId))}`,
    );
  }
  lines.push(
    `**Avant :** ${plural(others, 'autre signalement', 'autres signalements')}, ${plural(warnings, 'avertissement compté', 'avertissements comptés')}`,
    '',
    `**Signalé par ${plural(total, 'membre')}**`,
    reasons.join('\n') || "*Auteurs et raisons effacés avec l'ancienneté.*",
  );
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`🚩 Signalement n°${number}`)
    .setDescription(lines.join('\n'))
    .addFields({
      name: label,
      value:
        handledBy && handledAt
          ? `Par ${userMention(handledBy)}, ${time(handledAt, TimestampStyles.ShortDateTime)}`
          : 'Pour sanctionner : `/warn`, `/timeout`, `/kick` ou `/ban`. Réponds ensuite avec les boutons.',
    });
  const button = (action: string, text: string, emoji: string, style: ButtonStyle) =>
    new ButtonBuilder()
      .setCustomId(customId(REPORTS_MODULE, action, id))
      .setLabel(text)
      .setEmoji(emoji)
      .setStyle(style);
  const buttons =
    status === ReportStatus.OPEN
      ? [
          button('resolve', 'Traité', '✅', ButtonStyle.Success),
          button('dismiss', 'Sans suite', '🚫', ButtonStyle.Secondary),
        ]
      : [button('reopen', 'Rouvrir', '↩️', ButtonStyle.Secondary)];
  return {
    embeds: [embed.toJSON(), ...(quote ? [quote] : [])],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)],
    allowedMentions: { parse: [] },
  };
}

const isMissing = (error: unknown) =>
  error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;

/** Message publié, ou `null` si l'équipe l'a supprimé avec ou sans son salon. */
async function fetchPost(guild: Guild, { channelId, postId }: Report): Promise<Message | null> {
  const channel = await fetchChannel(guild, channelId);
  if (!postId || !channel?.isTextBased()) return null;
  try {
    // Sans le cache : il garderait un message supprimé pendant une coupure.
    return await channel.messages.fetch({ message: postId, force: true });
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

const refreshes = new LatestRunner();

/**
 * Remet le message d'un signalement à jour depuis la base, une fois à la fois.
 * `repost` : le publier de nouveau s'il a été supprimé, pour qu'un nouvel auteur soit lu.
 * Renvoie `false` si le message n'est pas à jour.
 */
export async function refreshReport(
  guild: Guild,
  id: string,
  repost?: { channel: SendableChannels; quote?: APIEmbed },
): Promise<boolean> {
  try {
    await refreshes.run(id, async () => {
      const details = await getDetails(id);
      if (!details) return;
      const { report } = details;
      const info = await getTargetInfo(guild.client, report.guildId, report.targetId);
      const post = await fetchPost(guild, report);
      if (post) {
        await post.edit(reportMessage(details, info, post.embeds[1]?.toJSON()));
        return;
      }
      if (!repost) throw new Error('Message du signalement introuvable');
      const sent = await repost.channel.send(reportMessage(details, info, repost.quote));
      await movePost(id, sent.channelId, sent.id);
    });
    return true;
  } catch (error) {
    logger.warn({ err: error, guildId: guild.id, id }, 'Message de signalement non mis à jour');
    return false;
  }
}
