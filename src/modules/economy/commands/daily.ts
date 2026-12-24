import { SlashCommandBuilder } from 'discord.js';

import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { CooldownType, TransactionType } from '../../../generated/prisma/client';
import { formatCoins } from '../../../lib/format';
import { claimReward } from '../economy.service';
import { walletLine } from '../wallet';

export const daily: Command = {
  data: new SlashCommandBuilder()
    .setName('daily')
    .setDescription('Récupère tes coins du jour, une fois toutes les 24 heures'),

  async execute(interaction) {
    const { config } = await getGuildSettings(interaction.guildId);
    const user = await claimReward({
      userId: interaction.user.id,
      guildId: interaction.guildId,
      amount: config.dailyAmount,
      type: TransactionType.EARN_DAILY,
      cooldown: CooldownType.DAILY,
      cooldownMs: 24 * 60 * 60 * 1000,
      waitMessage: (remaining) =>
        `Tu as déjà récupéré ta récompense du jour. Reviens dans **${remaining}**.`,
    });
    await interaction.reply(
      `🎁 Tu as reçu **${formatCoins(config.dailyAmount)}** pour ta récompense du jour !\n${walletLine(user)}`,
    );
  },
};
