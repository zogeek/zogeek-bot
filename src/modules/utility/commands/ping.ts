import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

export const ping: Command = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Vérifie que le bot répond, et en combien de temps'),

  async execute(interaction) {
    const response = await interaction.reply({
      content: '🏓 Calcul de la latence...',
      withResponse: true,
    });
    const sentAt = response.resource?.message?.createdTimestamp ?? Date.now();
    const latency = sentAt - interaction.createdTimestamp;
    // Vaut -1 tant que Discord n'a pas répondu au premier battement de cœur.
    const apiLatency = interaction.client.ws.ping;

    const worst = Math.max(latency, apiLatency);
    const color = worst < 100 ? Colors.success : worst < 200 ? Colors.warning : Colors.danger;

    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle('🏓 Pong !')
      .addFields(
        { name: '📡 Réponse du bot', value: `\`${latency} ms\``, inline: true },
        {
          name: '💓 Lien avec Discord',
          value: apiLatency < 0 ? 'Mesure en cours' : `\`${Math.round(apiLatency)} ms\``,
          inline: true,
        },
      );
    await interaction.editReply({ content: null, embeds: [embed] });
  },
};
