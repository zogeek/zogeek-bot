import { EmbedBuilder, SlashCommandBuilder, roleMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import type { Item } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { formatCoins } from '../../../lib/format';
import { itemLabel } from '../item-choices';
import { getShop } from '../shop.service';

/** Limite de Discord pour la description d'un embed. */
const MAX_DESCRIPTION = 4096;

/** Tous les objets sont listés ; une description est omise quand la place manque. */
function describeItems(items: Item[]): string {
  const lines = items.map((item) => {
    const role = item.roleId ? ` · donne ${roleMention(item.roleId)}` : '';
    return `${itemLabel(item)} · ${formatCoins(item.price)}${role}`;
  });
  let length = lines.join('\n').length;
  return items
    .map((item, index) => {
      const line = lines[index] ?? '';
      const description = item.description ? `\n> ${item.description}` : '';
      if (length + description.length > MAX_DESCRIPTION) return line;
      length += description.length;
      return line + description;
    })
    .join('\n');
}

export const shop: Command = {
  data: new SlashCommandBuilder().setName('shop').setDescription('Affiche la boutique du serveur'),

  async execute(interaction) {
    const items = await getShop(interaction.guildId);
    if (items.length === 0) throw new UserError('La boutique est vide pour le moment.');

    const embed = new EmbedBuilder()
      .setColor(Colors.gold)
      .setTitle('🛒 Boutique')
      .setDescription(describeItems(items))
      .setFooter({ text: 'Achète avec /buy, revends avec /sell' });
    await interaction.reply({ embeds: [embed] });
  },
};
