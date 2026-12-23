import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { auditReason, reasonLine, reasonOption } from '../checks';
import { applySanction } from '../sanction.service';
import { isUnknownBan } from '../unban.task';

export const unban: Command = {
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Débannit un utilisateur')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((option) =>
      option
        .setName('utilisateur')
        .setDescription("Colle l'ID de l'utilisateur à débannir")
        .setRequired(true),
    )
    .addStringOption(reasonOption),
  botPermissions: [PermissionFlagsBits.BanMembers],

  async execute(interaction) {
    const target = interaction.options.getUser('utilisateur', true);
    const reason = interaction.options.getString('raison');

    await interaction.deferReply();
    await applySanction(
      {
        guildId: interaction.guildId,
        userId: target.id,
        moderatorId: interaction.user.id,
        type: SanctionType.UNBAN,
        reason,
      },
      async () => {
        try {
          await interaction.guild.bans.remove(target.id, auditReason(interaction, reason));
        } catch (error) {
          if (isUnknownBan(error)) throw new UserError("Cet utilisateur n'est pas banni.");
          throw error;
        }
      },
    );
    await interaction.editReply(`🔓 **${target.username}** a été débanni.${reasonLine(reason)}`);
  },
};
