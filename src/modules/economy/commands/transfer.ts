import { SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { MAX_AMOUNT, transferCoins } from '../economy.service';

export const transfer: Command = {
  data: new SlashCommandBuilder()
    .setName('transfer')
    .setDescription('Transfère des coins à un autre utilisateur')
    .addUserOption((option) =>
      option
        .setName('utilisateur')
        .setDescription("L'utilisateur à qui envoyer des coins")
        .setRequired(true),
    )
    .addIntegerOption((option) =>
      option
        .setName('montant')
        .setDescription('Montant à transférer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(MAX_AMOUNT),
    ),

  async execute(interaction) {
    const recipient = interaction.options.getUser('utilisateur', true);
    const amount = interaction.options.getInteger('montant', true);
    if (recipient.bot) throw new UserError('Tu ne peux pas envoyer des coins à un bot !');

    await transferCoins(interaction.user.id, recipient.id, interaction.guildId, amount);
    await interaction.reply(`✅ Tu as envoyé **${formatCoins(amount)}** à ${recipient} !`);
  },
};
