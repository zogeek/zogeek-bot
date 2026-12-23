import { randomInt } from 'node:crypto';

import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { MAX_BET, settleBet } from '../game.service';

const SYMBOLS = ['🍒', '🍋', '🍇', '🔔', '⭐', '💎'] as const;

/** En moyenne, le joueur récupère environ 96 % de ses mises. */
export function slotsPayout(reels: readonly string[], bet: number): number {
  const different = new Set(reels).size;
  if (different === 1) return bet * 12;
  if (different === 2) return Math.floor(bet * 1.5);
  return 0;
}

export const slots: Command = {
  data: new SlashCommandBuilder()
    .setName('slots')
    .setDescription('Machine à sous : deux symboles rapportent 1,5 fois la mise, trois 12 fois')
    .addIntegerOption((option) =>
      option
        .setName('mise')
        .setDescription('Coins à parier')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(MAX_BET),
    ),

  async execute(interaction) {
    const bet = interaction.options.getInteger('mise', true);
    const reels = [0, 0, 0].map(() => SYMBOLS[randomInt(SYMBOLS.length)] ?? SYMBOLS[0]);
    const payout = slotsPayout(reels, bet);
    const { coins } = await settleBet(
      interaction.user.id,
      interaction.guildId,
      bet,
      payout,
      'slots',
    );
    const result = payout > 0 ? `Tu récupères **${formatCoins(payout)}** !` : 'Perdu...';
    await interaction.reply(
      `🎰 ${reels.join(' ')}\n${result} Portefeuille : ${formatCoins(coins)}`,
    );
  },
};
