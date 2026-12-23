import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { assertCanSanction, auditReason, reasonLine, reasonOption } from '../checks';
import { applySanction } from '../sanction.service';

export const kick: Command = {
  data: new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Expulse un membre, qui pourra revenir avec une invitation')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption((option) =>
      option.setName('utilisateur').setDescription('Le membre à expulser').setRequired(true),
    )
    .addStringOption(reasonOption),
  botPermissions: [PermissionFlagsBits.KickMembers],

  async execute(interaction) {
    const member = interaction.options.getMember('utilisateur');
    const reason = interaction.options.getString('raison');
    if (!member) throw new UserError("Cet utilisateur n'est pas sur ce serveur.");
    assertCanSanction(interaction, member.id, member, 'kickable');

    await interaction.deferReply();
    await applySanction(
      {
        guildId: interaction.guildId,
        userId: member.id,
        moderatorId: interaction.user.id,
        type: SanctionType.KICK,
        reason,
      },
      () => member.kick(auditReason(interaction, reason)),
    );
    await interaction.editReply(
      `👢 **${member.user.username}** a été expulsé.${reasonLine(reason)}`,
    );
  },
};
