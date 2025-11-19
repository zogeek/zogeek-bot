import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { EconomyService, CooldownService, TransactionType, CooldownType } from '../../database';

const DAILY_AMOUNT = 500;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('daily')
    .setDescription('Récupère ta récompense quotidienne'),

  async execute(interaction: ChatInputCommandInteraction) {
    const cooldown = await CooldownService.checkCooldown(
      interaction.user.id,
      interaction.guildId!,
      CooldownType.DAILY
    );

    if (cooldown) {
      const timeRemaining = CooldownService.formatTimeRemaining(cooldown);
      
      await interaction.reply({
        content: `⏰ Tu as déjà récupéré ton daily ! Reviens dans **${timeRemaining}**`,
        ephemeral: true
      });
      return;
    }

    await EconomyService.addCoins(
      interaction.user.id,
      interaction.guildId!,
      DAILY_AMOUNT,
      TransactionType.EARN_DAILY,
      'Daily reward'
    );

    await CooldownService.setCooldown(
      interaction.user.id,
      interaction.guildId!,
      CooldownType.DAILY,
      CooldownService.DAILY_COOLDOWN
    );

    await interaction.reply(`🎁 Tu as reçu **${DAILY_AMOUNT} coins** pour ta récompense quotidienne !`);
  },
};