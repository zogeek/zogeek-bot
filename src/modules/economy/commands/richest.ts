import { EmbedBuilder, SlashCommandBuilder, userMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatCoins, formatNumber, plural, rankLabel } from '../../../lib/format';
import { pageButton, pagedMessage, paginate } from '../../../lib/pagination';
import { countRichest, getRichest, getWealthRank } from '../economy.service';

const PAGE_SIZE = 10;

async function richestPage(guildId: string, viewerId: string, page: number) {
  const total = await countRichest(guildId);
  if (total === 0) {
    throw new UserError(
      "Personne n'a encore de coins ici. Sois le premier : lance `/daily` ou `/work`.",
      '💤',
    );
  }
  const pages = paginate(total, PAGE_SIZE, page);
  const members = await getRichest(guildId, PAGE_SIZE, pages.skip);
  const lines = members.map(
    (row, index) =>
      `${rankLabel(pages.skip + index)} ${userMention(row.userId)} · ${formatCoins(Number(row.total))}`,
  );
  if (!members.some(({ userId }) => userId === viewerId)) {
    const own = await getWealthRank(viewerId, guildId);
    if (own)
      lines.push('', `📍 Ta place : **${formatNumber(own.rank)}** · ${formatCoins(own.total)}`);
  }
  const embed = new EmbedBuilder()
    .setColor(Colors.gold)
    .setTitle('💎 Les plus riches')
    .setDescription(lines.join('\n'));
  return pagedMessage(
    embed,
    pages,
    { module: 'economy', id: 'richest', viewerId },
    plural(total, 'membre classé', 'membres classés'),
  );
}

export const richestPages = pageButton('richest', ({ guildId, user }, page) =>
  richestPage(guildId, user.id, page),
);

export const richest: Command = {
  data: new SlashCommandBuilder()
    .setName('richest')
    .setDescription('Classe les membres les plus riches, banque comprise'),

  async execute(interaction) {
    await interaction.reply(await richestPage(interaction.guildId, interaction.user.id, 0));
  },
};
