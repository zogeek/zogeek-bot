import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { accueil } from './commands/accueil';
import { giveAutoRole, sendWelcome } from './welcome.service';

export const welcomeModule: BotModule = {
  name: 'welcome',
  label: 'Accueil',
  emoji: '👋',
  description: 'Bienvenue, départs et rôle automatique',
  // GuildMembers : arrivées et départs.
  intents: [GatewayIntentBits.GuildMembers],
  commands: [accueil],
  events: [
    // Deux écouteurs : un message refusé ne doit pas empêcher de donner le rôle.
    defineEvent({ event: 'guildMemberAdd', execute: giveAutoRole }),
    defineEvent({
      event: 'guildMemberAdd',
      execute: (member) => sendWelcome(member, 'welcomeMessage'),
    }),
    defineEvent({
      event: 'guildMemberRemove',
      execute: (member) => sendWelcome(member, 'goodbyeMessage'),
    }),
  ],
};
