import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { counter } from './commands/counter';
import { COUNTERS_MODULE, REFRESH_MS, forgetChannel, refreshAll } from './refresh';

export const countersModule: BotModule = {
  name: COUNTERS_MODULE,
  label: 'Compteurs',
  emoji: '🔢',
  description: 'Affiche le nombre de membres ou de boosts dans la liste des salons',
  disabledNote:
    'Les salons des compteurs restent, mais leur nombre ne change plus. Supprime-les à la main, ou avec `/counter delete` avant de désactiver le module.',
  // GuildMembers : arrivées, départs et rôles, sans redemander la liste des membres.
  intents: [GatewayIntentBits.GuildMembers],
  commands: [counter],
  events: [
    defineEvent({
      event: 'channelDelete',
      evenIfDisabled: true,
      execute: (channel) => forgetChannel(channel.id),
    }),
  ],
  jobs: [{ name: 'compteurs', everyMs: REFRESH_MS, run: refreshAll }],
};
