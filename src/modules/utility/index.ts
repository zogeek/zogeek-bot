import { GatewayIntentBits } from 'discord.js';

import type { BotModule } from '../../core/module';
import { avatar } from './commands/avatar';
import { help, helpMenu } from './commands/help';
import { ping } from './commands/ping';
import { reminder } from './commands/reminder';
import { serverinfo } from './commands/serverinfo';
import { poll } from './commands/poll';
import { userinfo } from './commands/userinfo';
import { reminderTask } from './reminder.service';

export const utilityModule: BotModule = {
  name: 'utility',
  label: 'Utilitaires',
  emoji: '🔧',
  description: "Trouve de l'aide, des informations, des sondages et des rappels",
  core: true,
  // GuildMembers : pour compter les humains et les bots dans /serverinfo.
  intents: [GatewayIntentBits.GuildMembers],
  commands: [help, ping, serverinfo, userinfo, avatar, poll, reminder],
  components: [helpMenu],
  tasks: [reminderTask],
};
