import {
  DiscordAPIError,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  ReactionType,
  Routes,
  type APIUser,
  type Guild,
  type GuildBasedChannel,
  type GuildTextBasedChannel,
} from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import type { StarredMessage } from '../../generated/prisma/client';
import { fetchChannel, sendProblem } from '../../lib/channels';
import { isForbidden, isGone } from '../../lib/discord-errors';
import { LatestRunner } from '../../lib/latest-runner';
import { clearBlocked, reportBlocked } from '../logs/blocked';
import { isPublic, wouldExpose } from '../logs/log.service';
import { MAX_STARS, starMessage } from './starboard.message';
import { forgetStarred, getStarred, hideCopies, publishCopy } from './starboard.service';

export const STAR = '⭐';

const syncs = new LatestRunner();
/** Messages que Discord vient de supprimer : leur copie doit partir aussi. */
const deleted = new Set<string>();

const isUnknown = (error: unknown) =>
  error instanceof DiscordAPIError &&
  [RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.UnknownChannel].includes(
    Number(error.code),
  );

function isAgeRestricted(channel: GuildBasedChannel): boolean {
  const owner = channel.isThread() ? channel.parent : channel;
  return owner !== null && 'nsfw' in owner && owner.nsfw;
}

/** Un message d'un salon privé ou réservé aux adultes ne doit pas être montré ailleurs. */
async function canCopy(source: GuildBasedChannel, board: GuildBasedChannel): Promise<boolean> {
  if (source.id === board.id) return false;
  if (isAgeRestricted(source) && !isAgeRestricted(board)) return false;
  return (await isPublic(source)) && !(await wouldExpose(source, board));
}

/**
 * Compte les étoiles, sans celle de l'auteur ni celles des bots. Demandé à Discord à chaque fois :
 * le total gardé en mémoire est faux après un redémarrage ou une coupure.
 */
async function countStars(channel: GuildBasedChannel, messageId: string, authorId: string) {
  const voters = new Set<string>();
  // Discord range les super réactions à part. Un membre peut avoir mis les deux.
  for (const type of [ReactionType.Normal, ReactionType.Super]) {
    const users = (await channel.client.rest.get(
      Routes.channelMessageReaction(channel.id, messageId, encodeURIComponent(STAR)),
      { query: new URLSearchParams({ limit: String(MAX_STARS), type: String(type) }) },
    )) as APIUser[];
    if (users.length >= MAX_STARS) return MAX_STARS;
    for (const { id, bot } of users) if (!bot && id !== authorId) voters.add(id);
  }
  return Math.min(voters.size, MAX_STARS);
}

/** Oublie le message et supprime sa copie, si elle existe encore. */
function remove(guild: Guild, messageId: string): Promise<void> {
  return forgetStarred(messageId, async ({ boardId, postId }) => {
    const board = await fetchChannel(guild, boardId);
    if (!postId || !board?.isTextBased()) return;
    try {
      await board.messages.delete(postId);
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  });
}

async function update(
  channel: GuildTextBasedChannel,
  messageId: string,
  starred: StarredMessage | null,
): Promise<void> {
  const { guild } = channel;
  const { config } = await getGuildSettings(guild.id);
  if (!config.starboardChannel) return;
  // Une copie reste dans le salon où elle a été publiée, même si le réglage a changé.
  const board = guild.channels.cache.get(starred?.boardId ?? config.starboardChannel);
  if (!board?.isSendable() || !(await canCopy(channel, board))) return;

  const message = await channel.messages.fetch(messageId);
  if (message.author.bot || message.webhookId || message.system) return;
  const stars = await countStars(channel, messageId, message.author.id);

  if (!starred) {
    if (stars < config.starboardMin) return;
    const data = { messageId, guildId: guild.id, boardId: board.id };
    const blocked = `starboard:${board.id}`;
    try {
      await publishCopy(data, () => board.send(starMessage(message, stars)));
      clearBlocked(blocked);
    } catch (error) {
      if (isForbidden(error)) {
        const problem =
          sendProblem(board, [PermissionFlagsBits.EmbedLinks]) ??
          `Discord refuse que j'écrive dans ${board}.`;
        await reportBlocked(guild, blocked, {
          title: "Tableau d'honneur bloqué",
          reason: `${problem}\nUn message étoilé sera recopié à sa prochaine étoile, une fois la permission rendue.`,
        });
      }
      throw error;
    }
    return;
  }
  // Pas de retrait dès qu'une étoile manque : la copie apparaîtrait et disparaîtrait sans fin.
  if (stars === 0) {
    await remove(guild, messageId);
    return;
  }
  const { postId } = starred;
  if (!postId) return;
  try {
    await board.messages.edit(postId, starMessage(message, stars));
  } catch (error) {
    // Copie supprimée par l'équipe pendant que le bot était arrêté.
    if (!isUnknown(error)) throw error;
    await hideCopies(guild.id, [postId]);
  }
}

/**
 * Met la copie d'accord avec le message : publiée, à jour ou retirée. Une mise à jour à la fois
 * par message, la dernière voyant toujours l'état le plus récent. Ne lève jamais d'erreur.
 */
export async function syncStars(channel: GuildTextBasedChannel, messageId: string): Promise<void> {
  try {
    await syncs.run(messageId, async () => {
      const starred = await getStarred(messageId);
      if (deleted.has(messageId)) {
        if (starred) await remove(channel.guild, messageId);
        return;
      }
      // Copie supprimée par l'équipe : elle ne doit pas revenir.
      if (starred && !starred.postId) return;
      try {
        await update(channel, messageId, starred);
      } catch (error) {
        if (!isUnknown(error)) throw error;
        // Message supprimé entre-temps.
        if (starred) await remove(channel.guild, messageId);
      }
    });
  } catch (error) {
    logger.warn(
      { err: error, guildId: channel.guildId, messageId },

      "Tableau d'honneur non mis à jour",
    );
  }
}

/** Des messages ont disparu : retirer leurs copies, et retenir les copies supprimées à la main. */
export async function handleDeleted(
  channel: GuildTextBasedChannel,
  messageIds: string[],
): Promise<void> {
  await hideCopies(channel.guildId, messageIds);
  // Même file que les étoiles : une copie en cours de publication sera retirée juste après.
  for (const id of messageIds) deleted.add(id);
  for (const id of messageIds) {
    await syncStars(channel, id);
    deleted.delete(id);
  }
}
