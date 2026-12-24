import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { itemLabel, respondWithItems } from '../item-choices';
import { buyItem, getShop } from '../shop.service';
import { walletAfter } from '../wallet';

export const buy: Command = {
  data: new SlashCommandBuilder()
    .setName('buy')
    .setDescription('Achète un objet de la boutique avec tes coins')
    .addStringOption((option) =>
      option
        .setName('item')
        .setDescription("L'objet à acheter, à choisir dans la liste")
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addIntegerOption((option) =>
      option
        .setName('quantity')
        .setDescription("Nombre d'objets (1 par défaut)")
        .setMinValue(1)
        .setMaxValue(1000),
    ),

  async execute(interaction) {
    const quantity = interaction.options.getInteger('quantity') ?? 1;
    const { item, total } = await buyItem(
      interaction.user.id,
      interaction.guildId,
      interaction.options.getString('item', true),
      quantity,
    );
    const next = item.roleId ? 'Utilise-le avec `/use`.' : 'Retrouve-le dans `/inventory`.';
    await interaction.reply(
      `🛒 Tu as acheté ${quantity} × ${itemLabel(item)} pour **${formatCoins(total)}** !\n${await walletAfter(interaction.user.id, interaction.guildId)}\n${next}`,
    );
  },

  async autocomplete(interaction) {
    const items = await getShop(interaction.guildId);
    await respondWithItems(
      interaction,
      items.map((item) => ({ item, detail: formatCoins(item.price) })),
    );
  },
};
