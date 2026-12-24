import { SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { requireMember } from '../../../lib/members';
import { MAX_AMOUNT, transferCoins } from '../economy.service';
import { walletAfter } from '../wallet';

export const transfer: Command = {
  data: new SlashCommandBuilder()
    .setName('transfer')
    .setDescription('Envoie des coins de ton portefeuille à un autre membre')
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre qui reçoit les coins').setRequired(true),
    )
    .addIntegerOption((option) =>
      option
        .setName('amount')
        .setDescription('Nombre de coins à envoyer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(MAX_AMOUNT),
    ),

  async execute(interaction) {
    const recipient = requireMember(interaction.options.getMember('user'));
    const amount = interaction.options.getInteger('amount', true);
    if (recipient.user.bot)
      throw new UserError("Les bots n'ont pas de portefeuille. Choisis un membre.");

    await transferCoins(interaction.user.id, recipient.id, interaction.guildId, amount);
    await interaction.reply(
      `✅ Tu as envoyé **${formatCoins(amount)}** à ${recipient} !\n${await walletAfter(interaction.user.id, interaction.guildId)}`,
    );
  },
};
