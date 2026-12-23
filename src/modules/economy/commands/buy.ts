import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { itemLabel, respondWithItems } from '../item-choices';
import { buyItem, getShop } from '../shop.service';

export const buy: Command = {
  data: new SlashCommandBuilder()
    .setName('buy')
    .setDescription('Achète un objet de la boutique')
    .addStringOption((option) =>
      option
        .setName('objet')
        .setDescription("L'objet concerné")
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addIntegerOption((option) =>
      option.setName('quantite').setDescription('1 par défaut').setMinValue(1).setMaxValue(1000),
    ),

  async execute(interaction) {
    const quantity = interaction.options.getInteger('quantite') ?? 1;
    const { item, total } = await buyItem(
      interaction.user.id,
      interaction.guildId,
      interaction.options.getString('objet', true),
      quantity,
    );
    await interaction.reply(
      `🛒 Tu as acheté ${quantity} × ${itemLabel(item)} pour **${formatCoins(total)}** !`,
    );
  },

  async autocomplete(interaction) {
    await respondWithItems(interaction, await getShop(interaction.guildId));
  },
};
