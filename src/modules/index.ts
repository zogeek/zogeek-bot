import type { BotModule } from '../core/module';
import { adminModule } from './admin';
import { announcementsModule } from './announcements';
import { applicationsModule } from './applications';
import { backupsModule } from './backups';
import { birthdaysModule } from './birthdays';
import { countersModule } from './counters';
import { economyModule } from './economy';
import { faqModule } from './faq';
import { giveawaysModule } from './giveaways';
import { invitesModule } from './invites';
import { levelsModule } from './levels';
import { moderationModule } from './moderation';
import { logsModule } from './logs';
import { reportsModule } from './reports';
import { rolesModule } from './roles';
import { securityModule } from './security';
import { starboardModule } from './starboard';
import { stickyModule } from './sticky';
import { suggestionsModule } from './suggestions';
import { ticketsModule } from './tickets';
import { utilityModule } from './utility';
import { voiceModule } from './voice';
import { welcomeModule } from './welcome';
import { youtubeModule } from './youtube';

/** Seul endroit où un module s'enregistre. L'ordre est celui de /help. */
export const modules: BotModule[] = [
  utilityModule,
  economyModule,
  levelsModule,
  giveawaysModule,
  suggestionsModule,
  starboardModule,
  faqModule,
  ticketsModule,
  voiceModule,
  welcomeModule,
  invitesModule,
  countersModule,
  birthdaysModule,
  announcementsModule,
  youtubeModule,
  stickyModule,
  rolesModule,
  reportsModule,
  applicationsModule,
  moderationModule,
  securityModule,
  logsModule,
  backupsModule,
  adminModule,
];
