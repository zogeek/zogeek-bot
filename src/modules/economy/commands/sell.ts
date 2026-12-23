import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { formatCoins } from '../../../lib/format';
import { itemLabel, respondWithItems } from '../item-choices';
import { getInventory } from '../item.service';
import { sellItem } from '../shop.service';

export const sell: Command = {
  data: new SlashCommandBuilder()
    .setName('sell')
    .setDescription('Revends un objet de ton inventaire')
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
    const { item, total } = await sellItem(
      interaction.user.id,
      interaction.guildId,
      interaction.options.getString('objet', true),
      quantity,
    );
    await interaction.reply(
      `💸 Tu as vendu ${quantity} × ${itemLabel(item)} pour **${formatCoins(total)}** !`,
    );
  },

  async autocomplete(interaction) {
    const inventory = await getInventory(interaction.user.id, interaction.guildId);
    await respondWithItems(
      interaction,
      inventory.map((row) => row.item).filter((item) => item.sellPrice > 0),
    );
  },
};
