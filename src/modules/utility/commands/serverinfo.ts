import {
  ChannelType,
  EmbedBuilder,
  GuildFeature,
  SlashCommandBuilder,
  TimestampStyles,
  time,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

const FEATURES: [GuildFeature, string][] = [
  [GuildFeature.Verified, '✅ Vérifié'],
  [GuildFeature.Partnered, '🤝 Partenaire'],
  [GuildFeature.Community, '🏛️ Communauté'],
  [GuildFeature.Discoverable, '🔍 Découvrable'],
];

export const serverinfo: Command = {
  data: new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('Affiche les informations du serveur'),
  cooldownSeconds: 10,

  async execute(interaction) {
    // Le chargement des membres peut dépasser les 3 secondes accordées par Discord.
    await interaction.deferReply();

    const guild = await interaction.guild.fetch();
    const owner = await guild.fetchOwner();
    if (guild.members.cache.size < guild.memberCount) await guild.members.fetch();

    const bots = guild.members.cache.filter((member) => member.user.bot).size;
    const countChannels = (type: ChannelType) =>
      guild.channels.cache.filter((channel) => channel.type === type).size;
    const features = FEATURES.filter(([feature]) => guild.features.includes(feature)).map(
      ([, label]) => label,
    );

    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle(`📊 Informations de ${guild.name}`)
      .setThumbnail(guild.iconURL({ size: 1024 }))
      .setImage(guild.bannerURL({ size: 1024 }))
      .addFields(
        { name: '👑 Propriétaire', value: owner.toString(), inline: true },
        {
          name: '📅 Créé le',
          value: `${time(guild.createdAt, TimestampStyles.LongDate)}\n${time(guild.createdAt, TimestampStyles.RelativeTime)}`,
          inline: true,
        },
        { name: '🆔 ID du serveur', value: `\`${guild.id}\``, inline: true },
        {
          name: '👥 Membres',
          value: [
            `**Total :** ${guild.memberCount}`,
            `**Humains :** ${guild.memberCount - bots}`,
            `**Bots :** ${bots}`,
            `**En ligne :** ${guild.approximatePresenceCount ?? 'inconnu'}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: '📢 Salons',
          value: [
            `**Texte :** ${countChannels(ChannelType.GuildText)}`,
            `**Vocal :** ${countChannels(ChannelType.GuildVoice)}`,
            `**Catégories :** ${countChannels(ChannelType.GuildCategory)}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: '🚀 Boosts',
          value: `**Niveau :** ${guild.premiumTier}\n**Boosts :** ${guild.premiumSubscriptionCount ?? 0}`,
          inline: true,
        },
        { name: '🎯 Fonctionnalités', value: features.join('\n') || 'Aucune' },
      )
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
