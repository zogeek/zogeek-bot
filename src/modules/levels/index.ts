import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { leaderboard } from './commands/leaderboard';
import { rank } from './commands/rank';
import { createXpListener } from './message-xp';

export const levelsModule: BotModule = {
  name: 'levels',
  label: 'Niveaux',
  emoji: '📈',
  description: 'XP par message, niveaux et classement',
  // Le contenu des messages n'est pas lu : MessageContent est inutile.
  intents: [GatewayIntentBits.GuildMessages],
  commands: [rank, leaderboard],
  events: [defineEvent({ event: 'messageCreate', execute: createXpListener() })],
};
