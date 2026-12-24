import {
  ChannelType,
  PermissionFlagsBits,
  type GuildBasedChannel,
  type PermissionResolvable,
} from 'discord.js';

import { UserError } from '../core/errors';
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

/** Refuse un salon où le bot ne pourrait pas envoyer ses messages. */
export function assertCanSend(
  channel: GuildBasedChannel,
  extra: PermissionResolvable[] = [],
): void {
  const me = channel.guild.members.me;
  const send = channel.isThread()
    ? PermissionFlagsBits.SendMessagesInThreads
    : PermissionFlagsBits.SendMessages;
  const needed = [PermissionFlagsBits.ViewChannel, send, ...extra];
  if (!me) return;
  const permissions = channel.permissionsFor(me);
  if (permissions.has(needed)) return;
  throw new UserError(
    `Je ne peux pas écrire dans ${channel}. ${missingPermissions(permissions.missing(needed))}`,
  );
}
