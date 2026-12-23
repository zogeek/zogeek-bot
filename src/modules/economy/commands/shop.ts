import { EmbedBuilder, SlashCommandBuilder, roleMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatCoins } from '../../../lib/format';
import { itemLabel } from '../item-choices';
import { getShop } from '../shop.service';

export const shop: Command = {
  data: new SlashCommandBuilder().setName('shop').setDescription('Affiche la boutique du serveur'),

  async execute(interaction) {
    const items = await getShop(interaction.guildId);
    if (items.length === 0) throw new UserError('La boutique est vide pour le moment.');

    const lines = items.map((item) => {
      const role = item.roleId ? ` · donne ${roleMention(item.roleId)}` : '';
      const description = item.description ? `\n> ${item.description}` : '';
      return `${itemLabel(item)} · ${formatCoins(item.price)}${role}${description}`;
    });
    const embed = new EmbedBuilder()
      .setColor(Colors.gold)
      .setTitle('🛒 Boutique')
      .setDescription(lines.join('\n'))
      .setFooter({ text: 'Achète avec /buy, revends avec /sell' });
    await interaction.reply({ embeds: [embed] });
  },
};
