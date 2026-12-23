import type { BotModule } from '../../core/module';
import { configCommand } from './commands/config';
import { modulesCommand } from './commands/modules';

export const adminModule: BotModule = {
  name: 'admin',
  label: 'Administration',
  emoji: '⚙️',
  description: 'Configuration du bot',
  core: true,
  commands: [configCommand, modulesCommand],
};
