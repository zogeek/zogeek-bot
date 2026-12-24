import type { Client } from 'discord.js';

import { isModuleEnabled } from './guild-settings';
import { logger } from './logger';
import type { BotModule, EventListener } from './module';

/**
 * Branche les événements d'un module, en ignorant les serveurs où il est désactivé.
 * `run` lance chaque écouteur, ou l'ignore pendant l'arrêt du bot.
 */
export function registerModuleEvents(
  client: Client,
  module: BotModule,
  run: (action: () => Promise<void>) => void,
): void {
  for (const listener of module.events ?? []) {
    client.on(listener.event, (...args: unknown[]) => {
      run(() => runListener(module, listener, args));
    });
  }
}

export async function runListener(
  module: BotModule,
  listener: EventListener,
  args: unknown[],
): Promise<void> {
  const guildId = findGuildId(args);
  try {
    if (guildId && !listener.evenIfDisabled && !(await isModuleEnabled(guildId, module))) return;
    await (listener.execute as (...args: unknown[]) => unknown)(...args);
  } catch (error) {
    logger.error(
      { err: error, module: module.name, event: listener.event, guildId },
      'Erreur dans un événement',
    );
  }
}

/** Retrouve le serveur concerné : message, membre, salon, réaction, serveur... */
export function findGuildId(args: unknown[]): string | null {
  for (const arg of args) {
    if (typeof arg !== 'object' || arg === null) continue;
    const value = arg as {
      id?: unknown;
      guildId?: unknown;
      guild?: { id?: unknown } | null;
      message?: { guildId?: unknown };
      memberCount?: unknown;
    };
    if (typeof value.guildId === 'string') return value.guildId;
    if (typeof value.guild?.id === 'string') return value.guild.id;
    if (typeof value.message?.guildId === 'string') return value.message.guildId;
    // L'argument est lui-même un serveur.
    if (typeof value.memberCount === 'number' && typeof value.id === 'string') return value.id;
  }
  return null;
}
