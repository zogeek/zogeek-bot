import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

export const avatar: Command = {
  data: new SlashCommandBuilder()
    .setName('avatar')
    .setDescription("Affiche l'avatar d'un utilisateur en grand")
    .addUserOption((option) => option.setName('utilisateur').setDescription('Toi par défaut')),

  async execute(interaction) {
    const user = interaction.options.getUser('utilisateur') ?? interaction.user;
    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle(`🖼️ Avatar de ${user.username}`)
      .setImage(user.displayAvatarURL({ size: 1024 }));
    await interaction.reply({ embeds: [embed] });
  },
};
