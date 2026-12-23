import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { itemLabel } from '../item-choices';
import { getInventory } from '../item.service';

const MAX_LINES = 30;

export const inventory: Command = {
  data: new SlashCommandBuilder()
    .setName('inventory')
    .setDescription('Affiche ton inventaire')
    .addUserOption((option) =>
      option.setName('utilisateur').setDescription("Voir l'inventaire d'un autre utilisateur"),
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('utilisateur') ?? interaction.user;
    const rows = await getInventory(target.id, interaction.guildId);
    const lines = rows.slice(0, MAX_LINES).map((row) => `${itemLabel(row.item)} × ${row.quantity}`);
    if (rows.length > MAX_LINES) lines.push(`... et ${rows.length - MAX_LINES} autres objets`);

    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle(`🎒 Inventaire de ${target.username}`)
      .setDescription(lines.join('\n') || 'Aucun objet.');
    await interaction.reply({ embeds: [embed] });
  },
};
