import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import * as economy from '../economy.service';

export const deposit: Command = {
  data: new SlashCommandBuilder()
    .setName('deposit')
    .setDescription('Dépose des coins dans ta banque')
    .addIntegerOption((option) =>
      option
        .setName('montant')
        .setDescription('Montant à déposer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(economy.MAX_AMOUNT),
    ),

  async execute(interaction) {
    const amount = interaction.options.getInteger('montant', true);
    const user = await economy.deposit(interaction.user.id, interaction.guildId, amount);
    await interaction.reply(
      `🏦 Tu as déposé **${formatCoins(amount)}** dans ta banque !\n` +
        `Portefeuille : ${formatCoins(user.coins)} | ` +
        `Banque : ${formatCoins(user.bank)} / ${formatCoins(user.bankLimit)}`,
    );
  },
};
