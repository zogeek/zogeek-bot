import { EmbedBuilder, SlashCommandBuilder, roleMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import type { Item } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { formatCoins } from '../../../lib/format';
import { pageButton, pagedMessage, paginate } from '../../../lib/pagination';
import { itemLabel } from '../item-choices';
import { getShop } from '../shop.service';

const PAGE_SIZE = 8;

/** Présentation d'un objet dans la boutique, et après son réglage par l'équipe. */
export function describeItem(item: Item): string {
  const lines = [`${itemLabel(item)} · ${formatCoins(item.price)}`];
  if (item.description) lines.push(`> ${item.description}`);
  if (item.roleId) lines.push(`> 🎭 Donne le rôle ${roleMention(item.roleId)}`);
  if (item.sellPrice > 0) lines.push(`> 💸 Se revend ${formatCoins(item.sellPrice)}`);
  return lines.join('\n');
}

async function shopPage(guildId: string, viewerId: string, page: number) {
  const items = await getShop(guildId);
  if (items.length === 0) {
    throw new UserError(
      "La boutique est vide pour le moment. L'équipe peut y ajouter des objets avec `/item set`.",
      '🛒',
    );
  }
  const pages = paginate(items.length, PAGE_SIZE, page);
  const embed = new EmbedBuilder()
    .setColor(Colors.gold)
    .setTitle('🛒 Boutique')
    .setDescription(
      items
        .slice(pages.skip, pages.skip + PAGE_SIZE)
        .map(describeItem)
        .join('\n\n'),
    );
  return pagedMessage(
    embed,
    pages,
    { module: 'economy', id: 'shop', viewerId },
    'Achète avec /buy, revends avec /sell',
  );
}

export const shopPages = pageButton('shop', ({ guildId, user }, page) =>
  shopPage(guildId, user.id, page),
);

export const shop: Command = {
  data: new SlashCommandBuilder()
    .setName('shop')
    .setDescription('Affiche les objets en vente et leur prix'),

  async execute(interaction) {
    await interaction.reply(await shopPage(interaction.guildId, interaction.user.id, 0));
  },
};
