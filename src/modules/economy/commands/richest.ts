import { EmbedBuilder, SlashCommandBuilder, userMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatCoins } from '../../../lib/format';
import { getRichest } from '../economy.service';

const MEDALS = ['🥇', '🥈', '🥉'];

export const richest: Command = {
  data: new SlashCommandBuilder()
    .setName('richest')
    .setDescription('Affiche les 10 membres les plus riches'),

  async execute(interaction) {
    const members = await getRichest(interaction.guildId);
    if (members.length === 0) throw new UserError("Personne n'a encore de coins ici.");
    const lines = members.map(
      ({ userId, total }, index) =>
        `${MEDALS[index] ?? `**${index + 1}.**`} ${userMention(userId)} · ${formatCoins(Number(total))}`,
    );
    const embed = new EmbedBuilder()
      .setColor(Colors.gold)
      .setTitle('💎 Les plus riches')
      .setDescription(lines.join('\n'));
    await interaction.reply({ embeds: [embed] });
  },
};
