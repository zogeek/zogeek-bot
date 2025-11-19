import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { EconomyService } from '../../database';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('deposit')
    .setDescription('Dépose des coins dans ta banque')
    .addIntegerOption(option =>
      option.setName('montant')
        .setDescription('Montant à déposer (ou "all" pour tout)')
        .setRequired(true)
        .setMinValue(1)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const amount = interaction.options.getInteger('montant', true);

    try {
      const user = await EconomyService.deposit(
        interaction.user.id,
        interaction.guildId!,
        amount
      );

      await interaction.reply(
        `🏦 Tu as déposé **${amount} coins** dans ta banque !\n` +
        `Nouveau solde : ${user.coins} coins | Banque : ${user.bank}/${user.bankLimit} coins`
      );
    } catch (error: any) {
      await interaction.reply({
        content: `❌ ${error.message}`,
        ephemeral: true
      });
    }
  },
};