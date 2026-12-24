import type { BotModule } from '../../core/module';
import { configCommand } from './commands/config';
import { modulesCommand } from './commands/modules';

export const adminModule: BotModule = {
  name: 'admin',
  label: 'Administration',
  emoji: '⚙️',
  description: 'Règle le bot et choisis ses modules',
  core: true,
  commands: [configCommand, modulesCommand],
};
