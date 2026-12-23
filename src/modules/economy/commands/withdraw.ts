import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import * as economy from '../economy.service';

export const withdraw: Command = {
  data: new SlashCommandBuilder()
    .setName('withdraw')
    .setDescription('Retire des coins de ta banque')
    .addIntegerOption((option) =>
      option
        .setName('montant')
        .setDescription('Montant à retirer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(economy.MAX_AMOUNT),
    ),

  async execute(interaction) {
    const amount = interaction.options.getInteger('montant', true);
    const user = await economy.withdraw(interaction.user.id, interaction.guildId, amount);
    await interaction.reply(
      `🏦 Tu as retiré **${formatCoins(amount)}** de ta banque !\n` +
        `Portefeuille : ${formatCoins(user.coins)} | ` +
        `Banque : ${formatCoins(user.bank)} / ${formatCoins(user.bankLimit)}`,
    );
  },
};
