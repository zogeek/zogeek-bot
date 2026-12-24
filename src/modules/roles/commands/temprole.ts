import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  roleMention,
  time,
  userMention,
  type Guild,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { plural } from '../../../lib/format';
import { memberLabels, requireMember } from '../../../lib/members';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { assertServerWide, permissionNames } from '../../../lib/permissions';
import { assertAbove, assertAssignableRole } from '../../../lib/roles';
import { auditReason, reasonLine } from '../../moderation/checks';
import { announceRemoval, announceStart } from '../temp-role.message';
import { giveTempRole, listTempRoles, removeTempRole } from '../temp-role.service';

const PAGE_SIZE = 10;
const MAX_DURATION_MS = 365 * DAY_MS;

async function listPage(guild: Guild, viewerId: string, userId: string | null, page: number) {
  const { total, pages, rows } = await listTempRoles(guild.id, userId, PAGE_SIZE, page);
  const label = await memberLabels(
    guild,
    rows.flatMap(({ userId: owner, givenBy }) => [owner, givenBy]),
  );
  const now = new Date();
  const lines = rows.map(({ userId: owner, roleId, expiresAt, givenBy }) => {
    const end =
      expiresAt > now
        ? `fin ${time(expiresAt, TimestampStyles.RelativeTime)}`
        : `⚠️ terminé ${time(expiresAt, TimestampStyles.RelativeTime)}, mais pas encore retiré. Essaie \`/temprole remove\``;
    return `${label(owner)} · ${roleMention(roleId)}\n${end}, donné par ${label(givenBy)}`;
  });
  const empty = userId
    ? `${userMention(userId)} n'a aucun rôle temporaire.`
    : 'Aucun rôle temporaire en cours.';
  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('⏳ Rôles temporaires')
    .setDescription(lines.join('\n\n') || `${empty} Donnes-en un avec \`/temprole add\`.`);
  return pagedMessage(
    embed,
    pages,
    { module: 'roles', id: 'temp-list', viewerId, args: userId ? [userId] : [] },
    total > 0 ? plural(total, 'rôle temporaire', 'rôles temporaires') : undefined,
  );
}

export const tempRolePages = pageButton('temp-list', ({ guild, member, user }, page, [userId]) => {
  // Un bouton n'hérite pas des permissions de la commande.
  if (!member.permissions.has(PermissionFlagsBits.ManageRoles)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames(['ManageRoles'])} pour lire cette liste.`,
    );
  }
  return listPage(guild, user.id, userId ?? null, page);
});

export const temprole: Command = {
  data: new SlashCommandBuilder()
    .setName('temprole')
    .setDescription('Donne un rôle à un membre pour une durée')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Donne un rôle, retiré tout seul à la fin, ou change sa date de fin')
        .addUserOption((option) =>
          option.setName('user').setDescription('Le membre qui reçoit le rôle').setRequired(true),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription('Le rôle à donner').setRequired(true),
        )
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('À partir de maintenant. Exemples : 2h, 7j, 30j (365 jours maximum)')
            .setRequired(true)
            .setMaxLength(30),
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Raison, visible dans ta réponse et dans le journal')
            .setMaxLength(400),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Retire un rôle temporaire avant la fin')
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription("Le membre concerné, ou l'ID d'un membre déjà parti")
            .setRequired(true),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription('Le rôle temporaire à retirer').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription('Affiche les rôles temporaires en cours et leur date de fin')
        .addUserOption((option) =>
          option.setName('user').setDescription('Seulement ceux de ce membre'),
        ),
    ),
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { guild, member: moderator, options, user } = interaction;
    assertServerWide(interaction, 'ManageRoles');
    const subcommand = options.getSubcommand();
    if (subcommand === 'list') {
      const userId = options.getUser('user')?.id ?? null;
      await interaction.reply({
        ...(await listPage(guild, user.id, userId, 0)),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const role = options.getRole('role', true);
    if (subcommand === 'remove') {
      const target = options.getUser('user', true);
      assertAbove(moderator, role);
      await interaction.deferReply();
      const member = await removeTempRole(guild, target.id, role, auditReason(interaction, null));
      await interaction.editReply({
        content: `➖ ${target} n'a plus le rôle temporaire ${role}.`,
        allowedMentions: { parse: [] },
      });
      await announceRemoval(guild, role, { userId: target.id, member, removedBy: user.id });
      return;
    }

    const member = requireMember(options.getMember('user'));
    const reason = options.getString('reason');
    assertAssignableRole(moderator, role);
    const duration = readDuration(options.getString('duration', true), MINUTE_MS, MAX_DURATION_MS);
    await interaction.deferReply();
    const expiresAt = new Date(Date.now() + duration);
    const { moved } = await giveTempRole(member, role, {
      expiresAt,
      givenBy: user.id,
      reason: auditReason(interaction, reason),
    });
    const until = `${time(expiresAt, TimestampStyles.LongDateTime)} (${time(expiresAt, TimestampStyles.RelativeTime)})`;
    await interaction.editReply({
      content:
        (moved
          ? `⏳ ${member} garde ${role} jusqu'au ${until}.\nLa fin était prévue le ${time(moved, TimestampStyles.LongDateTime)}.`
          : `⏳ ${member} a ${role} jusqu'au ${until}.`) + reasonLine(reason),
      allowedMentions: { parse: [] },
    });
    await announceStart(member, role, {
      expiresAt,
      givenBy: user.id,
      reason,
      moved: moved !== null,
    });
  },
};
