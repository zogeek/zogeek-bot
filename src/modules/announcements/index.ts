import type { BotModule } from '../../core/module';
import { announce, announcementPages } from './commands/announce';
import { announcementForms } from './form';
import { ANNOUNCEMENTS_MODULE, publishTask } from './publish';

export const announcementsModule: BotModule = {
  name: ANNOUNCEMENTS_MODULE,
  label: 'Annonces',
  emoji: '📣',
  description: "Publie les annonces de l'équipe à l'heure prévue, une fois ou régulièrement",
  commands: [announce],
  components: [...announcementForms, announcementPages],
  tasks: [publishTask],
};
