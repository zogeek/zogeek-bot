import { randomUUID } from 'node:crypto';

import { DiscordAPIError } from 'discord.js';
import { z } from 'zod';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { defineTask } from '../../core/module';
import { scheduleTask } from '../../core/scheduler';
import { prisma } from '../../database/client';

export const MAX_REMINDERS = 10;

export const reminderTask = defineTask({
  type: 'utility.reminder',
  schema: z.object({ userId: z.string(), channelId: z.string(), text: z.string() }),
  async run({ userId, channelId, text }, { client }) {
    const message = {
      content: `⏰ <@${userId}>, tu m'as demandé de te rappeler : ${text}`,
      allowedMentions: { users: [userId] },
    };
    try {
      const channel = await client.channels.fetch(channelId);
      if (channel?.isSendable()) {
        await channel.send(message);
        return;
      }
    } catch (error) {
      // Panne de Discord : le planificateur réessaiera. Salon perdu : essayer en privé.
      if (!(error instanceof DiscordAPIError)) throw error;
    }
    try {
      await client.users.send(userId, message);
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
    throw new UserError(`Tu as déjà ${MAX_REMINDERS} rappels en attente.`);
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
  if (count === 0) throw new UserError("Ce rappel n'existe plus.");
}
