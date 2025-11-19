
import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { EconomyService } from '../../database';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('transfer')
    .setDescription('Transfère des coins à un autre utilisateur')
    .addUserOption(option =>
      option.setName('utilisateur')
        .setDescription('L\'utilisateur à qui envoyer des coins')
        .setRequired(true)
    )
    .addIntegerOption(option =>
      option.setName('montant')
        .setDescription('Montant à transférer')
        .setRequired(true)
        .setMinValue(1)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const recipient = interaction.options.getUser('utilisateur', true);
    const amount = interaction.options.getInteger('montant', true);

    if (recipient.id === interaction.user.id) {
      await interaction.reply({
        content: '❌ Tu ne peux pas t\'envoyer des coins à toi-même !',
        ephemeral: true
      });
      return;
    }

    if (recipient.bot) {
      await interaction.reply({
        content: '❌ Tu ne peux pas envoyer des coins à un bot !',
        ephemeral: true
      });
      return;
    }

    try {
      await EconomyService.transferCoins(
        interaction.user.id,
        recipient.id,
        interaction.guildId!,
        amount
      );

      await interaction.reply(
        `✅ Tu as envoyé **${amount} coins** à ${recipient} !`
      );
    } catch (error: any) {
      await interaction.reply({
        content: `❌ ${error.message}`,
        ephemeral: true
      });
    }
  },
};