import { PermissionFlagsBits, SlashCommandBuilder, TimestampStyles, time } from 'discord.js';

import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { formatDuration } from '../../../lib/format';
import { requireMember } from '../../../lib/members';
import { assertCanSanction, auditReason, reasonLine, reasonOption } from '../checks';
import { sanctionWithNotice } from '../notice';
import { applySanction } from '../sanction.service';

/** Maximum accepté par Discord. */
const MAX_TIMEOUT_MS = 28 * DAY_MS;

export const timeout: Command = {
  data: new SlashCommandBuilder()
    .setName('timeout')
    .setDescription("Empêche un membre d'écrire et de parler pendant une durée")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à exclure').setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('duration')
        .setDescription('Exemples : 10m, 2h, 7j (28 jours maximum)')
        .setRequired(true)
        .setMaxLength(30),
    )
    .addStringOption(reasonOption),
  botPermissions: [PermissionFlagsBits.ModerateMembers],

  async execute(interaction) {
    const member = requireMember(interaction.options.getMember('user'));
    const reason = interaction.options.getString('reason');
    assertCanSanction(interaction, member.id, member, 'moderatable');
    const duration = readDuration(
      interaction.options.getString('duration', true),
      MINUTE_MS,
      MAX_TIMEOUT_MS,
    );

    // Avant la sanction, qui la remplace : une durée plus courte libérerait le membre plus tôt.
    const previous = member.isCommunicationDisabled() ? member.communicationDisabledUntil : null;
    await interaction.deferReply();
    const type = SanctionType.TIMEOUT;
    const expiresAt = new Date(Date.now() + duration);
    const { note } = await sanctionWithNotice(member, { type, reason, expiresAt }, () =>
      applySanction(
        {
          guildId: interaction.guildId,
          userId: member.id,
          moderatorId: interaction.user.id,
          type,
          reason,
          expiresAt,
        },
        () => member.timeout(duration, auditReason(interaction, reason)),
      ),
    );
    const replaced = previous
      ? `\nℹ️ Cela remplace son exclusion précédente, prévue jusqu'au ${time(previous, TimestampStyles.ShortDateTime)}.`
      : '';
    await interaction.editReply(
      `🔇 ${member} est exclu pendant **${formatDuration(duration)}**.${reasonLine(reason)}${replaced}${note}`,
    );
  },
};
