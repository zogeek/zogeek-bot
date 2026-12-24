import { PermissionFlagsBits, type GuildBasedChannel, type PermissionResolvable } from 'discord.js';

import { UserError } from '../core/errors';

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
  if (me && !channel.permissionsFor(me).has(needed)) {
    throw new UserError(`Je ne peux pas écrire dans ${channel}. Vérifie mes permissions.`);
  }
}
