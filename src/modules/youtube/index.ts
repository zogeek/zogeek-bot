import type { BotModule } from '../../core/module';
import { youtube } from './commands/youtube';
import { CHECK_MS, YOUTUBE_MODULE, checkAll } from './publish';

export const youtubeModule: BotModule = {
  name: YOUTUBE_MODULE,
  label: 'YouTube',
  emoji: '📺',
  description: 'Annonce les nouvelles vidéos des chaînes YouTube choisies',
  disabledNote:
    "Les vidéos ne sont plus annoncées. À la réactivation, celles sorties depuis moins de 24 h le seront encore : retire d'abord les chaînes avec `/youtube remove` pour l'éviter.",
  commands: [youtube],
  jobs: [{ name: 'youtube', everyMs: CHECK_MS, run: (client) => checkAll(client) }],
};
