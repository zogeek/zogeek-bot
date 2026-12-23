import { GatewayIntentBits } from 'discord.js';

import type { BotModule } from '../../core/module';
import { help } from './commands/help';
import { ping } from './commands/ping';
import { serverinfo } from './commands/serverinfo';
import { userinfo } from './commands/userinfo';

export const utilityModule: BotModule = {
  name: 'utility',
  label: 'Utilitaires',
  emoji: '🔧',
  description: 'Aide et informations',
  core: true,
  // GuildMembers : pour compter les humains et les bots dans /serverinfo.
  intents: [GatewayIntentBits.GuildMembers],
  commands: [help, ping, serverinfo, userinfo],
};
