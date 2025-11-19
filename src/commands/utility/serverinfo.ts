import { 
  SlashCommandBuilder, 
  ChatInputCommandInteraction, 
  EmbedBuilder,
  Guild,
  ChannelType 
} from 'discord.js';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('Affiche les informations du serveur'),

  async execute(interaction: ChatInputCommandInteraction) {
    const guild = interaction.guild as Guild;

    if (!guild) {
      await interaction.reply({
        content: '❌ Cette commande ne peut être utilisée que dans un serveur.',
        ephemeral: true,
      });
      return;
    }

    // Récupérer les statistiques des canaux
    const channels = await guild.channels.fetch();
    const textChannels = channels.filter(channel => channel?.type === ChannelType.GuildText).size;
    const voiceChannels = channels.filter(channel => channel?.type === ChannelType.GuildVoice).size;
    const categoryChannels = channels.filter(channel => channel?.type === ChannelType.GuildCategory).size;

    // Calculer l'âge du serveur
    const serverAge = Math.floor((Date.now() - guild.createdTimestamp) / (1000 * 60 * 60 * 24));

    // Récupérer les informations sur les membres
    const totalMembers = guild.memberCount;
    const onlineMembers = guild.members.cache.filter(member => 
      member.presence?.status === 'online' || 
      member.presence?.status === 'idle' || 
      member.presence?.status === 'dnd'
    ).size;
    const botCount = guild.members.cache.filter(member => member.user.bot).size;
    const humanCount = totalMembers - botCount;

    const owner = await guild.fetchOwner();

    // Déterminer les fonctionnalités du serveur
    const features = [];
    if (guild.features.includes('VERIFIED')) features.push('✅ Vérifié');
    if (guild.features.includes('PARTNERED')) features.push('🤝 Partenaire');
    if (guild.features.includes('COMMUNITY')) features.push('🏛️ Communauté');
    if (guild.features.includes('DISCOVERABLE')) features.push('🔍 Découvrable');
    if (guild.features.includes('MONETIZATION_ENABLED')) features.push('💰 Monétisation');
    if (guild.premiumTier > 0) features.push(`🚀 Boost Niveau ${guild.premiumTier}`);

    const featuresDisplay = features.length > 0 ? features.join('\n') : 'Aucune fonctionnalité spéciale';

    // Créer l'embed
    const embed = new EmbedBuilder()
      .setColor('#5865F2')
      .setTitle(`📊 Informations de ${guild.name}`)
      .setThumbnail(guild.iconURL({ size: 1024 }) || null)
      .addFields(
        {
          name: '👑 Propriétaire',
          value: owner.toString(),
          inline: true
        },
        {
          name: '📅 Créé le',
          value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:D>\n*(Il y a ${serverAge} jours)*`,
          inline: true
        },
        {
          name: '🆔 ID du serveur',
          value: `\`${guild.id}\``,
          inline: true
        },
        {
          name: '👥 Membres',
          value: `**Total:** ${totalMembers}\n**Humains:** ${humanCount}\n**Bots:** ${botCount}\n**En ligne:** ${onlineMembers}`,
          inline: true
        },
        {
          name: '📢 Canaux',
          value: `**Texte:** ${textChannels}\n**Vocal:** ${voiceChannels}\n**Catégories:** ${categoryChannels}\n**Total:** ${textChannels + voiceChannels}`,
          inline: true
        },
        {
          name: '🚀 Niveau de boost',
          value: `**Niveau:** ${guild.premiumTier}\n**Boosts:** ${guild.premiumSubscriptionCount || 0}`,
          inline: true
        },
        {
          name: '🎯 Fonctionnalités',
          value: featuresDisplay,
          inline: false
        }
      )
      .setFooter({ 
        text: `Demandé par ${interaction.user.tag}`,
        iconURL: interaction.user.displayAvatarURL()
      })
      .setTimestamp();

    if (guild.bannerURL()) {
      embed.setImage(guild.bannerURL({ size: 1024 }));
    }

    await interaction.reply({ embeds: [embed] });
  },
};
