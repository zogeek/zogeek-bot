import { PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown } from 'discord.js';

import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { requireMember } from '../../../lib/members';
import { assertCanSanction, auditReason, reasonLine, reasonOption } from '../checks';
import { sanctionWithNotice } from '../notice';
import { applySanction } from '../sanction.service';

export const kick: Command = {
  data: new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Expulse un membre, qui pourra revenir avec une invitation')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à expulser').setRequired(true),
    )
    .addStringOption(reasonOption),
  botPermissions: [PermissionFlagsBits.KickMembers],

  async execute(interaction) {
    const member = requireMember(interaction.options.getMember('user'));
    const reason = interaction.options.getString('reason');
    assertCanSanction(interaction, member.id, member, 'kickable');

    await interaction.deferReply();
    const type = SanctionType.KICK;
    const { note } = await sanctionWithNotice(member, { type, reason }, () =>
      applySanction(
        {
          guildId: interaction.guildId,
          userId: member.id,
          moderatorId: interaction.user.id,
          type,
          reason,
        },
        () => member.kick(auditReason(interaction, reason)),
      ),
    );
    await interaction.editReply(
      `👢 **${escapeMarkdown(member.user.username)}** a été expulsé.${reasonLine(reason)}${note}`,
    );
  },
};
