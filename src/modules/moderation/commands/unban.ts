import { PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { auditReason, reasonLine } from '../checks';
import { applySanction } from '../sanction.service';
import { isUnknownBan } from '../unban.task';

export const unban: Command = {
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription("Lève le bannissement d'un utilisateur, qui pourra revenir")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription("Colle l'ID de l'utilisateur à débannir")
        .setRequired(true),
    )
    .addStringOption((option) =>
      option.setName('reason').setDescription("Raison, gardée dans l'historique").setMaxLength(400),
    ),
  botPermissions: [PermissionFlagsBits.BanMembers],

  async execute(interaction) {
    const target = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason');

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
          if (isUnknownBan(error))
            throw new UserError(
              "Cet utilisateur n'est pas banni. Vérifie son ID dans Paramètres du serveur > Bannissements.",
            );
          throw error;
        }
      },
    );
    await interaction.editReply(
      `🔓 **${escapeMarkdown(target.username)}** a été débanni.${reasonLine(reason)}`,
    );
  },
};
