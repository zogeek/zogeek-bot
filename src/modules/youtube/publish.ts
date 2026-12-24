import { bold, escapeMarkdown, userMention, type Client, type Guild } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { prisma } from '../../database/client';
import type { YoutubeFollow } from '../../generated/prisma/client';
import { fetchChannel, sendProblem } from '../../lib/channels';
import { isGone } from '../../lib/discord-errors';
import { DAY_MS, MINUTE_MS } from '../../lib/duration';
import { Semaphore } from '../../lib/semaphore';
import { announcementMessage } from '../announcements/mention';
import { isBanned } from '../announcements/publish';
import { clearBlocked, reportBlocked } from '../logs/blocked';
import { readFeed, type Feed } from './feed';
import { videoText } from './message';
import { announceOnce, markChecked, newVideos } from './youtube.service';

export const YOUTUBE_MODULE = 'youtube';
export const CHECK_MS = 10 * MINUTE_MS;
/** Une chaîne qui en publie beaucoup d'un coup : la suite attend le passage suivant. */
const MAX_PER_PASS = 3;
/** Lectures de YouTube en même temps. */
const MAX_READS = 5;
/** Le flux de YouTube échoue parfois quelques heures : ne pas alerter l'équipe pour si peu. */
const SILENT_MS = DAY_MS;
/** Après un long arrêt du bot, un seul échec ne prouve pas une panne. */
const MIN_FAILURES = 3;

/** Échecs à la suite, par chaîne YouTube. */
const failures = new Map<string, number>();
const sendKey = (id: string) => `youtube:send:${id}`;
const readKey = (id: string) => `youtube:read:${id}`;

const reportStuck = (guild: Guild, row: YoutubeFollow, problem: string) =>
  reportBlocked(guild, sendKey(row.id), {
    title: 'Vidéo YouTube non annoncée',
    reason: `${bold(escapeMarkdown(row.title))} a publié une vidéo. ${problem}\nJe réessaie toutes les 10 minutes, jusqu'à 24 h après sa sortie.`,
  });

async function publishNew(
  guild: Guild,
  follow: YoutubeFollow,
  feed: Feed,
  now: Date,
): Promise<void> {
  const videos = newVideos(follow, feed.videos, now).slice(0, MAX_PER_PASS);
  if (videos.length === 0) return;
  // Pendant une panne de Discord, les salons semblent tous absents.
  if (!guild.available) return;
  // Sinon il notifierait encore le serveur par sa chaîne, au nom du bot.
  if (await isBanned(guild, follow.createdBy)) {
    await reportStuck(
      guild,
      follow,
      `${userMention(follow.createdBy)}, qui a réglé cette chaîne en dernier, est banni. Vérifie-la, puis change un réglage avec \`/youtube edit\`, ou retire-la avec \`/youtube remove\`.`,
    );
    return;
  }
  const channel = await fetchChannel(guild, follow.channelId);
  if (!channel?.isSendable()) {
    await reportStuck(
      guild,
      follow,
      "Le salon choisi n'existe plus, ou je ne le vois plus. Choisis-en un autre avec `/youtube edit`.",
    );
    return;
  }
  const problem = sendProblem(channel);
  if (problem) {
    await reportStuck(guild, follow, problem);
    return;
  }
  try {
    for (const video of videos) {
      await announceOnce(follow, video.id, ({ roleId, template }) => {
        // Un rôle supprimé s'afficherait comme une mention cassée.
        const role = roleId && guild.roles.cache.has(roleId) ? roleId : null;
        const text = videoText(template, feed.title, video);
        return channel.send(announcementMessage(guild.id, role, text));
      });
    }
    clearBlocked(sendKey(follow.id));
  } catch (error) {
    if (!isGone(error)) throw error;
    await reportStuck(guild, follow, "Discord m'a refusé l'accès au salon choisi.");
  }
}

async function reportSilent(guild: Guild, row: YoutubeFollow, now: Date): Promise<void> {
  if ((failures.get(row.youtubeId) ?? 0) < MIN_FAILURES) return;
  if (now.getTime() - row.checkedAt.getTime() < SILENT_MS) return;
  await reportBlocked(guild, readKey(row.id), {
    title: 'Chaîne YouTube illisible',
    reason: `YouTube ne me donne plus les vidéos de ${bold(escapeMarkdown(row.title))} depuis plus de 24 h. Si elle a été supprimée, retire-la avec \`/youtube remove\`. Sinon, les annonces reprendront toutes seules.`,
  });
}

type Followed = { guild: Guild; row: YoutubeFollow };

async function check(youtubeId: string, followed: Followed[], now: Date): Promise<void> {
  let feed: Feed;
  try {
    feed = await readFeed(youtubeId);
  } catch (error) {
    logger.warn({ err: error, youtubeId }, 'Chaîne YouTube non lue');
    failures.set(youtubeId, (failures.get(youtubeId) ?? 0) + 1);
    for (const { guild, row } of followed) await reportSilent(guild, row, now);
    return;
  }
  failures.delete(youtubeId);
  await markChecked(youtubeId, feed.title, now);
  for (const { guild, row } of followed) {
    clearBlocked(readKey(row.id));
    try {
      await publishNew(guild, row, feed, now);
    } catch (error) {
      // Un serveur en échec ne doit pas priver les autres de l'annonce.
      logger.warn({ err: error, guildId: guild.id, youtubeId }, 'Vidéo YouTube non annoncée');
    }
  }
}

/** Lit chaque chaîne une seule fois, même suivie par plusieurs serveurs. */
export async function checkAll(client: Client<true>, now = new Date()): Promise<void> {
  const rows = await prisma.youtubeFollow.findMany({
    where: { guildId: { in: [...client.guilds.cache.keys()] } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const channels = new Map<string, Followed[]>();
  for (const row of rows) {
    const guild = client.guilds.cache.get(row.guildId);
    if (!guild) continue;
    if ((await getGuildSettings(guild.id)).disabledModules.has(YOUTUBE_MODULE)) continue;
    channels.set(row.youtubeId, [...(channels.get(row.youtubeId) ?? []), { guild, row }]);
  }
  const reads = new Semaphore(MAX_READS);
  await Promise.all(
    [...channels].map(([youtubeId, followed]) =>
      reads.run(async () => {
        try {
          await check(youtubeId, followed, now);
        } catch (error) {
          logger.error({ err: error, youtubeId }, 'Chaîne YouTube non vérifiée');
        }
      }),
    ),
  );
}
