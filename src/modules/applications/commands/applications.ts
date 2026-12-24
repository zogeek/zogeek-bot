import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  escapeMarkdown,
  roleMention,
  time,
  type ChatInputCommandInteraction,
  type GuildMember,
  type SlashCommandIntegerOption,
  type SlashCommandStringOption,
} from 'discord.js';

import { customId } from '../../../core/custom-id';
import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend, canSeeStaffPost } from '../../../lib/channels';
import { Colors } from '../../../lib/colors';
import { plural } from '../../../lib/format';
import { memberLabels } from '../../../lib/members';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { assertMemberHas } from '../../../lib/permissions';
import { assertMayDistribute, roleProblem } from '../../../lib/roles';
import { numberChoices } from '../../../lib/search';
import {
  channelSetting,
  notifiedRoleSetting,
  problemFields,
  settingsMessage,
} from '../../../lib/settings';
import { APPLICATIONS_MODULE, MAX_REASON, applicationLabel } from '../application.message';
import { getPending } from '../application.service';
import { accept, reject } from '../decision';
import { editForm, missingChannel } from '../edit-form';
import { MAX_FORMS, deleteForm, getForm, listForms, searchForms, setForm } from '../form.service';
import { applicationsProblem } from '../submit';

type Interaction = ChatInputCommandInteraction<'cached'>;

const PAGE_SIZE = 10;

const positionOption = (option: SlashCommandStringOption) =>
  option
    .setName('position')
    .setDescription('Le poste, à choisir dans la liste')
    .setRequired(true)
    .setMaxLength(100)
    .setAutocomplete(true);

const numberOption = (option: SlashCommandIntegerOption) =>
  option
    .setName('number')
    .setDescription('La candidature, à choisir dans la liste ou par son numéro')
    .setRequired(true)
    .setAutocomplete(true)
    .setMinValue(1)
    .setMaxValue(1_000_000);

async function listPage(member: GuildMember, page: number) {
  const { guild } = member;
  const { total, hidden, pages, applications } = await getPending(
    guild.id,
    (channelId) => canSeeStaffPost(member, channelId),
    PAGE_SIZE,
    page,
  );
  const label = await memberLabels(
    guild,
    applications.map(({ userId }) => userId),
  );
  const lines = applications.map(
    (application) =>
      `**${applicationLabel(application)}** · **${escapeMarkdown(application.position)}**\n` +
      `${label(application.userId)} · ${time(application.createdAt, TimestampStyles.RelativeTime)}`,
  );
  // `/applications view` les compte : sans ce rappel, elles sembleraient perdues.
  const elsewhere =
    hidden > 0
      ? `🔒 ${plural(hidden, 'candidature')} en attente dans un salon que tu ne vois pas. Demande à quelqu'un qui le voit d'y répondre.`
      : '';
  const none = elsewhere || '✅ Aucune pour le moment. Les membres en envoient avec `/apply`.';
  const embed = new EmbedBuilder()
    .setColor(total + hidden > 0 ? Colors.warning : Colors.success)
    .setTitle('📨 Candidatures en attente')
    .setDescription([...lines, lines.length > 0 ? elsewhere : none].filter(Boolean).join('\n\n'));
  return pagedMessage(
    embed,
    pages,
    { module: APPLICATIONS_MODULE, id: 'list', viewerId: member.id },
    total > 0 ? `${total} en attente, les plus anciennes d'abord` : undefined,
  );
}

export const applicationPages = pageButton('list', ({ member }, page) => {
  assertMemberHas(member, 'ManageGuild', 'pour lire les candidatures');
  return listPage(member, page);
});

/** Réglages complets, après ce qui vient de changer. */
async function overview({ guild, guildId }: Interaction, done?: string) {
  const [{ config }, forms] = await Promise.all([getGuildSettings(guildId), listForms(guildId)]);
  const channel = config.applicationsChannel
    ? guild.channels.cache.get(config.applicationsChannel)
    : undefined;
  const problem = channel ? await applicationsProblem(channel) : null;
  const problems = forms.flatMap(({ name, roleId }) => {
    if (!roleId) return [];
    const role = guild.roles.cache.get(roleId);
    const found = role
      ? roleProblem(role)
      : `Le rôle du poste **${escapeMarkdown(name)}** n'existe plus. Change-le avec \`/applications role\`.`;
    return found ? [`⚠️ ${found}`] : [];
  });
  const lines = forms.map(
    ({ name, open, questions, roleId, _count }) =>
      `${open ? '🟢' : '🔴'} **${escapeMarkdown(name)}** · ${open ? 'ouvert' : 'fermé'}\n` +
      `${plural(questions.length, 'question')} · ${plural(_count.applications, 'candidature')} en attente` +
      (roleId ? `\n🎭 Donne ${roleMention(roleId)}` : ''),
  );
  return settingsMessage(
    '📨 Candidatures',
    [
      {
        name: "📣 Salon de l'équipe",
        value: channelSetting(
          guild,
          config.applicationsChannel,
          'Aucun : personne ne peut candidater. Choisis-le avec `/applications settings`.',
          () => problem,
        ),
      },
      {
        name: '🔔 Rôle notifié',
        value: notifiedRoleSetting(guild, config.applicationsRole, channel),
      },
      ...problemFields('⚠️ Rôles à corriger', problems),
    ],
    {
      done,
      description: lines.join('\n\n') || 'Aucun poste. Ajoutes-en un avec `/applications create`.',
      footer: `${plural(forms.length, 'poste')} sur ${MAX_FORMS}`,
    },
  );
}

async function chooseChannel({ guildId, options }: Interaction): Promise<string> {
  const channel = options.getChannel('channel', true, [ChannelType.GuildText]);
  const role = options.getRole('role');
  if (role?.id === guildId) {
    throw new UserError("@everyone ne peut pas être notifié ici. Choisis le rôle de l'équipe.");
  }
  const problem = await applicationsProblem(channel);
  if (problem) throw new UserError(problem);
  await updateGuildConfig(guildId, {
    applicationsChannel: channel.id,
    // Une option absente garde le réglage actuel.
    applicationsRole: role?.id,
  });
  return `✅ Les candidatures arriveront dans ${channel}.`;
}

/** Change le poste choisi, et renvoie ce qui a changé. */
async function changeForm({ guildId, member, options }: Interaction): Promise<string> {
  const form = await getForm(guildId, options.getString('position', true));
  const name = `**${escapeMarkdown(form.name)}**`;
  switch (options.getSubcommand()) {
    case 'open':
      await setForm(form, { open: true });
      return `🟢 Candidatures ouvertes pour ${name}.`;
    case 'close':
      await setForm(form, { open: false });
      return `🔴 Candidatures fermées pour ${name}. Celles déjà reçues attendent toujours ta réponse.`;
    case 'role': {
      const role = options.getRole('role');
      if (role) assertMayDistribute(member, role);
      await setForm(form, { roleId: role?.id ?? null });
      return role
        ? `✅ Un candidat accepté pour ${name} recevra ${role}.`
        : `✅ Le poste ${name} ne donne plus de rôle.`;
    }
    default: {
      const pending = await deleteForm(form);
      return (
        `🗑️ Poste ${name} supprimé. Si tu avais envoyé son bouton dans un salon, supprime le message : il ne marche plus.` +
        (pending > 0
          ? ` ${plural(pending, 'candidature attend', 'candidatures attendent')} encore ta réponse. Une fois acceptée, elle ne donnera pas de rôle.`
          : '')
      );
    }
  }
}

/** Publie un bouton dans le salon actuel. Il suit le poste : fermé, il le dit à qui clique. */
async function sendPanel({ guildId, channel, options }: Interaction): Promise<string> {
  const { id, name, open } = await getForm(guildId, options.getString('position', true));
  if (!channel) throw new UserError('Lance cette commande dans un salon de texte.');
  assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
  await channel.send({
    embeds: [
      new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle(`📨 Candidature · ${escapeMarkdown(name)}`)
        .setDescription(
          options.getString('text') ??
            "Clique sur le bouton et réponds aux questions. Seule l'équipe lira tes réponses.",
        ),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(customId(APPLICATIONS_MODULE, 'apply', id))
          .setLabel('Candidater')
          .setEmoji('📨')
          .setStyle(ButtonStyle.Primary),
      ),
    ],
    allowedMentions: { parse: [] },
  });
  return (
    '✅ Bouton envoyé. Pour changer son texte, supprime son message et relance `/applications panel`.' +
    (await missingChannel(guildId)) +
    (open
      ? ''
      : '\n⚠️ Ce poste est fermé : le bouton refusera les candidats. Ouvre-le avec `/applications open`.')
  );
}

export const applications: Command = {
  data: new SlashCommandBuilder()
    .setName('applications')
    .setDescription('Prépare les postes, et répond aux candidatures des membres')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription("Affiche les candidatures en attente, les plus anciennes d'abord"),
    )
    .addSubcommand((sub) =>
      sub
        .setName('accept')
        .setDescription('Accepte une candidature, donne le rôle du poste et prévient le membre')
        .addIntegerOption(numberOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reject')
        .setDescription('Refuse une candidature et prévient le membre')
        .addIntegerOption(numberOption)
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Raison envoyée au candidat')
            .setMaxLength(MAX_REASON),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('settings')
        .setDescription("Choisit le salon de l'équipe où arrivent les candidatures")
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription("Salon réservé à l'équipe")
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle à notifier à chaque nouvelle candidature'),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('create').setDescription('Ouvre un formulaire pour ajouter un poste'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('edit')
        .setDescription("Modifie le nom ou les questions d'un poste")
        .addStringOption(positionOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('role')
        .setDescription('Choisit le rôle donné aux candidats acceptés')
        .addStringOption(positionOption)
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle à donner, vide pour ne plus en donner'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('open')
        .setDescription("Rouvre les candidatures d'un poste")
        .addStringOption(positionOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('close')
        .setDescription("Ferme les candidatures d'un poste, sans le supprimer")
        .addStringOption(positionOption),
    )
    .addSubcommand((sub) =>
      sub.setName('delete').setDescription('Supprime un poste').addStringOption(positionOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('panel')
        .setDescription('Envoie dans ce salon un bouton pour candidater')
        .addStringOption(positionOption)
        .addStringOption((option) =>
          option
            .setName('text')
            .setDescription('Texte sous le titre (une consigne simple par défaut)')
            .setMaxLength(1500),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Affiche les postes et les réglages'),
    ),

  async execute(interaction) {
    const { guildId, member, options } = interaction;
    const subcommand = options.getSubcommand();
    // Discord n'ouvre pas de formulaire après un `deferReply`.
    if (subcommand === 'create') {
      await interaction.showModal(editForm());
      return;
    }
    if (subcommand === 'edit') {
      await interaction.showModal(
        editForm(await getForm(guildId, options.getString('position', true))),
      );
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    switch (subcommand) {
      case 'list':
        await interaction.editReply(await listPage(member, 0));
        return;
      case 'accept':
        await accept(interaction, { number: options.getInteger('number', true) });
        return;
      case 'reject':
        await reject(
          interaction,
          { number: options.getInteger('number', true) },
          options.getString('reason'),
        );
        return;
      case 'panel':
        await interaction.editReply(await sendPanel(interaction));
        return;
      case 'view':
        await interaction.editReply(await overview(interaction));
        return;
      case 'settings':
        await interaction.editReply(await overview(interaction, await chooseChannel(interaction)));
        return;
      default:
        await interaction.editReply(await overview(interaction, await changeForm(interaction)));
    }
  },

  async autocomplete(interaction) {
    const { client, guildId, member, options } = interaction;
    const { name, value } = options.getFocused(true);
    if (name === 'position') {
      const names = await searchForms(guildId, value, false);
      await interaction.respond(names.map((found) => ({ name: found, value: found })));
      return;
    }
    const canSee = (channelId: string) => canSeeStaffPost(member, channelId);
    const { applications: pending } = await getPending(guildId, canSee, 100, 0);
    const rows = pending.map(({ number, userId, position }) => ({
      number,
      // Le cache seulement : Discord n'attend la liste que 3 secondes.
      text: `${client.users.cache.get(userId)?.username ?? userId} · ${position}`,
    }));
    await interaction.respond(numberChoices(rows, value));
  },
};
