import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { leaderboard } from './commands/leaderboard';
import { rank } from './commands/rank';
import { rewards } from './commands/rewards';
import { createXpListener } from './message-xp';

export const levelsModule: BotModule = {
  name: 'levels',
  label: 'Niveaux',
  emoji: '📈',
  description: 'XP par message, niveaux et classement',
  // Seul l'envoi d'un message compte, pas son texte.
  intents: [GatewayIntentBits.GuildMessages],
  commands: [rank, leaderboard, rewards],
  events: [defineEvent({ event: 'messageCreate', execute: createXpListener() })],
};
