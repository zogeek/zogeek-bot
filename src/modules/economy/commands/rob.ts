import { randomInt } from 'node:crypto';

import { SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import * as game from '../game.service';

const SUCCESS_PERCENT = 40;

export const rob: Command = {
  data: new SlashCommandBuilder()
    .setName('rob')
    .setDescription("Tente de voler le portefeuille d'un membre (sa banque est à l'abri)")
    .addUserOption((option) =>
      option.setName('utilisateur').setDescription('Ta victime').setRequired(true),
    ),

  async execute(interaction) {
    const victim = interaction.options.getMember('utilisateur');
    if (!victim) throw new UserError("Cet utilisateur n'est pas sur ce serveur.");
    if (victim.user.bot) throw new UserError('Tu ne peux pas voler un bot !');

    const success = randomInt(100) < SUCCESS_PERCENT;
    const share = randomInt(10, 31) / 100;
    const amount = await game.rob(
      interaction.user.id,
      victim.id,
      interaction.guildId,
      success,
      share,
    );
    await interaction.reply(
      success
        ? `🦹 Tu as volé **${formatCoins(amount)}** à ${victim} !`
        : `🚨 ${victim} t'a surpris ! Tu lui verses **${formatCoins(amount)}** de dédommagement.`,
    );
  },
};
