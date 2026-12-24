import {
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  escapeMarkdown,
  time,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { assertCanSanction, auditReason, reasonLine, reasonOption } from '../checks';
import { sanctionWithNotice } from '../notice';
import { applySanction } from '../sanction.service';

export const ban: Command = {
  data: new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Bannit un utilisateur, définitivement ou pour une durée')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription("Le membre à bannir, ou l'ID d'un utilisateur déjà parti")
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('duration')
        .setDescription('Exemples : 12h, 7j. Laisse vide pour un bannissement définitif')
        .setMaxLength(30),
    )
    .addStringOption(reasonOption),
  botPermissions: [PermissionFlagsBits.BanMembers],

  async execute(interaction) {
    const target = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason');
    const durationText = interaction.options.getString('duration');
    const member = interaction.options.getMember('user');
    assertCanSanction(interaction, target.id, member, 'bannable');
    const expiresAt = durationText
      ? new Date(Date.now() + readDuration(durationText, MINUTE_MS, 365 * DAY_MS))
      : undefined;

    await interaction.deferReply();
    const type = SanctionType.BAN;
    const { note } = await sanctionWithNotice(member, { type, reason, expiresAt }, () =>
      applySanction(
        {
          guildId: interaction.guildId,
          userId: target.id,
          moderatorId: interaction.user.id,
          type,
          reason,
          expiresAt,
        },
        () =>
          interaction.guild.bans.create(target.id, { reason: auditReason(interaction, reason) }),
      ),
    );
    const end = expiresAt ? ` jusqu'au ${time(expiresAt, TimestampStyles.ShortDateTime)}` : '';
    await interaction.editReply(
      `🔨 **${escapeMarkdown(target.username)}** a été banni${end}.${reasonLine(reason)}${note}`,
    );
  },
};
