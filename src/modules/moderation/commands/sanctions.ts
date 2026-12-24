import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  escapeMarkdown,
  TimestampStyles,
  time,
  type ChatInputCommandInteraction,
  type User,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { type SanctionType } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { plural, truncate } from '../../../lib/format';
import { memberLabels } from '../../../lib/members';
import { pageButton, pagedMessage, paginate } from '../../../lib/pagination';
import { assertMemberHas } from '../../../lib/permissions';
import { countReadableNotes } from '../note.access';
import { getSanctions } from '../sanction.service';
import { countWarnings } from '../warn.service';

const LABELS: Record<SanctionType, string> = {
  WARN: '⚠️ Avertissement',
  TIMEOUT: '🔇 Exclusion temporaire',
  KICK: '👢 Expulsion',
  BAN: '🔨 Bannissement',
  UNBAN: '🔓 Débannissement',
};
const PAGE_SIZE = 5;

type Viewer = Pick<ChatInputCommandInteraction<'cached'>, 'guild' | 'member' | 'user'>;

async function sanctionsPage({ guild, member, user }: Viewer, target: User, page: number) {
  const guildId = guild.id;
  const { total } = await getSanctions(guildId, target.id, 1);
  const pages = paginate(total, PAGE_SIZE, page);
  const { sanctions: rows } = await getSanctions(guildId, target.id, PAGE_SIZE, pages.skip);
  // Un avertissement annulé ou trop ancien reste affiché, mais ne mène plus à une sanction.
  const counted = await countWarnings(guildId, target.id);
  const notes = await countReadableNotes(guild, member, target.id);
  const label = await memberLabels(
    guild,
    rows.flatMap(({ moderatorId, revokedBy }) =>
      revokedBy ? [moderatorId, revokedBy] : [moderatorId],
    ),
  );
  const lines = rows.map(
    ({ type, createdAt, expiresAt, moderatorId, reason, revokedAt, revokedBy }) => {
      const details = [
        `**${LABELS[type]}** · ${time(createdAt, TimestampStyles.ShortDateTime)}`,
        `👮 Par ${label(moderatorId)}`,
        expiresAt && `⏰ Fin : ${time(expiresAt, TimestampStyles.ShortDateTime)}`,
        reason ? `📝 ${truncate(reason, 500)}` : '📝 *Aucune raison*',
        revokedAt &&
          `↩️ Annulé ${time(revokedAt, TimestampStyles.ShortDateTime)}${revokedBy ? ` par ${label(revokedBy)}` : ''}`,
      ];
      return details.filter(Boolean).join('\n');
    },
  );
  const embed = new EmbedBuilder()
    .setColor(total > 0 ? Colors.warning : Colors.success)
    .setTitle(`📋 Historique de ${escapeMarkdown(target.username)}`)
    .setDescription(lines.join('\n\n') || '✅ Aucune sanction.');
  if (notes > 0) {
    embed.addFields({
      name: "🗒️ Notes de l'équipe",
      value: `${plural(notes, 'note')}, à lire avec \`/note list\`.`,
    });
  }
  return pagedMessage(
    embed,
    pages,
    { module: 'moderation', id: 'sanctions', viewerId: user.id, args: [target.id] },
    total > 0
      ? `${plural(total, 'sanction')} · ${plural(counted, 'avertissement compté', 'avertissements comptés')}`
      : undefined,
  );
}

export const sanctionsPages = pageButton(
  'sanctions',
  async (interaction, page, [targetId = '']) => {
    assertMemberHas(interaction.member, 'ModerateMembers', 'pour lire cet historique');
    return sanctionsPage(interaction, await interaction.client.users.fetch(targetId), page);
  },
);

export const sanctions: Command = {
  data: new SlashCommandBuilder()
    .setName('sanctions')
    .setDescription("Affiche les avertissements, exclusions et bannissements d'un utilisateur")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('user').setDescription("L'utilisateur concerné (ou son ID)").setRequired(true),
    ),

  async execute(interaction) {
    // Demander à Discord les noms et le rang du membre peut dépasser 3 secondes.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply(
      await sanctionsPage(interaction, interaction.options.getUser('user', true), 0),
    );
  },
};
