import { randomInt } from 'node:crypto';

import { SlashCommandBuilder } from 'discord.js';

import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { CooldownType, TransactionType } from '../../../generated/prisma/client';
import { formatCoins } from '../../../lib/format';
import { claimReward } from '../economy.service';

const MESSAGES = [
  'Tu as travaillé en tant que développeur et gagné',
  'Tu as fait des livraisons et reçu',
  'Tu as vendu des memes et obtenu',
  'Tu as streamé sur Twitch et gagné',
  'Tu as créé du contenu et reçu',
  'Tu as fait du freelancing et obtenu',
] as const;

export const work: Command = {
  data: new SlashCommandBuilder().setName('work').setDescription('Travaille pour gagner des coins'),

  async execute(interaction) {
    const { config } = await getGuildSettings(interaction.guildId);
    const amount = randomInt(config.workMinAmount, config.workMaxAmount + 1);
    await claimReward({
      userId: interaction.user.id,
      guildId: interaction.guildId,
      amount,
      type: TransactionType.EARN_WORK,
      cooldown: CooldownType.WORK,
      cooldownMs: 60 * 60 * 1000,
      waitMessage: (remaining) => `Tu es fatigué ! Repose-toi encore **${remaining}**`,
    });
    await interaction.reply(
      `💼 ${MESSAGES[randomInt(MESSAGES.length)]} **${formatCoins(amount)}** !`,
    );
  },
};
