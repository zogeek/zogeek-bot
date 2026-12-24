import { randomInt } from 'node:crypto';

import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { MAX_BET, settleBet } from '../game.service';
import { walletLine } from '../wallet';

export const coinflip: Command = {
  data: new SlashCommandBuilder()
    .setName('coinflip')
    .setDescription('Parie sur pile ou face et double ta mise')
    .addStringOption((option) =>
      option
        .setName('choice')
        .setDescription('Pile ou face ?')
        .setRequired(true)
        .addChoices({ name: 'Pile', value: 'pile' }, { name: 'Face', value: 'face' }),
    )
    .addIntegerOption((option) =>
      option
        .setName('bet')
        .setDescription('Nombre de coins à parier')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(MAX_BET),
    ),

  async execute(interaction) {
    const choice = interaction.options.getString('choice', true);
    const bet = interaction.options.getInteger('bet', true);
    const result = randomInt(2) === 0 ? 'pile' : 'face';
    const won = result === choice;
    const user = await settleBet(
      interaction.user.id,
      interaction.guildId,
      bet,
      won ? bet * 2 : 0,
      'coinflip',
    );
    await interaction.reply(
      `🪙 La pièce tombe sur **${result}** : tu ${won ? 'gagnes' : 'perds'} **${formatCoins(bet)}**${won ? ' !' : '.'}\n` +
        walletLine(user),
    );
  },
};
