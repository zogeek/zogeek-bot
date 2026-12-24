import { randomUUID } from 'node:crypto';

import {
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  type Channel,
  type GuildBasedChannel,
} from 'discord.js';
import { z } from 'zod';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { defineTask } from '../../core/module';
import { scheduleTask } from '../../core/scheduler';
import { prisma } from '../../database/client';
import { sendProblem } from '../../lib/channels';

export const MAX_REMINDERS = 10;

/**
 * Le membre pourrait-il écrire lui-même dans ce salon ? Sinon, un rappel permettrait de parler
 * à travers le bot après un bannissement, une exclusion ou la fermeture d'un ticket ou d'un fil.
 */
async function canSpeak(channel: Channel, userId: string): Promise<boolean> {
  if (channel.isDMBased()) return false;
  const member = await channel.guild.members.fetch(userId);
  const send = channel.isThread()
    ? PermissionFlagsBits.SendMessagesInThreads
    : PermissionFlagsBits.SendMessages;
  const permissions = channel.permissionsFor(member);
  if (member.isCommunicationDisabled()) return false;
  if (!permissions?.has([PermissionFlagsBits.ViewChannel, send])) return false;
  // Les permissions d'un fil sont celles de son salon : elles ne disent pas s'il est fermé.
  if (channel.isThread() && !permissions.has(PermissionFlagsBits.ManageThreads)) {
    if (channel.locked) return false;
    // Lève une erreur de Discord si le membre n'est plus dans le fil.
    if (channel.type === ChannelType.PrivateThread) {
      await channel.members.fetch({ member: userId, force: true });
    }
  }
  return true;
}

/** Un rappel de ce salon arriverait-il en privé ? Le membre peut alors ouvrir ses messages à temps. */
export async function goesPrivate(channel: GuildBasedChannel, userId: string): Promise<boolean> {
  if (sendProblem(channel)) return true;
  try {
    return !(await canSpeak(channel, userId));
  } catch (error) {
    // Le rappel est déjà enregistré : une panne ne doit pas le faire croire perdu.
    return error instanceof DiscordAPIError;
  }
}

export const reminderTask = defineTask({
  type: 'utility.reminder',
  schema: z.object({ userId: z.string(), channelId: z.string(), text: z.string() }),
  async run({ userId, channelId, text }, { client, guildId }) {
    const message = {
      content: `⏰ <@${userId}>, tu m'as demandé de te rappeler : ${text}`,
      allowedMentions: { users: [userId] },
    };
    try {
      const channel = await client.channels.fetch(channelId);
      if (channel?.isSendable() && (await canSpeak(channel, userId))) {
        await channel.send(message);
        return;
      }
    } catch (error) {
      // Panne de Discord : le planificateur réessaiera. Salon perdu ou membre parti : en privé.
      if (!(error instanceof DiscordAPIError)) throw error;
    }
    try {
      const guild = guildId ? client.guilds.cache.get(guildId) : undefined;
      // Sans explication, on ne saurait ni d'où il vient, ni pourquoi il n'est pas dans le salon.
      const why =
        "ℹ️ Je te l'envoie en privé : tu ne peux plus écrire dans le salon prévu, ou moi non plus.";
      await client.users.send(userId, {
        ...message,
        content: [message.content, guild && `**Serveur :** ${guild.name}`, why]
          .filter(Boolean)
          .join('\n'),
      });
    } catch (error) {
      if (!(error instanceof DiscordAPIError)) throw error;
      logger.warn({ err: error, userId }, 'Rappel impossible à envoyer');
    }
  },
});

const ownedBy = (guildId: string, userId: string) => ({
  type: reminderTask.type,
  guildId,
  failedAt: null,
  payload: { path: ['userId'], equals: userId },
});

export async function createReminder(options: {
  guildId: string;
  userId: string;
  channelId: string;
  text: string;
  runAt: Date;
}): Promise<void> {
  const { guildId, runAt, ...payload } = options;
  const count = await prisma.scheduledTask.count({ where: ownedBy(guildId, payload.userId) });
  if (count >= MAX_REMINDERS) {
    throw new UserError(
      `Tu as déjà ${MAX_REMINDERS} rappels en attente. Supprimes-en un avec \`/reminder delete\`.`,
    );
  }
  await scheduleTask(reminderTask, { key: randomUUID(), runAt, payload, guildId });
}

export async function getReminders(guildId: string, userId: string) {
  const rows = await prisma.scheduledTask.findMany({
    where: ownedBy(guildId, userId),
    orderBy: { runAt: 'asc' },
  });
  return rows.map(({ key, runAt, payload }) => ({
    key,
    runAt,
    text: reminderTask.schema.parse(payload).text,
  }));
}

export async function deleteReminder(guildId: string, userId: string, key: string): Promise<void> {
  const { count } = await prisma.scheduledTask.deleteMany({
    where: { ...ownedBy(guildId, userId), key },
  });
  if (count === 0)
    throw new UserError("Ce rappel n'existe plus. Regarde ceux qui restent avec `/reminder list`.");
}
