import { PermissionFlagsBits, type GuildBasedChannel, type PermissionResolvable } from 'discord.js';

import { UserError } from '../core/errors';

/** Refuse un salon où le bot ne pourrait pas envoyer ses messages. */
export function assertCanSend(
  channel: GuildBasedChannel,
  extra: PermissionResolvable[] = [],
): void {
  const me = channel.guild.members.me;
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, ...extra];
  if (me && !channel.permissionsFor(me).has(needed)) {
    throw new UserError(`Je ne peux pas écrire dans ${channel}. Vérifie mes permissions.`);
  }
}
