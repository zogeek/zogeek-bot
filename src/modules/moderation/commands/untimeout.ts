import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { assertCanSanction, auditReason, reasonLine, reasonOption } from '../checks';

export const untimeout: Command = {
  data: new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription("Met fin à l'exclusion temporaire d'un membre")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre exclu').setRequired(true),
    )
    .addStringOption(reasonOption),
  botPermissions: [PermissionFlagsBits.ModerateMembers],

  async execute(interaction) {
    const member = interaction.options.getMember('user');
    const reason = interaction.options.getString('reason');
    if (!member) throw new UserError("Cet utilisateur n'est pas sur ce serveur.");
    assertCanSanction(interaction, member.id, member, 'moderatable');
    if (!member.isCommunicationDisabled()) throw new UserError("Ce membre n'est pas exclu.");

    await interaction.deferReply();
    await member.timeout(null, auditReason(interaction, reason));
    await interaction.editReply(`🔊 ${member} peut de nouveau parler.${reasonLine(reason)}`);
  },
};
