import { EmbedBuilder, SlashCommandBuilder, userMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatNumber } from '../../../lib/format';
import { getLeaderboard } from '../level.service';

const MEDALS = ['🥇', '🥈', '🥉'];

export const leaderboard: Command = {
  data: new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Affiche les 10 membres les plus actifs du serveur'),

  async execute(interaction) {
    const members = await getLeaderboard(interaction.guildId);
    if (members.length === 0) throw new UserError("Personne n'a encore gagné d'XP ici.");

    const lines = members.map(
      ({ userId, level, xp }, index) =>
        `${MEDALS[index] ?? `**${index + 1}.**`} ${userMention(userId)} · niveau **${level}** · ${formatNumber(xp)} XP`,
    );
    const embed = new EmbedBuilder()
      .setColor(Colors.gold)
      .setTitle('🏆 Classement du serveur')
      .setDescription(lines.join('\n'));
    await interaction.reply({ embeds: [embed] });
  },
};
