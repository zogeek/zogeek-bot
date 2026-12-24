import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  TimestampStyles,
  escapeMarkdown,
  hyperlink,
  time,
  userMention,
  type APIEmbed,
  type Guild,
  type GuildMember,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { logger } from '../../core/logger';
import { prisma } from '../../database/client';
import { type ApplicationStatus, type Application } from '../../generated/prisma/client';
import { fetchPost } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { noMaskedLinks, plural, truncate } from '../../lib/format';
import { LatestRunner } from '../../lib/latest-runner';
import { mentionAndName } from '../../lib/members';
import { countWarnings } from '../moderation/warn.service';
import { getPast } from './application.service';

export const APPLICATIONS_MODULE = 'applications';
/** Cinq réponses, leurs questions et la décision partagent les 6000 caractères d'un message. */
export const MAX_ANSWER = 800;
export const MAX_REASON = 300;

const STATUS: Record<ApplicationStatus, { label: string; color: number }> = {
  PENDING: { label: '📨 En attente', color: Colors.warning },
  ACCEPTED: { label: '✅ Acceptée', color: Colors.success },
  REJECTED: { label: '🚫 Refusée', color: Colors.danger },
};

/** Titre « n°3 », avec un lien vers le message de l'équipe. */
export function applicationLabel({ guildId, number, channelId, postId }: Application): string {
  const label = `n°${number}`;
  return postId
    ? hyperlink(label, `https://discord.com/channels/${guildId}/${channelId}/${postId}`)
    : label;
}

/** Ce que l'équipe doit savoir du candidat. À lire avant une transaction. */
export async function describeCandidate(member: GuildMember): Promise<string> {
  const { guild, user, joinedAt } = member;
  const [warnings, past] = await Promise.all([
    countWarnings(guild.id, user.id),
    getPast(guild.id, user.id),
  ]);
  return [
    `**Candidat :** ${mentionAndName(user)} (\`${user.id}\`)`,
    joinedAt && `**Arrivée :** ${time(joinedAt, TimestampStyles.RelativeTime)}`,
    `**Compte créé :** ${time(user.createdAt, TimestampStyles.RelativeTime)}`,
    `**Avant :** ${plural(past.accepted, 'candidature acceptée', 'candidatures acceptées')}, ${plural(past.rejected, 'refusée')}, ${plural(warnings, 'avertissement compté', 'avertissements comptés')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function answersEmbed(
  { number, position }: Application,
  candidate: string,
  questions: readonly string[],
  answers: readonly string[],
): APIEmbed {
  return new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle(`📨 Candidature n°${number} · ${escapeMarkdown(position)}`)
    .setDescription(candidate)
    .addFields(
      questions.map((name, index) => ({
        name,
        value: truncate(noMaskedLinks(answers[index] ?? ''), MAX_ANSWER) || '*Sans réponse*',
      })),
    )
    .toJSON();
}

/** `answers` : les réponses ne sont que dans le message, elles sont reprises telles quelles. */
export function applicationMessage(application: Application, answers: APIEmbed | undefined) {
  const { id, status, reason, handledBy, handledAt } = application;
  const { label, color } = STATUS[status];
  const lines =
    handledBy && handledAt
      ? [
          `**${label}** par ${userMention(handledBy)}, ${time(handledAt, TimestampStyles.ShortDateTime)}`,
          reason && `**Raison envoyée au candidat :** ${noMaskedLinks(reason)}`,
        ]
      : [`**${label}**`, 'Le candidat recevra ta réponse en message privé.'];
  const embed = new EmbedBuilder().setColor(color).setDescription(lines.filter(Boolean).join('\n'));
  const button = (action: string, text: string, emoji: string, style: ButtonStyle) =>
    new ButtonBuilder()
      .setCustomId(customId(APPLICATIONS_MODULE, action, id))
      .setLabel(text)
      .setEmoji(emoji)
      .setStyle(style);
  const buttons = {
    PENDING: [
      button('accept', 'Accepter', '✅', ButtonStyle.Success),
      button('reject', 'Refuser', '🚫', ButtonStyle.Danger),
    ],
    REJECTED: [button('reconsider', 'Accepter finalement', '↩️', ButtonStyle.Secondary)],
    ACCEPTED: [],
  }[status];
  return {
    embeds: [...(answers ? [answers] : []), embed.toJSON()],
    components:
      buttons.length > 0
        ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons).toJSON()]
        : [],
    allowedMentions: { parse: [] },
  };
}

const refreshes = new LatestRunner();

/** Remet le message à jour depuis la base. Renvoie `false` s'il n'a pas pu l'être. */
export async function refreshApplication(guild: Guild, id: string): Promise<boolean> {
  try {
    await refreshes.run(id, async () => {
      const application = await prisma.application.findUnique({ where: { id } });
      if (!application) return;
      const post = await fetchPost(guild, application);
      if (!post) throw new Error('Message de la candidature introuvable');
      await post.edit(applicationMessage(application, post.embeds[0]?.toJSON()));
    });
    return true;
  } catch (error) {
    logger.warn({ err: error, guildId: guild.id, id }, 'Message de candidature non mis à jour');
    return false;
  }
}
