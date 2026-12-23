import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { formatDuration } from '../../../lib/format';
import { assertCanSanction, auditReason, reasonLine, reasonOption } from '../checks';
import { applySanction } from '../sanction.service';

/** Maximum accepté par Discord. */
const MAX_TIMEOUT_MS = 28 * DAY_MS;

export const timeout: Command = {
  data: new SlashCommandBuilder()
    .setName('timeout')
    .setDescription("Empêche un membre d'écrire et de parler pendant une durée")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('utilisateur').setDescription('Le membre à exclure').setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('duree')
        .setDescription('Exemples : 10m, 2h, 7j (28 jours maximum)')
        .setRequired(true)
        .setMaxLength(30),
    )
    .addStringOption(reasonOption),
  botPermissions: [PermissionFlagsBits.ModerateMembers],

  async execute(interaction) {
    const member = interaction.options.getMember('utilisateur');
    const reason = interaction.options.getString('raison');
    if (!member) throw new UserError("Cet utilisateur n'est pas sur ce serveur.");
    assertCanSanction(interaction, member.id, member, 'moderatable');
    const duration = readDuration(
      interaction.options.getString('duree', true),
      MINUTE_MS,
      MAX_TIMEOUT_MS,
    );

    await interaction.deferReply();
    await applySanction(
      {
        guildId: interaction.guildId,
        userId: member.id,
        moderatorId: interaction.user.id,
        type: SanctionType.TIMEOUT,
        reason,
        expiresAt: new Date(Date.now() + duration),
      },
      () => member.timeout(duration, auditReason(interaction, reason)),
    );
    await interaction.editReply(
      `🔇 ${member} est exclu pendant **${formatDuration(duration)}**.${reasonLine(reason)}`,
    );
  },
};
