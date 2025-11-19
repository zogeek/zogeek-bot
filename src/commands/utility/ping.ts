
import { SlashCommandBuilder, ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Affiche la latence du bot'),

  async execute(interaction: ChatInputCommandInteraction) {
    // Calculer la latence
    const sent = await interaction.reply({ 
      content: '🏓 Calcul de la latence...', 
      fetchReply: true 
    });

    const latency = sent.createdTimestamp - interaction.createdTimestamp;
    const apiLatency = Math.round(interaction.client.ws.ping);

    // Créer l'embed de réponse
    const embed = new EmbedBuilder()
      .setColor('#5865F2')
      .setTitle('🏓 Pong !')
      .addFields(
        { 
          name: '📡 Latence du bot', 
          value: `\`${latency}ms\``, 
          inline: true 
        },
        { 
          name: '💓 Latence API Discord', 
          value: `\`${apiLatency}ms\``, 
          inline: true 
        }
      )
      .setFooter({ text: `Demandé par ${interaction.user.tag}` })
      .setTimestamp();

    // Déterminer la couleur selon la latence
    if (latency < 100 && apiLatency < 100) {
      embed.setColor('#00FF00'); // Vert - Excellent
    } else if (latency < 200 && apiLatency < 200) {
      embed.setColor('#FFA500'); // Orange - Moyen
    } else {
      embed.setColor('#FF0000'); // Rouge - Mauvais
    }

    // Mettre à jour la réponse
    await interaction.editReply({ 
      content: null, 
      embeds: [embed] 
    });
  },
};