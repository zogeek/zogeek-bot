import {
  ChannelType,
  EmbedBuilder,
  GuildFeature,
  SlashCommandBuilder,
  TimestampStyles,
  escapeMarkdown,
  time,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatNumber } from '../../../lib/format';
import { loadMembers } from '../../../lib/members';

const FEATURES: [GuildFeature, string][] = [
  [GuildFeature.Verified, '✅ Vérifié'],
  [GuildFeature.Partnered, '🤝 Partenaire'],
  [GuildFeature.Community, '🏛️ Communauté'],
  [GuildFeature.Discoverable, '🔍 Découvrable'],
];

export const serverinfo: Command = {
  data: new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('Affiche les membres, les salons et les boosts du serveur'),
  cooldownSeconds: 10,

  async execute(interaction) {
    // Le chargement des membres peut dépasser les 3 secondes accordées par Discord.
    await interaction.deferReply();

    const guild = await interaction.guild.fetch();
    const owner = await guild.fetchOwner();
    const bots = (await loadMembers(guild))?.filter((member) => member.user.bot).size ?? null;
    const countChannels = (...types: ChannelType[]) =>
      guild.channels.cache.filter(({ type }) => types.includes(type)).size;
    const features = FEATURES.filter(([feature]) => guild.features.includes(feature)).map(
      ([, label]) => label,
    );

    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle(`📊 Informations sur ${escapeMarkdown(guild.name)}`)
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
            `**Total :** ${formatNumber(guild.memberCount)}`,
            `**Humains :** ${bots === null ? 'inconnu' : formatNumber(guild.memberCount - bots)}`,
            `**Bots :** ${bots === null ? 'inconnu' : formatNumber(bots)}`,
            `**En ligne :** ${guild.approximatePresenceCount === null ? 'inconnu' : formatNumber(guild.approximatePresenceCount)}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: '📢 Salons',
          value: [
            `**Textuels :** ${countChannels(ChannelType.GuildText, ChannelType.GuildAnnouncement)}`,
            `**Forums :** ${countChannels(ChannelType.GuildForum, ChannelType.GuildMedia)}`,
            `**Vocaux :** ${countChannels(ChannelType.GuildVoice, ChannelType.GuildStageVoice)}`,
            `**Catégories :** ${countChannels(ChannelType.GuildCategory)}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: '🚀 Boosts',
          value: `**Niveau :** ${guild.premiumTier}\n**Boosts :** ${guild.premiumSubscriptionCount ?? 0}`,
          inline: true,
        },
      );
    if (features.length > 0)
      embed.addFields({ name: '🎯 Particularités', value: features.join('\n') });

    await interaction.editReply({ embeds: [embed] });
  },
};
