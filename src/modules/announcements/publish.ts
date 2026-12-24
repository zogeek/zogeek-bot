import { EmbedBuilder, channelMention, type Client, type Guild } from 'discord.js';
import { z } from 'zod';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { defineTask } from '../../core/module';
import { scheduleTask } from '../../core/scheduler';
import { discordTransaction, prisma } from '../../database/client';
import type { Announcement, Prisma } from '../../generated/prisma/client';
import { fetchChannel, sendProblem } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { isGone } from '../../lib/discord-errors';
import { sendLog } from '../logs/log.service';
import { announcementMessage } from './mention';
import { nextRun } from './schedule';

export const ANNOUNCEMENTS_MODULE = 'announcements';
/** Au-delà, « ça commence dans 10 minutes » serait faux. Laisse le temps d'un redémarrage. */
export const MAX_LATE_MS = 60 * 60_000;

/** Bloque l'annonce : une publication en cours se termine d'abord. */
export async function lockAnnouncement(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<Announcement | null> {
  await tx.$queryRaw`SELECT "id" FROM "Announcement" WHERE "id" = ${id} FOR UPDATE`;
  return tx.announcement.findUnique({ where: { id } });
}

/**
 * Passe à la date suivante, ou retire une annonce unique publiée. `problem` dit pourquoi rien
 * n'est publié : une annonce unique est alors gardée, arrêtée, pour ne pas perdre son texte.
 * Renvoie l'annonce telle qu'elle était, ou `null` si elle n'est plus à publier.
 */
async function advance(
  tx: Prisma.TransactionClient,
  id: string,
  problem: string | null,
  now: Date,
): Promise<Announcement | null> {
  const row = await lockAnnouncement(tx, id);
  if (!row?.nextRunAt || row.nextRunAt > now) return null;
  const next = nextRun(row.nextRunAt, row, now);
  if (!next && !problem) {
    await tx.announcement.delete({ where: { id } });
    return row;
  }
  await tx.announcement.update({ where: { id }, data: { nextRunAt: next, problem } });
  if (next) await schedulePublication(tx, row, next);
  return row;
}

/** Passe la publication, en le disant dans la liste et dans le journal. */
async function skip(
  guild: Guild | undefined,
  id: string,
  problem: string,
  now: Date,
): Promise<void> {
  const row = await prisma.$transaction((tx) => advance(tx, id, problem, now));
  if (!row) return;
  logger.warn({ guildId: row.guildId, announcementId: id, problem }, 'Annonce non publiée');
  if (!guild) return;
  const advice =
    row.repeat === 'ONCE'
      ? 'Redonne-lui une date avec `/announce schedule`, ou supprime-la avec `/announce delete`.'
      : 'La prochaine reste prévue. Regarde-la avec `/announce list`.';
  // Sans le texte : le journal est peut-être lu par des membres qui ne voient pas ce salon.
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.warning)
      .setTitle('📣 Annonce non publiée')
      .addFields(
        { name: 'Salon', value: channelMention(row.channelId) },
        { name: 'Raison', value: `${problem}\n${advice}` },
      ),
  );
}

export async function publish(client: Client<true>, id: string, now = new Date()): Promise<void> {
  const row = await prisma.announcement.findUnique({ where: { id } });
  if (!row?.nextRunAt || row.nextRunAt > now) return;
  const guild = client.guilds.cache.get(row.guildId);
  // Avant toute erreur possible : au pire, les essais s'arrêtent ici et la suite reste prévue.
  if (now.getTime() - row.nextRunAt.getTime() > MAX_LATE_MS) {
    await skip(guild, id, "J'étais arrêté, ou Discord ne répondait pas, à l'heure prévue.", now);
    return;
  }
  if (!guild) {
    await skip(guild, id, "Je n'étais plus sur le serveur.", now);
    return;
  }
  // Pendant une panne, ses salons peuvent manquer : celui de l'annonce semblerait supprimé.
  if (!guild.available) throw new Error('Serveur Discord indisponible');
  if ((await getGuildSettings(guild.id)).disabledModules.has(ANNOUNCEMENTS_MODULE)) {
    // Choix de l'équipe : rien à signaler dans le journal.
    await skip(undefined, id, 'Le module Annonces était désactivé.', now);
    return;
  }
  const channel = await fetchChannel(guild, row.channelId);
  if (!channel?.isSendable()) {
    await skip(guild, id, "Le salon n'existe plus, ou je ne le vois plus.", now);
    return;
  }
  const problem = sendProblem(channel);
  if (problem) {
    await skip(guild, id, problem, now);
    return;
  }
  try {
    await discordTransaction(async (tx) => {
      const current = await advance(tx, id, null, now);
      if (!current) return;
      // Déplacée entre-temps : le prochain essai relira le salon.
      if (current.channelId !== channel.id) throw new Error("Salon de l'annonce changé");
      // Un rôle supprimé s'afficherait comme une mention cassée.
      const roleId = guild.roles.cache.has(current.roleId ?? '') ? current.roleId : null;
      await channel.send(announcementMessage(guild.id, roleId, current.content));
    });
  } catch (error) {
    if (!isGone(error)) throw error;
    await skip(guild, id, "Discord m'a refusé l'accès au salon.", now);
  }
}

export const publishTask = defineTask({
  type: 'announcements.publish',
  schema: z.object({ announcementId: z.string() }),
  run: ({ announcementId }, { client }) => publish(client, announcementId),
});

export const schedulePublication = (
  tx: Prisma.TransactionClient,
  { id, guildId }: Announcement,
  runAt: Date,
) => scheduleTask(publishTask, { key: id, runAt, payload: { announcementId: id }, guildId }, tx);
