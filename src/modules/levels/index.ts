import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { leaderboard, leaderboardPages } from './commands/leaderboard';
import { rank } from './commands/rank';
import { rewards } from './commands/rewards';
import { createXpListener } from './message-xp';

export const levelsModule: BotModule = {
  name: 'levels',
  label: 'Niveaux',
  emoji: '📈',
  description: "Gagne de l'XP en écrivant, monte de niveau et vise le classement",
  // Seul l'envoi d'un message compte, pas son texte.
  intents: [GatewayIntentBits.GuildMessages],
  commands: [rank, leaderboard, rewards],
  components: [leaderboardPages],
  events: [defineEvent({ event: 'messageCreate', execute: createXpListener() })],
};
