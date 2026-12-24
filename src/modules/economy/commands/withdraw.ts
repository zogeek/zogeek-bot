import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import * as economy from '../economy.service';
import { bankLine, walletLine } from '../wallet';

export const withdraw: Command = {
  data: new SlashCommandBuilder()
    .setName('withdraw')
    .setDescription('Remet des coins de ta banque dans ton portefeuille')
    .addIntegerOption((option) =>
      option
        .setName('amount')
        .setDescription('Nombre de coins à retirer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(economy.MAX_AMOUNT),
    ),

  async execute(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const user = await economy.withdraw(interaction.user.id, interaction.guildId, amount);
    await interaction.reply(
      `🏦 Tu as retiré **${formatCoins(amount)}** de ta banque !\n` +
        `${walletLine(user)}\n${bankLine(user)}`,
    );
  },
};
