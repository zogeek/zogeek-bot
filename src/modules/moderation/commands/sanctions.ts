import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  time,
  userMention,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { type SanctionType } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { getSanctions } from '../sanction.service';

const LABELS: Record<SanctionType, string> = {
  WARN: '⚠️ Avertissement',
  TIMEOUT: '🔇 Exclusion temporaire',
  KICK: '👢 Expulsion',
  BAN: '🔨 Bannissement',
  UNBAN: '🔓 Débannissement',
};
/** Dix sanctions doivent tenir dans les 4096 caractères d'un embed. */
const MAX_REASON = 200;

export const sanctions: Command = {
  data: new SlashCommandBuilder()
    .setName('sanctions')
    .setDescription("Affiche l'historique de modération d'un utilisateur")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option
        .setName('utilisateur')
        .setDescription("L'utilisateur concerné (ou son ID)")
        .setRequired(true),
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('utilisateur', true);
    const history = await getSanctions(interaction.guildId, target.id);

    const lines = history.sanctions.map(({ type, createdAt, expiresAt, moderatorId, reason }) => {
      const end = expiresAt ? ` → ${time(expiresAt, TimestampStyles.ShortDateTime)}` : '';
      const text =
        reason && reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON)}…` : reason;
      return `**${LABELS[type]}** · ${time(createdAt, TimestampStyles.ShortDateTime)}${end} · par ${userMention(moderatorId)}\n${text ?? '*Aucune raison*'}`;
    });
    const embed = new EmbedBuilder()
      .setColor(Colors.warning)
      .setTitle(`📋 Historique de ${target.username}`)
      .setDescription(lines.join('\n\n') || '✅ Aucune sanction.');
    if (history.total > lines.length) {
      embed.setFooter({ text: `${lines.length} plus récentes sur ${history.total}` });
    }
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};
