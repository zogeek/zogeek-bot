import { EmbedBuilder, SlashCommandBuilder, userMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatNumber, plural, rankLabel } from '../../../lib/format';
import { pageButton, pagedMessage, paginate } from '../../../lib/pagination';
import { countRanked, getLeaderboard } from '../level.service';

const PAGE_SIZE = 10;

async function leaderboardPage(guildId: string, viewerId: string, page: number) {
  const total = await countRanked(guildId);
  if (total === 0) {
    throw new UserError(
      "Personne n'a encore gagné d'XP ici. Écris des messages pour ouvrir le classement.",
      '💤',
    );
  }
  const pages = paginate(total, PAGE_SIZE, page);
  const members = await getLeaderboard(guildId, PAGE_SIZE, pages.skip);
  const lines = members.map(
    ({ userId, level, xp }, index) =>
      `${rankLabel(pages.skip + index)} ${userMention(userId)} · niveau **${level}** · ${formatNumber(xp)} XP`,
  );
  const embed = new EmbedBuilder()
    .setColor(Colors.gold)
    .setTitle('🏆 Classement du serveur')
    .setDescription(lines.join('\n'));
  return pagedMessage(
    embed,
    pages,
    { module: 'levels', id: 'leaderboard', viewerId },
    plural(total, 'membre classé', 'membres classés'),
  );
}

export const leaderboardPages = pageButton('leaderboard', ({ guildId, user }, page) =>
  leaderboardPage(guildId, user.id, page),
);

export const leaderboard: Command = {
  data: new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Classe les membres les plus actifs, selon leur XP'),

  async execute(interaction) {
    await interaction.reply(await leaderboardPage(interaction.guildId, interaction.user.id, 0));
  },
};
