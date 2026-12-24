import { GatewayIntentBits, Partials } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { MINUTE_MS } from '../../lib/duration';
import { forgetBirthday } from './birthday.service';
import { BIRTHDAYS_MODULE, celebrateEverywhere, roleEndTask } from './celebrate';
import { birthday, birthdayPages } from './commands/birthday';
import { birthdays } from './commands/birthdays';

export const birthdaysModule: BotModule = {
  name: BIRTHDAYS_MODULE,
  label: 'Anniversaires',
  emoji: '🎂',
  description: 'Donne ta date et le serveur te fête le jour de ton anniversaire',
  // GuildMembers : départs, et liste des membres à fêter.
  intents: [GatewayIntentBits.GuildMembers],
  // Sinon discord.js tait le départ d'un membre absent du cache (après un redémarrage).
  partials: [Partials.GuildMember],
  commands: [birthday, birthdays],
  components: [birthdayPages],
  tasks: [roleEndTask],
  jobs: [{ name: 'anniversaires', everyMs: 5 * MINUTE_MS, run: celebrateEverywhere }],
  events: [
    defineEvent({
      event: 'guildMemberRemove',
      // La date d'un membre parti ne sert plus à rien, même si le module est désactivé.
      evenIfDisabled: true,
      async execute(member) {
        await forgetBirthday(member.guild.id, member.id);
      },
    }),
  ],
};
