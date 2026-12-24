import { randomInt } from 'node:crypto';

import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { commitCrime } from '../game.service';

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
    await interaction.reply(
      success
        ? `🕵️ Le coup a réussi ! Tu empoches **${formatCoins(change)}**.`
        : change === 0
          ? "🚓 Tu t'es fait attraper ! Ton portefeuille est vide : pas d'amende cette fois."
          : `🚓 Tu t'es fait attraper ! Tu paies une amende de **${formatCoins(-change)}**.`,
    );
  },
};
