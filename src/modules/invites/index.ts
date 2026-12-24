import { GatewayIntentBits, Partials } from 'discord.js';

import { logger } from '../../core/logger';
import { defineEvent, type BotModule } from '../../core/module';
import { MINUTE_MS } from '../../lib/duration';
import { forgetOldArrivals, recordAllMissedDepartures, recordDeparture } from './arrival.service';
import { invites, topPages } from './commands/invites';
import { invitedPages, invitetracker } from './commands/invitetracker';
import { INVITES_MODULE, inviteTracker } from './tracker';

export const invitesModule: BotModule = {
  name: INVITES_MODULE,
  label: 'Invitations',
  emoji: '🔗',
  description: 'Montre qui a fait venir chaque membre, avec un classement',
  disabledNote:
    'Les arrivées ne sont plus notées. Celles qui ont lieu pendant ce temps resteront sans origine.',
  // GuildMembers : arrivées et départs. GuildInvites : liens créés et supprimés.
  intents: [GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildInvites],
  // Sinon discord.js tait le départ d'un membre absent du cache (après un redémarrage).
  partials: [Partials.GuildMember],
  commands: [invites, invitetracker],
  components: [topPages, invitedPages],
  events: [
    defineEvent({
      event: 'guildMemberAdd',
      // Rien n'est noté pendant ce temps, mais le relevé des invitations devient faux.
      evenIfDisabled: true,
      execute: (member) => inviteTracker.join(member),
    }),
    defineEvent({
      event: 'guildMemberRemove',
      // Sinon un membre parti pendant ce temps compterait toujours.
      evenIfDisabled: true,
      execute: (member) => recordDeparture(member.guild.id, [member.id]),
    }),
    defineEvent({
      event: 'inviteCreate',
      execute(invite) {
        if (invite.guild) inviteTracker.created(invite.guild.id, invite);
      },
    }),
    defineEvent({
      event: 'inviteDelete',
      execute(invite) {
        if (invite.guild) inviteTracker.deleted(invite.guild.id, invite.code);
      },
    }),
  ],
  jobs: [
    // Dès le démarrage du bot, puis régulièrement.
    {
      name: 'lecture des invitations',
      everyMs: 10 * MINUTE_MS,
      run: (client) => inviteTracker.refreshAll(client),
    },
    // Même suivi arrêté : ceux déjà comptés doivent rester justes.
    { name: 'départs manqués', everyMs: 60 * MINUTE_MS, run: recordAllMissedDepartures },
    {
      name: 'anciennes arrivées',
      everyMs: 60 * MINUTE_MS,
      async run() {
        const count = await forgetOldArrivals();
        if (count > 0) logger.debug({ count }, 'Anciennes arrivées effacées');
      },
    },
  ],
};
