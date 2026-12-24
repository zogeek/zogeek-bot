import { randomInt } from 'node:crypto';

import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { commitCrime } from '../game.service';
import { walletAfter } from '../wallet';

export const crime: Command = {
  data: new SlashCommandBuilder()
    .setName('crime')
    .setDescription(
      'Tente un coup, toutes les 2 heures : une chance sur deux de gagner, sinon une amende',
    ),

  async execute(interaction) {
    const success = randomInt(2) === 0;
    const amount = success ? randomInt(200, 601) : -randomInt(100, 301);
    const change = await commitCrime(interaction.user.id, interaction.guildId, amount);
    if (change === 0) {
      await interaction.reply(
        "🚓 Tu t'es fait attraper ! Ton portefeuille est vide : pas d'amende cette fois.",
      );
      return;
    }
    const result = success
      ? `🕵️ Le coup a réussi ! Tu empoches **${formatCoins(change)}**.`
      : `🚓 Tu t'es fait attraper ! Tu paies une amende de **${formatCoins(-change)}**.`;
    await interaction.reply(
      `${result}\n${await walletAfter(interaction.user.id, interaction.guildId)}`,
    );
  },
};
