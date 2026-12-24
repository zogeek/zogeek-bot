import { EmbedBuilder, SlashCommandBuilder, type Guild } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import type { Item } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { formatCoins } from '../../../lib/format';
import { pageButton, pagedMessage, paginate } from '../../../lib/pagination';
import { roleProblem } from '../../../lib/roles';
import { itemLabel } from '../item-choices';
import { getShop } from '../shop.service';

const PAGE_SIZE = 8;

/** Présentation d'un objet dans la boutique, et après son réglage par l'équipe. */
export function describeItem(item: Item, guild: Guild): string {
  const lines = [`${itemLabel(item)} · ${formatCoins(item.price)}`];
  if (item.description) lines.push(`> ${item.description}`);
  if (item.roleId) {
    const role = guild.roles.cache.get(item.roleId);
    // Le membre paierait un objet que `/use` refuserait ensuite.
    lines.push(
      role && roleProblem(role) === null
        ? `> 🎭 Donne le rôle ${role}`
        : "> ⚠️ Son rôle n'est plus disponible : préviens l'équipe avant d'acheter",
    );
  }
  if (item.sellPrice > 0) lines.push(`> 💸 Se revend ${formatCoins(item.sellPrice)}`);
  return lines.join('\n');
}

async function shopPage(guild: Guild, viewerId: string, page: number) {
  const items = await getShop(guild.id);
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
        .map((item) => describeItem(item, guild))
        .join('\n\n'),
    );
  return pagedMessage(
    embed,
    pages,
    { module: 'economy', id: 'shop', viewerId },
    'Achète avec /buy, revends avec /sell',
  );
}

export const shopPages = pageButton('shop', ({ guild, user }, page) =>
  shopPage(guild, user.id, page),
);

export const shop: Command = {
  data: new SlashCommandBuilder()
    .setName('shop')
    .setDescription('Affiche les objets en vente et leur prix'),

  async execute(interaction) {
    await interaction.reply(await shopPage(interaction.guild, interaction.user.id, 0));
  },
};
