import { PermissionFlagsBits, SlashCommandBuilder, TimestampStyles, time } from 'discord.js';

import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { DAY_MS, MINUTE_MS } from '../../../lib/duration';
import { assertCanSanction, auditReason, readDuration, reasonLine, reasonOption } from '../checks';
import { applySanction } from '../sanction.service';

export const ban: Command = {
  data: new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Bannit un utilisateur, définitivement ou pour une durée')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((option) =>
      option
        .setName('utilisateur')
        .setDescription("L'utilisateur à bannir (ou son ID)")
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('duree')
        .setDescription('Exemples : 12h, 7j. Laisse vide pour un bannissement définitif')
        .setMaxLength(30),
    )
    .addStringOption(reasonOption),
  botPermissions: [PermissionFlagsBits.BanMembers],

  async execute(interaction) {
    const target = interaction.options.getUser('utilisateur', true);
    const reason = interaction.options.getString('raison');
    const durationText = interaction.options.getString('duree');
    assertCanSanction(
      interaction,
      target.id,
      interaction.options.getMember('utilisateur'),
      'bannable',
    );
    const expiresAt = durationText
      ? new Date(Date.now() + readDuration(durationText, MINUTE_MS, 365 * DAY_MS))
      : undefined;

    await interaction.deferReply();
    await applySanction(
      {
        guildId: interaction.guildId,
        userId: target.id,
        moderatorId: interaction.user.id,
        type: SanctionType.BAN,
        reason,
        expiresAt,
      },
      () => interaction.guild.bans.create(target.id, { reason: auditReason(interaction, reason) }),
    );
    const end = expiresAt ? ` jusqu'au ${time(expiresAt, TimestampStyles.ShortDateTime)}` : '';
    await interaction.editReply(
      `🔨 **${target.username}** a été banni${end}.${reasonLine(reason)}`,
    );
  },
};
