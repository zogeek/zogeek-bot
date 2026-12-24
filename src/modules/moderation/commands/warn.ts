import { EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { plural } from '../../../lib/format';
import { mentionAndName, requireMember } from '../../../lib/members';
import { sendLog } from '../../logs/log.service';
import { runAutoSanction } from '../auto-sanction';
import { assertCanSanction, reasonLine, reasonOption } from '../checks';
import { sanctionWithNotice } from '../notice';
import { addWarning } from '../warn.service';
import { showWarnings } from '../warn-summary';

export const warn: Command = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription("Avertit un membre et garde l'avertissement dans son historique")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à avertir').setRequired(true),
    )
    .addStringOption((option) => reasonOption(option).setRequired(true)),

  async execute(interaction) {
    const member = requireMember(interaction.options.getMember('user'));
    const reason = interaction.options.getString('reason', true);
    if (member.user.bot)
      throw new UserError('Un bot ne lira pas ton avertissement. Choisis un membre.');
    assertCanSanction(interaction, member.id, member);

    await interaction.deferReply();
    const { guildId, user } = interaction;
    const {
      result: { total, rule },
      note,
    } = await sanctionWithNotice(member, { type: SanctionType.WARN, reason }, () =>
      addWarning({ guildId, userId: member.id, moderatorId: user.id, reason }),
    );
    const automatic = rule
      ? await runAutoSanction(member, rule, { moderatorTag: user.tag, reason })
      : null;
    // La sanction automatique le signale déjà : ne pas le dire deux fois.
    const unreachable = automatic?.includes(note) ? '' : note;
    await interaction.editReply(
      `⚠️ ${member}, tu as reçu un avertissement.${reasonLine(reason)}${unreachable}${automatic ? `\n${automatic}` : ''}`,
    );
    // Les autres sanctions apparaissent déjà dans le journal d'audit de Discord.
    await sendLog(
      interaction.guild,
      new EmbedBuilder()
        .setColor(Colors.warning)
        .setTitle('⚠️ Avertissement')
        .setDescription(
          `**Cible :** ${mentionAndName(member.user)}\n**Par :** ${mentionAndName(user)}\n**Raison :** ${reason}\n**Total :** ${plural(total, 'avertissement')}`,
        ),
    );
    await showWarnings(interaction, member.id);
  },
};
