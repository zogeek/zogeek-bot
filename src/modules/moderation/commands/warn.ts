import { EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { sendLog } from '../../logs/log.service';
import { assertCanSanction, reasonLine, reasonOption } from '../checks';
import { sanctionWithNotice } from '../notice';
import { applySanction } from '../sanction.service';

export const warn: Command = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Avertit un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à avertir').setRequired(true),
    )
    .addStringOption((option) => reasonOption(option).setRequired(true)),

  async execute(interaction) {
    const member = interaction.options.getMember('user');
    const reason = interaction.options.getString('reason', true);
    if (!member) throw new UserError("Cet utilisateur n'est pas sur ce serveur.");
    if (member.user.bot) throw new UserError('Tu ne peux pas avertir un bot !');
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
