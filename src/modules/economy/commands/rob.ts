import { randomInt } from 'node:crypto';

import { SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { requireMember } from '../../../lib/members';
import * as game from '../game.service';
import { walletAfter } from '../wallet';

const SUCCESS_PERCENT = 40;

export const rob: Command = {
  data: new SlashCommandBuilder()
    .setName('rob')
    .setDescription("Tente de voler le portefeuille d'un membre (sa banque est à l'abri)")
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à voler').setRequired(true),
    ),

  async execute(interaction) {
    const victim = requireMember(interaction.options.getMember('user'));
    if (victim.user.bot)
      throw new UserError("Les bots n'ont pas de portefeuille. Choisis un membre.");

    const success = randomInt(100) < SUCCESS_PERCENT;
    const share = randomInt(10, 31) / 100;
    const amount = await game.rob(
      interaction.user.id,
      victim.id,
      interaction.guildId,
      success,
      share,
    );
    const result = success
      ? `🦹 Tu as volé **${formatCoins(amount)}** à ${victim} !`
      : `🚨 ${victim} t'a surpris ! Tu lui verses **${formatCoins(amount)}** de dédommagement.`;
    await interaction.reply(
      `${result}\n${await walletAfter(interaction.user.id, interaction.guildId)}`,
    );
  },
};
