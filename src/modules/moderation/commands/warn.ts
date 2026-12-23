import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { assertCanSanction, reasonLine, reasonOption } from '../checks';
import { applySanction } from '../sanction.service';

export const warn: Command = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Avertit un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('utilisateur').setDescription('Le membre à avertir').setRequired(true),
    )
    .addStringOption((option) => reasonOption(option).setRequired(true)),

  async execute(interaction) {
    const member = interaction.options.getMember('utilisateur');
    const reason = interaction.options.getString('raison', true);
    if (!member) throw new UserError("Cet utilisateur n'est pas sur ce serveur.");
    if (member.user.bot) throw new UserError('Tu ne peux pas avertir un bot !');
    assertCanSanction(interaction, member.id, member);

    await applySanction({
      guildId: interaction.guildId,
      userId: member.id,
      moderatorId: interaction.user.id,
      type: SanctionType.WARN,
      reason,
    });
    await interaction.reply(`⚠️ ${member}, tu as reçu un avertissement.${reasonLine(reason)}`);
  },
};
