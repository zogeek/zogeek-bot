import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { ticket } from './commands/ticket';
import { tickets } from './commands/tickets';
import { ticketComponents } from './components';
import { forgetChannel } from './ticket.service';

export const ticketsModule: BotModule = {
  name: 'tickets',
  label: 'Tickets',
  emoji: '🎫',
  description: "Demande de l'aide à l'équipe dans un salon privé",
  disabledNote: 'Les boutons des tickets déjà ouverts ne répondent plus. Leurs salons restent.',
  // Sans MessageContent, l'archive d'un ticket serait vide.
  intents: [GatewayIntentBits.MessageContent],
  commands: [ticket, tickets],
  components: ticketComponents,
  events: [
    defineEvent({ event: 'channelDelete', execute: (channel) => forgetChannel(channel.id) }),
  ],
};
