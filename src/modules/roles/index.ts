import { MessageFlags } from 'discord.js';

import { UserError } from '../../core/errors';
import type { BotModule } from '../../core/module';
import { assertDistributable } from '../../lib/roles';
import { roles } from './commands/roles';

export const rolesModule: BotModule = {
  name: 'roles',
  label: 'Rôles',
  emoji: '🎭',
  description: 'Panneaux pour choisir ses rôles',
  commands: [roles],
  components: [
    {
      kind: 'button',
      id: 'toggle',
      async execute(interaction, [roleId = '']) {
        const role = interaction.guild.roles.cache.get(roleId);
        if (!role) throw new UserError("Ce rôle n'existe plus.");
        assertDistributable(role);

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const { roles: owned } = interaction.member;
        const remove = owned.cache.has(roleId);
        if (remove) await owned.remove(role, 'Panneau de rôles');
        else await owned.add(role, 'Panneau de rôles');
        await interaction.editReply(
          remove ? `➖ Le rôle ${role} t'a été retiré.` : `➕ Tu as reçu le rôle ${role} !`,
        );
      },
    },
  ],
};
