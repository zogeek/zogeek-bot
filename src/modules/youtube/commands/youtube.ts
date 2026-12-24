import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  bold,
  escapeMarkdown,
  time,
  type APIEmbedField,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildBasedChannel,
  type SlashCommandBooleanOption,
  type SlashCommandChannelOption,
  type SlashCommandRoleOption,
  type SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import type { YoutubeFollow } from '../../../generated/prisma/client';
import { assertCanSend, sendProblem } from '../../../lib/channels';
import { MINUTE_MS } from '../../../lib/duration';
import { noMaskedLinks, truncate } from '../../../lib/format';
import { matches } from '../../../lib/search';
import { channelSetting, problemFields, settingsMessage } from '../../../lib/settings';
import { variableList, variableWarning } from '../../../lib/template';
import { assertCanAnnounce, mentionProblem, mentionText } from '../../announcements/mention';
import { channelUrl, findChannel } from '../feed';
import { VARIABLES, readTemplate, videoText } from '../message';
import {
  MAX_FOLLOWS,
  addFollow,
  editFollow,
  getFollow,
  getFollows,
  removeFollow,
} from '../youtube.service';

type Interaction = ChatInputCommandInteraction<'cached'>;
interface Done {
  done: string;
  /** Chaîne dont montrer le message. */
  shown?: YoutubeFollow;
}

const CHANNEL_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement] as const;
const MAX_TEMPLATE = 500;
/** Trois passages manqués : au-delà, ce n'est plus un simple retard. */
const LATE_MS = 30 * MINUTE_MS;

const name = ({ title }: YoutubeFollow) => bold(noMaskedLinks(escapeMarkdown(truncate(title, 60))));

const accountOption = (option: SlashCommandStringOption) =>
  option
    .setName('account')
    .setDescription('La chaîne YouTube, à choisir dans la liste')
    .setRequired(true)
    .setAutocomplete(true);
const channelOption = (option: SlashCommandChannelOption) =>
  option
    .setName('channel')
    .setDescription('Le salon où annoncer les vidéos')
    .addChannelTypes(...CHANNEL_TYPES);
const roleOption = (option: SlashCommandRoleOption) =>
  option.setName('role').setDescription('Rôle à notifier à chaque vidéo');
const messageOption = (option: SlashCommandStringOption) =>
  option
    .setName('message')
    .setDescription(`Texte de l'annonce. Variables : ${variableList(VARIABLES)}`)
    .setMaxLength(MAX_TEMPLATE);
const shortsOption = (option: SlashCommandBooleanOption) =>
  option.setName('shorts').setDescription('Annoncer aussi les Shorts (oui au départ)');

function assertTarget(
  { member }: Interaction,
  channel: GuildBasedChannel,
  roleId: string | null,
): void {
  assertCanAnnounce(member, channel, roleId);
  // Sans elle, Discord n'affiche pas le lecteur sous le lien.
  assertCanSend(channel, ['EmbedLinks']);
}

async function add(interaction: Interaction): Promise<Done> {
  const { guildId, options, user } = interaction;
  const channel = options.getChannel('channel', true, [...CHANNEL_TYPES]);
  const roleId = options.getRole('role')?.id ?? null;
  const message = options.getString('message');
  const template = message ? readTemplate(message) : null;
  assertTarget(interaction, channel, roleId);

  const { youtubeId, ...feed } = await findChannel(options.getString('account', true));
  const row = await addFollow(
    {
      ...{ guildId, youtubeId, channelId: channel.id, roleId, template },
      shorts: options.getBoolean('shorts') ?? true,
      createdBy: user.id,
    },
    feed,
  );
  return {
    done:
      `✅ Les prochaines vidéos de ${name(row)} seront annoncées dans ${channel}. Celles déjà en ligne ne le seront pas.` +
      variableWarning(message, VARIABLES),
    shown: row,
  };
}

async function edit(interaction: Interaction): Promise<Done> {
  const { guild, guildId, options, user } = interaction;
  const newChannel = options.getChannel('channel', false, [...CHANNEL_TYPES]);
  const role = options.getRole('role');
  const silent = options.getBoolean('silent') ?? false;
  const message = options.getString('message');
  const shorts = options.getBoolean('shorts');
  if (!newChannel && !role && !silent && !message && shorts === null) {
    throw new UserError(
      'Il manque ce que tu veux changer. Ajoute `channel`, `role`, `silent`, `message` ou `shorts`.',
    );
  }
  if (role && silent) {
    throw new UserError(
      '`silent` retire le rôle notifié. Garde `role` ou `silent`, mais pas les deux.',
    );
  }
  const template = message ? readTemplate(message) : undefined;
  const row = await getFollow(guildId, options.getString('account', true));
  const channel = newChannel ?? guild.channels.cache.get(row.channelId);
  if (!channel) {
    throw new UserError(
      "Le salon de cette chaîne n'existe plus. Choisis-en un autre avec l'option `channel`.",
    );
  }
  assertTarget(interaction, channel, silent ? null : (role?.id ?? row.roleId));
  const updated = await editFollow(guildId, row.id, {
    createdBy: user.id,
    channelId: newChannel?.id,
    roleId: silent ? null : role?.id,
    template,
    shorts: shorts ?? undefined,
  });
  return {
    done: `✅ Réglages de ${name(updated)} enregistrés.` + variableWarning(message, VARIABLES),
    shown: updated,
  };
}

async function remove({ guildId, options }: Interaction): Promise<Done> {
  const row = await removeFollow(guildId, options.getString('account', true));
  return { done: `🗑️ Les vidéos de ${name(row)} ne seront plus annoncées.` };
}

async function run(interaction: Interaction): Promise<Done | undefined> {
  switch (interaction.options.getSubcommand()) {
    case 'add':
      return add(interaction);
    case 'edit':
      return edit(interaction);
    case 'remove':
      return remove(interaction);
    default:
      return undefined;
  }
}

function describe(guild: Guild, row: YoutubeFollow): string {
  const { channelId, roleId, shorts, checkedAt, youtubeId } = row;
  const channel = guild.channels.cache.get(channelId);
  const silent = channel && mentionProblem(channel, roleId);
  return [
    `📺 ${name(row)} · [voir](${channelUrl(youtubeId)})`,
    // Un salon fermé est expliqué une seule fois, sous la liste.
    `📍 ${channelSetting(guild, channelId, '', (found) => sendProblem(found) && 'Je ne peux pas y écrire.')}`,
    roleId && `🔔 ${mentionText(guild.id, roleId)}`,
    silent && `⚠️ ${silent}`,
    !shorts && '🎬 Sans les Shorts',
    Date.now() - checkedAt.getTime() > LATE_MS &&
      `⚠️ YouTube n'a pas répondu depuis ${time(checkedAt, TimestampStyles.RelativeTime)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Message tel qu'il sera publié, avec un titre inventé. */
function preview(guild: Guild, { template, title, roleId }: YoutubeFollow): APIEmbedField {
  const url = 'https://www.youtube.com/watch?v=…';
  const text = videoText(template, title, { title: 'Titre de la vidéo', url });
  return {
    name: '👀 Aperçu',
    value: truncate(roleId ? `${mentionText(guild.id, roleId)}\n${text}` : text, 1024),
  };
}

export const youtube: Command = {
  data: new SlashCommandBuilder()
    .setName('youtube')
    .setDescription('Annonce les nouvelles vidéos de chaînes YouTube')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription("Suit une chaîne YouTube et annonce ses vidéos dès qu'elles sortent")
        .addStringOption((option) =>
          option
            .setName('account')
            .setDescription('Adresse de la chaîne. Exemple : https://www.youtube.com/@nom')
            .setMaxLength(200)
            .setRequired(true),
        )
        .addChannelOption((option) => channelOption(option).setRequired(true))
        .addRoleOption(roleOption)
        .addStringOption(messageOption)
        .addBooleanOption(shortsOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('edit')
        .setDescription("Change le salon, le rôle ou le texte d'une chaîne suivie")
        .addStringOption(accountOption)
        .addChannelOption(channelOption)
        .addRoleOption(roleOption)
        .addBooleanOption((option) =>
          option.setName('silent').setDescription('Ne plus notifier de rôle'),
        )
        .addStringOption(messageOption)
        .addBooleanOption(shortsOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Arrête de suivre une chaîne YouTube')
        .addStringOption(accountOption),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Affiche les chaînes suivies')),

  async autocomplete(interaction) {
    const { guild, guildId, options } = interaction;
    const rows = await getFollows(guildId);
    const choices = rows.map(({ id, title, channelId, youtubeId }) => {
      const label = `${truncate(title, 50)} · #${guild.channels.cache.get(channelId)?.name ?? 'salon supprimé'}`;
      const twin = rows.some((row) => row.id !== id && row.title === title);
      // Deux chaînes du même nom : seul leur identifiant les distingue.
      return {
        name: twin ? `${youtubeId} · ${truncate(label, 70)}` : truncate(label, 100),
        value: id,
      };
    });
    await interaction.respond(
      choices.filter((choice) => matches(choice.name, options.getFocused())),
    );
  },

  async execute(interaction) {
    // Lire une page de YouTube peut dépasser 3 secondes.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await run(interaction);
    const { guild, guildId } = interaction;
    const rows = await getFollows(guildId);
    const problems = rows.flatMap(({ channelId }) => {
      const channel = guild.channels.cache.get(channelId);
      return (channel && sendProblem(channel)) ?? [];
    });
    await interaction.editReply(
      settingsMessage(
        '📺 Chaînes YouTube',
        [
          ...(result?.shown ? [preview(guild, result.shown)] : []),
          ...problemFields('⚠️ Salons fermés', problems),
        ],
        {
          done: result?.done,
          description:
            rows.map((row) => describe(guild, row)).join('\n\n') ||
            'Aucune chaîne suivie. Ajoutes-en une avec `/youtube add`.',
          footer: `${rows.length}/${MAX_FOLLOWS} · Vérifiées toutes les 10 minutes`,
        },
      ),
    );
  },
};
