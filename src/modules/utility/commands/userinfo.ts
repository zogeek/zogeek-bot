import {
  EmbedBuilder,
  SlashCommandBuilder,
  TimestampStyles,
  time,
  escapeMarkdown,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { plural } from '../../../lib/format';
import { requireMember } from '../../../lib/members';

const MAX_ROLES = 10;

export const userinfo: Command = {
  data: new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription("Affiche ton profil sur ce serveur, ou celui d'un autre membre")
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à regarder (toi par défaut)'),
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('user');
    const member = requireMember(
      target ? interaction.options.getMember('user') : interaction.member,
    );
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
      .setTitle(`📋 Informations sur ${escapeMarkdown(user.tag)}`)
      .setThumbnail(member.displayAvatarURL({ size: 512 }))
      .addFields(
        {
          name: '👤 Compte',
          value: [
            `**Mention :** ${user}`,
            `**ID :** \`${user.id}\``,
            `**Badges :** ${badges.join(' · ') || 'Aucun'}`,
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
          name: `🎭 Rôles (${roles.length})`,
          value:
            roles.slice(0, MAX_ROLES).join(', ') +
              (hidden > 0 ? ` et ${plural(hidden, 'autre')}` : '') || 'Aucun rôle',
        },
      );

    await interaction.reply({ embeds: [embed] });
  },
};
