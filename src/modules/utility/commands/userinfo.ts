import { EmbedBuilder, SlashCommandBuilder, TimestampStyles, time } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

const MAX_ROLES = 10;

export const userinfo: Command = {
  data: new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription("Affiche les informations d'un utilisateur")
    .addUserOption((option) =>
      option.setName('utilisateur').setDescription("L'utilisateur dont voir les informations"),
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('utilisateur');
    const member = target ? interaction.options.getMember('utilisateur') : interaction.member;
    if (!member) throw new UserError("Cet utilisateur n'est pas sur ce serveur.");
    const { user } = member;

    const roles = [...member.roles.cache.values()]
      .filter((role) => role.id !== interaction.guildId)
      .sort((a, b) => b.position - a.position);
    const hidden = roles.length - MAX_ROLES;

    const badges = [
      user.bot && '🤖 Bot',
      member.premiumSince && '💎 Booster',
      member.permissions.has('Administrator') && '👑 Administrateur',
      member.permissions.has('ModerateMembers') && '🛡️ Modérateur',
    ].filter((badge) => typeof badge === 'string');

    const embed = new EmbedBuilder()
      .setColor(member.displayColor || Colors.primary)
      .setTitle(`📋 Informations sur ${user.tag}`)
      .setThumbnail(member.displayAvatarURL({ size: 512 }))
      .addFields(
        {
          name: '👤 Utilisateur',
          value: [
            `**Mention :** ${user}`,
            `**ID :** \`${user.id}\``,
            `**Badges :** ${badges.join(' ') || 'Aucun'}`,
          ].join('\n'),
        },
        {
          name: '📅 Dates',
          value: [
            `**Compte créé :** ${time(user.createdAt, TimestampStyles.RelativeTime)}`,
            `**A rejoint :** ${member.joinedAt ? time(member.joinedAt, TimestampStyles.RelativeTime) : 'Inconnu'}`,
          ].join('\n'),
        },
        {
          name: `🎭 Rôles [${roles.length}]`,
          value:
            roles.slice(0, MAX_ROLES).join(', ') + (hidden > 0 ? ` et ${hidden} autres...` : '') ||
            'Aucun rôle',
        },
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  },
};
