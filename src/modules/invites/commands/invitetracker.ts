import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  escapeMarkdown,
  inlineCode,
  time,
  userMention,
  type ChatInputCommandInteraction,
  type Guild,
  type User,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { plural } from '../../../lib/format';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { missingPermissions, permissionNames } from '../../../lib/permissions';
import { settingsMessage } from '../../../lib/settings';
import { KEEP_DAYS, RECENT_DAYS, getArrival, getInvited } from '../arrival.service';
import { INVITES_MODULE, inviteTracker } from '../tracker';

type Interaction = ChatInputCommandInteraction<'cached'>;

const PAGE_SIZE = 10;

const botCan = ({ members }: Guild, permission: 'ManageGuild' | 'ManageChannels') =>
  members.me?.permissions.has(permission) ?? false;

/** Change les réglages si demandé, et renvoie ce qui a changé. */
async function change({ guild, guildId, options }: Interaction): Promise<string | undefined> {
  const subcommand = options.getSubcommand();
  if (subcommand === 'enable') {
    if (!botCan(guild, 'ManageGuild')) {
      throw new UserError(missingPermissions(['ManageGuild'], 'serveur'));
    }
    // Avant d'activer : sans cette lecture, la première arrivée resterait inexpliquée.
    await inviteTracker.refresh(guild);
    await updateGuildConfig(guildId, { inviteTracking: true });
    return '✅ Suivi activé. Je note par quelle invitation arrivent les membres à partir de maintenant.';
  }
  if (subcommand === 'disable') {
    await updateGuildConfig(guildId, { inviteTracking: false });
    inviteTracker.forget(guildId);
    return '✅ Suivi arrêté. Les arrivées déjà notées sont gardées.';
  }
  return undefined;
}

async function settings(interaction: Interaction) {
  const { guild, guildId } = interaction;
  const done = await change(interaction);
  const { config } = await getGuildSettings(guildId);
  let status = config.inviteTracking
    ? '✅ Activé'
    : 'Désactivé. Lance-le avec `/invitetracker enable`.';
  if (config.inviteTracking && !botCan(guild, 'ManageGuild')) {
    status += `\n⚠️ ${missingPermissions(['ManageGuild'], 'serveur')}`;
  } else if (config.inviteTracking && !botCan(guild, 'ManageChannels')) {
    status += `\n⚠️ Sans la permission ${permissionNames(['ManageChannels'])}, je reconnais moins bien les invitations à usage unique.`;
  }
  return settingsMessage('🔗 Suivi des invitations', [{ name: '📡 État', value: status }], {
    done,
    description:
      'Les membres voient leur total avec `/invites view` et le classement avec `/invites top`.\n' +
      'Si le journal est réglé avec `/config logs`, chaque arrivée y est expliquée.\n' +
      `Ne comptent pas : les membres repartis et les comptes créés moins de ${RECENT_DAYS} jours avant d'arriver.\n` +
      `L'arrivée d'un membre est effacée ${KEEP_DAYS} jours après son départ.`,
  });
}

async function originMessage(guildId: string, user: User) {
  const arrival = await getArrival(guildId, user.id);
  if (!arrival) {
    throw new UserError(
      "Je n'ai pas noté l'arrivée de ce membre : il est venu avant le suivi, pendant que j'étais arrêté, ou c'est un bot.",
      '💤',
    );
  }
  const { code, inviterId, joinedAt, leftAt, recent } = arrival;
  const lines = [`📥 Arrivé ${time(joinedAt, TimestampStyles.RelativeTime)}`];
  if (leftAt) lines.push(`🚪 Reparti ${time(leftAt, TimestampStyles.RelativeTime)}`);
  if (inviterId === user.id) lines.push('👤 Revenu par son propre lien');
  else if (inviterId) lines.push(`👤 Invité par ${userMention(inviterId)} (\`${inviterId}\`)`);
  lines.push(
    code
      ? `🔗 Lien ${inlineCode(code)}` + (inviterId ? '' : ', sans membre associé')
      : "❔ Invitation inconnue : je n'ai pas pu la reconnaître avec certitude",
  );
  if (recent) lines.push(`🐣 Compte créé moins de ${RECENT_DAYS} jours avant d'arriver`);
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle(`🔗 Arrivée de ${escapeMarkdown(user.username)}`)
        .setDescription(lines.join('\n')),
    ],
  };
}

async function listPage(guildId: string, viewerId: string, inviterId: string, page: number) {
  const { total, pages, arrivals } = await getInvited(guildId, inviterId, PAGE_SIZE, page);
  if (total === 0) {
    throw new UserError(
      "Aucun membre noté n'est venu par ses invitations. Vois qui en fait venir avec `/invites top`.",
      '💤',
    );
  }
  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('🔗 Membres invités')
    .setDescription(
      [
        `Par ${userMention(inviterId)}, les plus récents d'abord`,
        '',
        ...arrivals.map(
          ({ userId, joinedAt, leftAt, recent }) =>
            `${leftAt ? '🚪' : recent ? '🐣' : '✅'} ${userMention(userId)} (\`${userId}\`) · ${time(joinedAt, TimestampStyles.RelativeTime)}`,
        ),
        '',
        '✅ compté · 🐣 compte trop récent · 🚪 reparti',
      ].join('\n'),
    );
  return pagedMessage(
    embed,
    pages,
    { module: INVITES_MODULE, id: 'list', viewerId, args: [inviterId] },
    plural(total, 'membre'),
  );
}

export const invitedPages = pageButton('list', ({ guildId, member }, page, [inviterId = '']) => {
  // Un bouton n'hérite pas des permissions de la commande.
  if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames(['ManageGuild'])} pour voir cette liste.`,
    );
  }
  return listPage(guildId, member.id, inviterId, page);
});

export const invitetracker: Command = {
  data: new SlashCommandBuilder()
    .setName('invitetracker')
    .setDescription('Note par quelle invitation arrive chaque membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub.setName('enable').setDescription('Commence à noter les prochaines arrivées'),
    )
    .addSubcommand((sub) =>
      sub.setName('disable').setDescription('Arrête de noter les arrivées, sans rien effacer'),
    )
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Affiche les réglages du suivi des invitations'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('origin')
        .setDescription('Montre qui a invité un membre')
        .addUserOption((option) =>
          option.setName('user').setDescription('Le membre invité, même parti').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription("Affiche les membres venus par les invitations de quelqu'un")
        .addUserOption((option) =>
          option.setName('user').setDescription("L'auteur des invitations").setRequired(true),
        ),
    ),

  async execute(interaction) {
    const { guildId, options, user } = interaction;
    // Lire les invitations peut prendre plus de 3 secondes.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const subcommand = options.getSubcommand();
    if (subcommand === 'origin') {
      await interaction.editReply(await originMessage(guildId, options.getUser('user', true)));
    } else if (subcommand === 'list') {
      const inviter = options.getUser('user', true);
      await interaction.editReply(await listPage(guildId, user.id, inviter.id, 0));
    } else {
      await interaction.editReply(await settings(interaction));
    }
  },
};
