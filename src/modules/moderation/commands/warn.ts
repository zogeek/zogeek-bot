import { EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { requireMember } from '../../../lib/members';
import { sendLog } from '../../logs/log.service';
import { assertCanSanction, reasonLine, reasonOption } from '../checks';
import { sanctionWithNotice } from '../notice';
import { applySanction } from '../sanction.service';

export const warn: Command = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription("Avertit un membre et garde l'avertissement dans son historique")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à avertir').setRequired(true),
    )
    .addStringOption((option) => reasonOption(option).setRequired(true)),

  async execute(interaction) {
    const member = requireMember(interaction.options.getMember('user'));
    const reason = interaction.options.getString('reason', true);
    if (member.user.bot)
      throw new UserError('Un bot ne lira pas ton avertissement. Choisis un membre.');
    assertCanSanction(interaction, member.id, member);

    await interaction.deferReply();
    const type = SanctionType.WARN;
    await sanctionWithNotice(member, { type, reason }, () =>
      applySanction({
        guildId: interaction.guildId,
        userId: member.id,
        moderatorId: interaction.user.id,
        type,
        reason,
      }),
    );
    await interaction.editReply(`⚠️ ${member}, tu as reçu un avertissement.${reasonLine(reason)}`);
    // Les autres sanctions apparaissent déjà dans le journal d'audit de Discord.
    await sendLog(
      interaction.guild,
      new EmbedBuilder()
        .setColor(Colors.warning)
        .setTitle('⚠️ Avertissement')
        .setDescription(
          `**Cible :** ${member}\n**Par :** ${interaction.user}\n**Raison :** ${reason}`,
        ),
    );
  },
};
