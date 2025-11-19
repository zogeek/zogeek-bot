import { SlashCommandBuilder, ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { PrismaService, EconomyService } from '../../database';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('balance')
    .setDescription('Affiche ton solde')
    .addUserOption(option =>
      option.setName('utilisateur')
        .setDescription('Voir le solde d\'un autre utilisateur')
        .setRequired(false)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const targetUser = interaction.options.getUser('utilisateur') || interaction.user;
    const user = await PrismaService.getOrCreateUser(targetUser.id, interaction.guildId!);

    const embed = new EmbedBuilder()
      .setColor('#FFD700')
      .setTitle(`💰 Solde de ${targetUser.username}`)
      .setThumbnail(targetUser.displayAvatarURL())
      .addFields(
        { name: '💵 Portefeuille', value: `${user.coins} coins`, inline: true },
        { name: '🏦 Banque', value: `${user.bank}/${user.bankLimit} coins`, inline: true },
        { name: '💎 Total', value: `${EconomyService.getTotalWealth(user)} coins`, inline: true }
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  },
};
