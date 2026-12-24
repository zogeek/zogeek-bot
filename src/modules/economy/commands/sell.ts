import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins, formatNumber } from '../../../lib/format';
import { itemLabel, respondWithItems } from '../item-choices';
import { getInventory } from '../item.service';
import { sellItem } from '../shop.service';
import { walletAfter } from '../wallet';

export const sell: Command = {
  data: new SlashCommandBuilder()
    .setName('sell')
    .setDescription('Revend un objet de ton inventaire contre des coins')
    .addStringOption((option) =>
      option
        .setName('item')
        .setDescription("L'objet à revendre, à choisir dans la liste")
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
    const { item, total } = await sellItem(
      interaction.user.id,
      interaction.guildId,
      interaction.options.getString('item', true),
      quantity,
    );
    await interaction.reply(
      `💸 Tu as vendu ${quantity} × ${itemLabel(item)} pour **${formatCoins(total)}** !\n${await walletAfter(interaction.user.id, interaction.guildId)}`,
    );
  },

  async autocomplete(interaction) {
    const inventory = await getInventory(interaction.user.id, interaction.guildId);
    await respondWithItems(
      interaction,
      inventory
        .filter(({ item }) => item.sellPrice > 0)
        .map(({ item, quantity }) => ({
          item,
          detail: `tu en as ${formatNumber(quantity)}, ${formatCoins(item.sellPrice)} l'unité`,
        })),
    );
  },
};
