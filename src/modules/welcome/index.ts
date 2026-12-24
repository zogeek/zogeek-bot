import { GatewayIntentBits, Partials } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { welcome } from './commands/welcome';
import { giveAutoRole, giveRoleAfterRules, sendWelcome } from './welcome.service';

export const welcomeModule: BotModule = {
  name: 'welcome',
  label: 'Accueil',
  emoji: '👋',
  description: 'Accueille les nouveaux membres et leur donne un rôle',
  // GuildMembers : arrivées et départs.
  intents: [GatewayIntentBits.GuildMembers],
  // Sinon discord.js tait le départ d'un membre absent du cache (après un redémarrage).
  partials: [Partials.GuildMember],
  commands: [welcome],
  events: [
    // Deux écouteurs : un message refusé ne doit pas empêcher de donner le rôle.
    defineEvent({ event: 'guildMemberAdd', execute: giveAutoRole }),
    defineEvent({ event: 'guildMemberUpdate', execute: giveRoleAfterRules }),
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
