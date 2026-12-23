import { GatewayIntentBits } from 'discord.js';

import type { BotModule } from '../../core/module';
import { avatar } from './commands/avatar';
import { help } from './commands/help';
import { ping } from './commands/ping';
import { rappel } from './commands/rappel';
import { serverinfo } from './commands/serverinfo';
import { sondage } from './commands/sondage';
import { userinfo } from './commands/userinfo';
import { reminderTask } from './reminder.service';

export const utilityModule: BotModule = {
  name: 'utility',
  label: 'Utilitaires',
  emoji: '🔧',
  description: 'Aide, informations, sondages et rappels',
  core: true,
  // GuildMembers : pour compter les humains et les bots dans /serverinfo.
  intents: [GatewayIntentBits.GuildMembers],
  commands: [help, ping, serverinfo, userinfo, avatar, sondage, rappel],
  tasks: [reminderTask],
};
