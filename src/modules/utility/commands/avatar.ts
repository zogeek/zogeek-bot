import { EmbedBuilder, SlashCommandBuilder, escapeMarkdown } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

export const avatar: Command = {
  data: new SlashCommandBuilder()
    .setName('avatar')
    .setDescription("Affiche ton avatar en grand, ou celui d'un autre membre")
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à regarder (toi par défaut)'),
    ),

  async execute(interaction) {
    const user = interaction.options.getUser('user') ?? interaction.user;
    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle(`🖼️ Avatar de ${escapeMarkdown(user.username)}`)
      .setImage(user.displayAvatarURL({ size: 1024 }));
    await interaction.reply({ embeds: [embed] });
  },
};
