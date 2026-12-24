import {
  ChannelType,
  PermissionFlagsBits,
  type Channel,
  type Guild,
  type GuildBasedChannel,
  type PermissionResolvable,
} from 'discord.js';

import { UserError } from '../core/errors';
import { isGone } from './discord-errors';
import { missingPermissions } from './permissions';

/** Limite de Discord. */
const MAX_CHANNELS_PER_CATEGORY = 50;

/** ID de la catégorie où créer un salon, ou `undefined` si elle est pleine ou n'existe plus. */
export function categoryWithRoom(
  category: GuildBasedChannel | null | undefined,
): string | undefined {
  return category?.type === ChannelType.GuildCategory &&
    category.children.cache.size < MAX_CHANNELS_PER_CATEGORY
    ? category.id
    : undefined;
}

/** Raison pour laquelle le bot ne peut pas envoyer ses messages dans ce salon, ou `null`. */
export function sendProblem(
  channel: GuildBasedChannel,
  extra: PermissionResolvable[] = [],
): string | null {
  const me = channel.guild.members.me;
  const send = channel.isThread()
    ? PermissionFlagsBits.SendMessagesInThreads
    : PermissionFlagsBits.SendMessages;
  const needed = [PermissionFlagsBits.ViewChannel, send, ...extra];
  if (!me) return null;
  const permissions = channel.permissionsFor(me);
  if (permissions.has(needed)) return null;
  return `Je ne peux pas écrire dans ${channel}. ${missingPermissions(permissions.missing(needed))}`;
}

/** Refuse un salon où le bot ne pourrait pas envoyer ses messages. */
export function assertCanSend(channel: GuildBasedChannel, extra?: PermissionResolvable[]): void {
  const problem = sendProblem(channel, extra);
  if (problem) throw new UserError(problem);
}

/**
 * Salon du serveur, ou `null` s'il a disparu. À préférer au cache pour un salon choisi il y a
 * longtemps : un fil archivé n'y est plus après un redémarrage.
 */
export async function fetchChannel(guild: Guild, id: string): Promise<GuildBasedChannel | null> {
  try {
    return await guild.channels.fetch(id);
  } catch (error) {
    if (isGone(error)) return null;
    throw error;
  }
}

/** Rouvre un fil archivé : Discord refuse sinon d'y modifier un message. */
export async function wakeThread(channel: Channel): Promise<void> {
  if (channel.isThread() && channel.archived) await channel.setArchived(false);
}
