import type { GuildMember, Message, MessageCreateOptions } from 'discord.js';

import { logger } from '../core/logger';

/**
 * Écrit à un membre en privé. Renvoie `null` s'il ne peut pas être joint, souvent parce que ses
 * messages privés sont fermés : cela ne doit jamais empêcher l'action en cours.
 */
export async function sendPrivate(
  member: GuildMember,
  message: string | MessageCreateOptions,
): Promise<Message | null> {
  try {
    return await member.send(message);
  } catch (error) {
    logger.debug({ err: error, userId: member.id }, 'Message privé refusé');
    return null;
  }
}

/** Retire un message privé qui annonçait une action finalement refusée. */
export async function takeBack(message: Message | null): Promise<void> {
  try {
    await message?.delete();
  } catch (error) {
    logger.warn({ err: error }, 'Message privé non retiré');
  }
}
