import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  time,
  type ChatInputCommandInteraction,
  type GuildMember,
  type SlashCommandIntegerOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { noMaskedLinks, plural, truncate } from '../../../lib/format';
import { describeMember } from '../../../lib/members';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { permissionNames } from '../../../lib/permissions';
import { numberChoices } from '../../../lib/search';
import { channelSetting, roleSetting, settingsMessage } from '../../../lib/settings';
import { answerDecision, canSeeReports } from '../decision';
import { REPORTS_MODULE, reportLabel } from '../report.message';
import { getOpenReports } from '../report.service';
import { reportsProblem } from '../submit';

type Interaction = ChatInputCommandInteraction<'cached'>;

const PAGE_SIZE = 8;

const numberOption = (option: SlashCommandIntegerOption) =>
  option
    .setName('number')
    .setDescription('Le signalement, à choisir dans la liste ou par son numéro')
    .setRequired(true)
    .setAutocomplete(true)
    .setMinValue(1)
    .setMaxValue(1_000_000);

async function listPage(member: GuildMember, page: number) {
  const { total, pages, reports } = await getOpenReports(
    member.guild.id,
    (channelId) => canSeeReports(member, channelId),
    PAGE_SIZE,
    page,
  );
  const { client } = member;
  const targets = await Promise.all(
    reports.map(({ targetId }) => describeMember(client, targetId)),
  );
  const lines = reports.map(({ entries, _count, ...report }, index) => {
    // Sur une ligne : un texte ne doit pas imiter le signalement suivant.
    const reason = entries[0]?.reason?.replace(/\s+/g, ' ');
    return (
      `**${reportLabel(report)}** · ${targets[index]} · ${time(report.createdAt, TimestampStyles.RelativeTime)}\n` +
      `👥 Signalé par ${plural(_count.entries, 'membre')}` +
      (reason ? `\n📝 ${truncate(noMaskedLinks(reason), 200)}` : '')
    );
  });
  const embed = new EmbedBuilder()
    .setColor(total > 0 ? Colors.warning : Colors.success)
    .setTitle('🚩 Signalements à traiter')
    .setDescription(
      lines.join('\n\n') ||
        '✅ Aucun pour le moment. Les membres en envoient avec `/report` ou par un clic droit sur un message.',
    );
  return pagedMessage(
    embed,
    pages,
    { module: REPORTS_MODULE, id: 'list', viewerId: member.id },
    total > 0 ? `${total} à traiter, les plus anciens d'abord` : undefined,
  );
}

export const reportPages = pageButton('list', ({ member }, page) => {
  // Un bouton n'hérite pas des permissions de la commande.
  if (!member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames(['ModerateMembers'])} pour lire les signalements.`,
    );
  }
  return listPage(member, page);
});

/** Change les réglages si demandé, et renvoie ce qui a changé. */
async function change({ guildId, member, options }: Interaction): Promise<string | undefined> {
  const subcommand = options.getSubcommand();
  if (subcommand === 'view') return undefined;
  if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames(['ManageGuild'])} pour régler les signalements. Demande à un administrateur.`,
    );
  }
  if (subcommand === 'disable') {
    await updateGuildConfig(guildId, { reportsChannel: null, reportsRole: null });
    return '✅ Signalements fermés. Ceux déjà reçus peuvent encore être traités.';
  }
  const channel = options.getChannel('channel', true, [ChannelType.GuildText]);
  const role = options.getRole('role');
  if (role?.id === guildId) {
    throw new UserError("@everyone ne peut pas être notifié ici. Choisis le rôle de l'équipe.");
  }
  const problem = await reportsProblem(channel);
  if (problem) throw new UserError(problem);
  await updateGuildConfig(guildId, {
    reportsChannel: channel.id,
    // Une option absente garde le réglage actuel.
    reportsRole: role?.id,
  });
  return `✅ Les signalements arriveront dans ${channel}.`;
}

async function settings(interaction: Interaction) {
  const { guild, guildId } = interaction;
  const done = await change(interaction);
  const { config } = await getGuildSettings(guildId);
  const channel = config.reportsChannel
    ? guild.channels.cache.get(config.reportsChannel)
    : undefined;
  const problem = channel ? await reportsProblem(channel) : null;
  const role = config.reportsRole ? guild.roles.cache.get(config.reportsRole) : undefined;
  const { me } = guild.members;
  const silent =
    role &&
    channel &&
    me &&
    !role.mentionable &&
    !channel.permissionsFor(me).has(PermissionFlagsBits.MentionEveryone)
      ? '\n⚠️ Ce rôle ne sera pas notifié. Dans Paramètres du serveur > Rôles, permets à tout le monde de le mentionner.'
      : '';
  return settingsMessage(
    '🚩 Signalements',
    [
      {
        name: "📣 Salon de l'équipe",
        value: channelSetting(
          guild,
          config.reportsChannel,
          'Aucun : les signalements sont fermés. Choisis-le avec `/reports settings`.',
          () => problem,
        ),
      },
      {
        name: '🔔 Rôle notifié',
        value: roleSetting(guild, config.reportsRole, 'Aucun', { given: false }) + silent,
      },
    ],
    {
      done,
      description:
        "Un membre signale un message par un clic droit (ou un appui long), puis Applications > Signaler à l'équipe. Pour signaler quelqu'un : `/report`.\n" +
        'Tous ceux qui voient le salon savent qui a signalé.',
    },
  );
}

export const reports: Command = {
  data: new SlashCommandBuilder()
    .setName('reports')
    .setDescription('Traite les signalements des membres et choisit leur salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription("Affiche les signalements à traiter, les plus anciens d'abord"),
    )
    .addSubcommand((sub) =>
      sub
        .setName('resolve')
        .setDescription('Marque un signalement comme traité et prévient ses auteurs')
        .addIntegerOption(numberOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('dismiss')
        .setDescription('Classe un signalement sans suite et prévient ses auteurs')
        .addIntegerOption(numberOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('settings')
        .setDescription("Ouvre les signalements et choisit le salon de l'équipe")
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription("Salon réservé à l'équipe, où ils arrivent")
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle à notifier à chaque nouveau signalement'),
        ),
    )
    .addSubcommand((sub) => sub.setName('disable').setDescription('Ferme les signalements'))
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Affiche les réglages des signalements'),
    ),

  async execute(interaction) {
    const { member, options } = interaction;
    const subcommand = options.getSubcommand();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (subcommand === 'list') {
      await interaction.editReply(await listPage(member, 0));
    } else if (subcommand === 'resolve' || subcommand === 'dismiss') {
      const number = options.getInteger('number', true);
      await answerDecision(interaction, { number }, subcommand);
    } else {
      await interaction.editReply(await settings(interaction));
    }
  },

  async autocomplete(interaction) {
    const { client, guildId, member, options } = interaction;
    const canSee = (channelId: string) => canSeeReports(member, channelId);
    const { reports: open } = await getOpenReports(guildId, canSee, 100, 0);
    const rows = open.map(({ number, targetId, entries: [first] }) => ({
      number,
      // Le cache seulement : Discord n'attend la liste que 3 secondes.
      text: [client.users.cache.get(targetId)?.username ?? targetId, first?.reason]
        .filter(Boolean)
        .join(' · '),
    }));
    await interaction.respond(numberChoices(rows, options.getFocused()));
  },
};
