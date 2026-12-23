import { defineEvent, type BotModule } from '../../core/module';
import { ticket } from './commands/ticket';
import { tickets } from './commands/tickets';
import { ticketComponents } from './components';
import { forgetChannel } from './ticket.service';

export const ticketsModule: BotModule = {
  name: 'tickets',
  label: 'Tickets',
  emoji: '🎫',
  description: "Demandes d'aide dans un salon privé",
  commands: [ticket, tickets],
  components: ticketComponents,
  events: [
    defineEvent({ event: 'channelDelete', execute: (channel) => forgetChannel(channel.id) }),
  ],
};
