import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import * as economy from '../economy.service';
import { bankLine, walletLine } from '../wallet';

export const deposit: Command = {
  data: new SlashCommandBuilder()
    .setName('deposit')
    .setDescription("Met des coins à l'abri du vol dans ta banque")
    .addIntegerOption((option) =>
      option
        .setName('amount')
        .setDescription('Nombre de coins à déposer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(economy.MAX_AMOUNT),
    ),

  async execute(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const user = await economy.deposit(interaction.user.id, interaction.guildId, amount);
    await interaction.reply(
      `🏦 Tu as déposé **${formatCoins(amount)}** dans ta banque !\n` +
        `${walletLine(user)}\n${bankLine(user)}`,
    );
  },
};
