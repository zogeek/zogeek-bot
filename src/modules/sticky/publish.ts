import {
  DiscordAPIError,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  channelMention,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type GuildTextBasedChannel,
  type Message,
} from 'discord.js';

import { logger } from '../../core/logger';
import { sendProblem } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { isForbidden } from '../../lib/discord-errors';
import { Semaphore } from '../../lib/semaphore';
import { sendLog } from '../logs/log.service';
import {
  forgetStickies,
  hasSticky,
  listStickies,
  moveDown,
  type StickyActions,
} from './sticky.service';

export const STICKY_MODULE = 'sticky';
/** Dans une conversation animée, le message descend une fois par passage, pas à chaque message. */
export const REFRESH_MS = 10_000;

/** Salons où quelqu'un a écrit depuis le dernier passage. */
const buried = new Set<string>();
/** Salons bloqués déjà signalés dans le journal. */
const reported = new Set<string>();
/** Laisse aux commandes des membres le reste des transactions qui attendent Discord. */
const slots = new Semaphore(2);

export const stickyProblem = (channel: GuildBasedChannel) =>
  sendProblem(channel, [PermissionFlagsBits.EmbedLinks]);

export function stickyMessage(content: string) {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle("📍 À lire avant d'écrire")
        .setDescription(content),
    ],
    allowedMentions: { parse: [] },
    // Sans cela, il ferait sonner le téléphone de ceux qui suivent tout le salon.
    flags: MessageFlags.SuppressNotifications as const,
  };
}

/** Supprime un message du bot. Renvoie `false` si Discord ne laisse plus accéder au salon. */
export async function deleteMessage(
  channel: GuildTextBasedChannel,
  messageId: string,
): Promise<boolean> {
  try {
    await channel.messages.delete(messageId);
    return true;
  } catch (error) {
    if (isForbidden(error)) return false;
    const gone = [RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.UnknownChannel];
    if (error instanceof DiscordAPIError && gone.includes(Number(error.code))) return true;
    throw error;
  }
}

export const actionsIn = (channel: GuildTextBasedChannel): StickyActions => ({
  send: async (content) => (await channel.send(stickyMessage(content))).id,
  remove: (messageId) => deleteMessage(channel, messageId),
});

/** Retient qu'un message est arrivé. Le travail se fait au prochain passage de `refreshBuried`. */
export async function noteMessage(message: Message): Promise<void> {
  if (!message.inGuild()) return;
  // Un autre bot avec sa propre version de cette fonction répondrait à chaque message, sans fin.
  const own = message.author.id === message.client.user.id;
  if (!own && (message.author.bot || message.webhookId)) return;
  if (await hasSticky(message.guildId, message.channelId)) buried.add(message.channelId);
}

/** Personne n'a lancé de commande : sans ce message, le rappel resterait en haut en silence. */
async function reportStuck(channel: GuildTextBasedChannel): Promise<void> {
  if (reported.has(channel.id)) return;
  reported.add(channel.id);
  const reason =
    stickyProblem(channel) ??
    `Discord refuse que j'écrive dans ${channelMention(channel.id)}. Vérifie les permissions de ce salon.`;
  await sendLog(
    channel.guild,
    new EmbedBuilder()
      .setColor(Colors.danger)
      .setTitle('⚠️ Message collant bloqué')
      .setDescription(
        `${reason}\nIl redescendra tout seul une fois la permission rendue. Pour l'arrêter : \`/sticky remove\`.`,
      ),
  );
}

async function refresh(client: Client<true>, channelId: string): Promise<void> {
  const channel = client.channels.cache.get(channelId);
  if (!channel?.isTextBased() || channel.isDMBased()) return;
  try {
    if (stickyProblem(channel)) {
      await reportStuck(channel);
      return;
    }
    await moveDown(channelId, () => channel.lastMessageId, actionsIn(channel));
    reported.delete(channelId);
  } catch (error) {
    if (isForbidden(error)) await reportStuck(channel);
    // Le prochain message du salon réessaiera.
    else logger.warn({ err: error, guildId: channel.guildId, channelId }, 'Message collant bloqué');
  }
}

/** Redescend les messages collants des salons où quelqu'un a écrit. */
export async function refreshBuried(client: Client<true>): Promise<void> {
  const due = [...buried];
  buried.clear();
  await Promise.all(due.map((channelId) => slots.run(() => refresh(client, channelId))));
}

export async function forgetChannel(guildId: string, channelId: string): Promise<void> {
  buried.delete(channelId);
  reported.delete(channelId);
  await forgetStickies(guildId, [channelId]);
}

/** Salons supprimés pendant que le bot était arrêté. */
export async function forgetLost(guild: Guild): Promise<void> {
  // Pendant une panne de Discord, tous les salons semblent absents.
  if (!guild.available) return;
  const lost = (await listStickies(guild.id)).filter(
    ({ channelId }) => !guild.channels.cache.has(channelId),
  );
  await forgetStickies(
    guild.id,
    lost.map(({ channelId }) => channelId),
  );
}
