import { EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { sendLog } from '../../logs/log.service';
import { assertCanSanction, reasonLine } from '../checks';
import { revokeLastWarning } from '../warn.service';
import { showWarnings } from '../warn-summary';

export const unwarn: Command = {
  data: new SlashCommandBuilder()
    .setName('unwarn')
    .setDescription("Annule le dernier avertissement d'un membre")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription("Le membre concerné, ou l'ID d'un utilisateur déjà parti")
        .setRequired(true),
    ),

  async execute(interaction) {
    const { guild, guildId, options, user } = interaction;
    const target = options.getUser('user', true);
    assertCanSanction(interaction, target.id, options.getMember('user'));

    await interaction.deferReply();
    const { reason } = await revokeLastWarning(guildId, target.id, user.id);
    await interaction.editReply(
      `↩️ Le dernier avertissement de ${target} est annulé et ne compte plus.${reasonLine(reason)}`,
    );
    await sendLog(
      guild,
      new EmbedBuilder()
        .setColor(Colors.success)
        .setTitle('↩️ Avertissement annulé')
        .setDescription(
          `**Cible :** ${target}\n**Par :** ${user}\n**Raison d'origine :** ${reason ?? 'aucune'}`,
        ),
    );
    await showWarnings(interaction, target.id);
  },
};
