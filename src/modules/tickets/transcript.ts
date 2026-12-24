import {
  AttachmentBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
  TimestampStyles,
  time,
  type Message,
  type TextChannel,
} from 'discord.js';

import { UserError } from '../../core/errors';
import type { Ticket } from '../../generated/prisma/client';
import { assertCanSend } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { formatDateTime, formatNumber, noMaskedLinks } from '../../lib/format';
import { describeMember } from '../../lib/members';
import { embedTexts, messageFiles, messageText, plainText } from '../../lib/message-content';
import { getLogChannel, wouldExpose } from '../logs/log.service';

/** Au-delà, seuls les messages les plus récents sont gardés. */
const MAX_MESSAGES = 2000;
const PAGE_SIZE = 100;
/** Discord refuse un fichier de plus de 10 Mo : le ticket ne pourrait plus jamais être supprimé. */
const MAX_BYTES = 9_000_000;

/**
 * Envoie la conversation dans le journal. Lève une erreur si l'envoi échoue : le salon
 * ne doit pas être supprimé sans son archive. Renvoie `false` si le journal est désactivé.
 */
export async function archiveTicket(channel: TextChannel, ticket: Ticket): Promise<boolean> {
  const logChannel = await getLogChannel(channel.guild);
  if (!logChannel) return false;
  assertCanSend(logChannel, [PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles]);
  if (await wouldExpose(channel, logChannel)) {
    throw new UserError(
      `Le journal ${logChannel} est visible par tous : l'archive montrerait une conversation ` +
        "privée. Réserve ce salon à l'équipe, ou choisis-en un autre avec `/config logs`.",
    );
  }

  const { messages, complete } = await fetchMessages(channel);
  const lines = lastLines(messages.map(formatMessage));
  const whole = complete && lines.length === messages.length;
  const header = [
    `Ticket n°${ticket.number} · heures de Paris`,
    ...(whole ? [] : [`(seuls les ${lines.length} derniers messages sont gardés)`]),
  ];
  const text = [...header, '', ...lines].join('\n');
  await logChannel.send({
    embeds: [
      new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle(`🎫 Archive du ticket n°${ticket.number}`)
        .setDescription(
          [
            `**Sujet :** ${noMaskedLinks(ticket.subject)}`,
            ...(await describeSteps(channel, ticket)),
            `**Messages :** ${formatNumber(lines.length)}${whole ? '' : ', les plus récents seulement'}`,
          ].join('\n'),
        )
        .setTimestamp(),
    ],
    files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `${channel.name}.txt` })],
    allowedMentions: { parse: [] },
  });
  return true;
}

/** Qui a ouvert, pris en charge et fermé le ticket. L'archive se relit après leur départ. */
async function describeSteps({ client }: TextChannel, ticket: Ticket): Promise<string[]> {
  const { ownerId, createdAt, claimedBy, closedBy, closedAt } = ticket;
  const step = async (label: string, userId: string, date?: Date | null) =>
    `**${label} :** ${await describeMember(client, userId)}` +
    (date ? `, ${time(date, TimestampStyles.ShortDateTime)}` : '');
  return Promise.all([
    step('Ouvert par', ownerId, createdAt),
    ...(claimedBy ? [step('Pris en charge par', claimedBy)] : []),
    ...(closedBy ? [step('Fermé par', closedBy, closedAt)] : []),
  ]);
}

/** Les derniers messages qui tiennent dans un fichier. */
function lastLines(lines: string[]): string[] {
  let size = 0;
  const tooBig = lines.findLastIndex((line) => {
    size += Buffer.byteLength(line, 'utf8') + 1;
    return size > MAX_BYTES;
  });
  return lines.slice(tooBig + 1);
}

/** Du plus ancien au plus récent. */
async function fetchMessages(
  channel: TextChannel,
): Promise<{ messages: Message<true>[]; complete: boolean }> {
  const messages: Message<true>[] = [];
  while (messages.length < MAX_MESSAGES) {
    const page = await channel.messages.fetch({ limit: PAGE_SIZE, before: messages.at(-1)?.id });
    messages.push(...page.values());
    if (page.size < PAGE_SIZE) return { messages: messages.reverse(), complete: true };
  }
  return { messages: messages.reverse(), complete: false };
}

export function formatMessage(message: Message): string {
  const parts = [
    messageText(message),
    ...embedTexts(message),
    ...messageFiles(message).map((file) => `[fichier : ${file.name}]`),
  ].filter((part) => part !== '');
  // Décaler les lignes suivantes : un message ne doit pas pouvoir imiter celui d'un autre.
  const text = plainText(parts.join('\n'), message.channel).replace(
    /\r\n|[\r\n\u2028\u2029]/g,
    '\n    ',
  );
  return `[${formatDateTime(message.createdAt)}] ${message.author.username} : ${text || '(sans texte)'}`;
}
