import { EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { plural } from '../../../lib/format';
import { requireMember } from '../../../lib/members';
import { sendLog } from '../../logs/log.service';
import { runAutoSanction } from '../auto-sanction';
import { assertCanSanction, reasonLine, reasonOption } from '../checks';
import { sanctionWithNotice } from '../notice';
import { addWarning } from '../warn.service';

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
    const { total, rule } = await sanctionWithNotice(
      member,
      { type: SanctionType.WARN, reason },
      () => addWarning({ guildId, userId: member.id, moderatorId: user.id, reason }),
    );
    const automatic = rule
      ? await runAutoSanction(member, rule, { moderatorTag: user.tag, reason })
      : null;
    await interaction.editReply(
      `⚠️ ${member}, tu as reçu un avertissement.${reasonLine(reason)}${automatic ? `\n${automatic}` : ''}`,
    );
    // Les autres sanctions apparaissent déjà dans le journal d'audit de Discord.
    await sendLog(
      interaction.guild,
      new EmbedBuilder()
        .setColor(Colors.warning)
        .setTitle('⚠️ Avertissement')
        .setDescription(
          `**Cible :** ${member}\n**Par :** ${interaction.user}\n**Raison :** ${reason}\n**Total :** ${plural(total, 'avertissement')}`,
        ),
    );
  },
};
