import { EmbedBuilder, SlashCommandBuilder, escapeMarkdown, type User } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatCoins, formatNumber, plural } from '../../../lib/format';
import { pageButton, pagedMessage, paginate } from '../../../lib/pagination';
import { itemLabel } from '../item-choices';
import { getInventory } from '../item.service';

const PAGE_SIZE = 15;

async function inventoryPage(guildId: string, viewerId: string, target: User, page: number) {
  const rows = await getInventory(target.id, guildId);
  const pages = paginate(rows.length, PAGE_SIZE, page);
  const own = target.id === viewerId;
  const lines = rows.slice(pages.skip, pages.skip + PAGE_SIZE).map(({ item, quantity }) => {
    const uses = own
      ? [item.roleId && '`/use`', item.sellPrice > 0 && `se revend ${formatCoins(item.sellPrice)}`]
      : [];
    return [`${itemLabel(item)} × ${formatNumber(quantity)}`, ...uses.filter(Boolean)].join(' · ');
  });
  const empty = own
    ? 'Ton inventaire est vide. Regarde les objets en vente avec `/shop`.'
    : 'Cet inventaire est vide.';
  const embed = new EmbedBuilder()
    .setColor(Colors.gold)
    .setTitle(`🎒 Inventaire de ${escapeMarkdown(target.username)}`)
    .setDescription(lines.join('\n') || empty);
  return pagedMessage(
    embed,
    pages,
    { module: 'economy', id: 'inventory', viewerId, args: [target.id] },
    rows.length > 0 ? plural(rows.length, 'objet différent', 'objets différents') : undefined,
  );
}

export const inventoryPages = pageButton(
  'inventory',
  async ({ client, guildId, user }, page, [targetId = '']) =>
    inventoryPage(guildId, user.id, await client.users.fetch(targetId), page),
);

export const inventory: Command = {
  data: new SlashCommandBuilder()
    .setName('inventory')
    .setDescription("Affiche tes objets, ou ceux d'un autre membre")
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à regarder (toi par défaut)'),
    ),

  async execute(interaction) {
    const { guildId, options, user } = interaction;
    await interaction.reply(
      await inventoryPage(guildId, user.id, options.getUser('user') ?? user, 0),
    );
  },
};
