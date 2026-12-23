import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

export const ping: Command = {
  data: new SlashCommandBuilder().setName('ping').setDescription('Affiche la latence du bot'),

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
        { name: '📡 Latence du bot', value: `\`${latency}ms\``, inline: true },
        {
          name: '💓 Latence API Discord',
          value: apiLatency < 0 ? '`mesure en cours`' : `\`${Math.round(apiLatency)}ms\``,
          inline: true,
        },
      );
    await interaction.editReply({ content: null, embeds: [embed] });
  },
};
