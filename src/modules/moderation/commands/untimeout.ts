import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { requireMember } from '../../../lib/members';
import { assertCanSanction, auditReason, reasonLine } from '../checks';
import { noticeLifted } from '../notice';

export const untimeout: Command = {
  data: new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription("Met fin à l'exclusion temporaire d'un membre")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre exclu').setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('reason')
        .setDescription("Raison, notée dans le journal d'audit de Discord")
        .setMaxLength(400),
    ),
  botPermissions: [PermissionFlagsBits.ModerateMembers],

  async execute(interaction) {
    const member = requireMember(interaction.options.getMember('user'));
    const reason = interaction.options.getString('reason');
    assertCanSanction(interaction, member.id, member, 'moderatable');
    if (!member.isCommunicationDisabled())
      throw new UserError("Ce membre n'est pas exclu : il peut déjà écrire et parler.");

    await interaction.deferReply();
    await member.timeout(null, auditReason(interaction, reason));
    await interaction.editReply(`🔊 ${member} peut de nouveau parler.${reasonLine(reason)}`);
    await noticeLifted(member, '🔊 Ton exclusion est levée : tu peux de nouveau écrire et parler.');
  },
};
