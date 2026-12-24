import { GatewayIntentBits, MessageFlags, Partials } from 'discord.js';

import { UserError } from '../../core/errors';
import { defineEvent, type BotModule } from '../../core/module';
import { assertDistributable } from '../../lib/roles';
import { roles } from './commands/roles';
import { tempRolePages, temprole } from './commands/temprole';
import {
  forgetRemovedRoles,
  forgetRole,
  giveBackAfterRules,
  giveBackTempRoles,
  tempRoleEndTask,
} from './temp-role.service';

export const rolesModule: BotModule = {
  name: 'roles',
  label: 'Rôles',
  emoji: '🎭',
  description: 'Choisis tes rôles avec des boutons, ou reçois-en un pour une durée',
  disabledNote:
    'Les boutons de rôles ne répondent plus. Les rôles temporaires seront quand même retirés à leur date de fin.',
  // GuildMembers : retours sur le serveur et rôles retirés à la main.
  intents: [GatewayIntentBits.GuildMembers],
  // Sinon discord.js tait le changement d'un membre absent du cache (après un redémarrage).
  partials: [Partials.GuildMember],
  commands: [roles, temprole],
  tasks: [tempRoleEndTask],
  events: [
    defineEvent({ event: 'guildMemberAdd', execute: (member) => giveBackTempRoles(member) }),
    defineEvent({ event: 'guildMemberUpdate', execute: giveBackAfterRules }),
    // Ces deux-là accompagnent la tâche de fin, qui s'exécute même si le module est désactivé.
    defineEvent({ event: 'guildMemberUpdate', evenIfDisabled: true, execute: forgetRemovedRoles }),
    defineEvent({ event: 'roleDelete', evenIfDisabled: true, execute: forgetRole }),
  ],
  components: [
    tempRolePages,
    {
      kind: 'button',
      id: 'toggle',
      async execute(interaction, [roleId = '']) {
        const role = interaction.guild.roles.cache.get(roleId);
        if (!role)
          throw new UserError(
            "Ce rôle n'existe plus. Préviens l'équipe : elle peut renvoyer un panneau à jour.",
          );
        assertDistributable(role);

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const { roles: owned } = interaction.member;
        const remove = owned.cache.has(roleId);
        if (remove) await owned.remove(role, 'Panneau de rôles');
        else await owned.add(role, 'Panneau de rôles');
        await interaction.editReply(
          remove
            ? `➖ Le rôle ${role} t'a été retiré. Clique encore pour le reprendre.`
            : `➕ Tu as reçu le rôle ${role} ! Clique encore pour le retirer.`,
        );
      },
    },
  ],
};
