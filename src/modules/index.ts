import type { BotModule } from '../core/module';
import { adminModule } from './admin';
import { economyModule } from './economy';
import { levelsModule } from './levels';
import { moderationModule } from './moderation';
import { utilityModule } from './utility';

/** Seul endroit où un module s'enregistre. L'ordre est celui de /help. */
export const modules: BotModule[] = [
  utilityModule,
  economyModule,
  levelsModule,
  moderationModule,
  adminModule,
];
