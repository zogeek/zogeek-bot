import { setTimeout as sleep } from 'node:timers/promises';

import {
  ChannelType,
  DiscordAPIError,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  SlashCommandBuilder,
  channelMention,
  type ChatInputCommandInteraction,
  type Guild,
  type SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { CounterType, type Counter } from '../../../generated/prisma/client';
import { truncate } from '../../../lib/format';
import { matches } from '../../../lib/search';
import { settingsMessage } from '../../../lib/settings';
import { variableWarning } from '../../../lib/template';
import {
  LABELS,
  VARIABLES,
  countAll,
  counterName,
  defaultTemplate,
  describeCounter,
} from '../count';
import { assertCanCreate, counterProblem, createCounterChannel } from '../counter.channel';
import {
  MAX_COUNTERS,
  createCounter,
  deleteCounter,
  getCounters,
  renameCounter,
} from '../counter.service';
import { refreshCounters } from '../refresh';

type Interaction = ChatInputCommandInteraction<'cached'>;

const MAX_TEMPLATE = 80;
/** Au-delà, répondre sans attendre : Discord retarde un salon renommé trop souvent. */
const MAX_WAIT_MS = 5_000;

const counterOption = (option: SlashCommandStringOption) =>
  option
    .setName('counter')
    .setDescription('Le compteur concerné')
    .setRequired(true)
    .setAutocomplete(true);

const nameOption = (option: SlashCommandStringOption) =>
  option
    .setName('name')
    .setDescription('Nom du salon, par exemple « Membres : {nombre} »')
    .setMaxLength(MAX_TEMPLATE);

/** Sans `{nombre}`, le salon garderait toujours le même nom. */
function readTemplate(text: string): string {
  if (!text.includes('{nombre}')) {
    throw new UserError(
      'Écris `{nombre}` là où le nombre doit apparaître, par exemple `Membres : {nombre}`.',
    );
  }
  return text.replace(/\s+/g, ' ').trim();
}

async function create(interaction: Interaction): Promise<string> {
  const { guild, guildId, options, user } = interaction;
  const type = options.getString('type', true) as CounterType;
  const role = options.getRole('role');
  const category = options.getChannel('category', false, [ChannelType.GuildCategory]);
  const name = options.getString('name');

  if (type === CounterType.ROLE && !role) {
    throw new UserError("Choisis le rôle à compter avec l'option `role`.");
  }
  if (type !== CounterType.ROLE && role) {
    throw new UserError(
      `L'option \`role\` ne sert qu'avec le type « ${LABELS.ROLE} ». Choisis ce type, ou retire le rôle.`,
    );
  }
  if (role?.id === guildId) {
    throw new UserError(`Tout le monde a ce rôle. Choisis plutôt le type « ${LABELS.MEMBERS} ».`);
  }
  const template = name ? readTemplate(name) : defaultTemplate(type, role?.name);
  const roleId = role?.id ?? null;
  assertCanCreate(guild, category);

  const count = (await countAll(guild, [{ type, roleId }]))({ type, roleId });
  if (count === null) {
    throw new UserError(
      'Discord ne me donne pas la liste des membres pour le moment. Réessaie dans une minute.',
    );
  }
  const { channelId } = await createCounter({
    guildId,
    type,
    roleId,
    template,
    channelExists: (id) => guild.channels.cache.has(id),
    createChannel: () =>
      createCounterChannel(guild, {
        name: counterName(template, count),
        category,
        reason: `Compteur demandé par ${user.tag}`,
      }),
  });
  return (
    `✅ Compteur créé : ${channelMention(channelId)}. Déplace-le où tu veux dans la liste des salons.` +
    variableWarning(name, VARIABLES)
  );
}

async function rename({ guild, guildId, options }: Interaction): Promise<string> {
  const channelId = options.getString('counter', true);
  const name = options.getString('name', true);
  await renameCounter(guildId, channelId, readTemplate(name));
  await Promise.race([refreshCounters(guild), sleep(MAX_WAIT_MS)]);
  return (
    `✅ Nom enregistré pour ${channelMention(channelId)}. S'il n'a pas encore changé, il changera dans les 20 minutes : Discord limite les changements de nom.` +
    variableWarning(name, VARIABLES)
  );
}

async function remove({ guild, guildId, options, user }: Interaction): Promise<string> {
  const channelId = options.getString('counter', true);
  await deleteCounter(guildId, channelId, async () => {
    try {
      await guild.channels.cache.get(channelId)?.delete(`Compteur supprimé par ${user.tag}`);
    } catch (error) {
      const gone =
        error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownChannel;
      if (!gone) throw error;
    }
  });
  return '🗑️ Compteur supprimé, avec son salon.';
}

function describeLine(guild: Guild, counter: Counter): string {
  const { channelId, roleId } = counter;
  const line = `• ${channelMention(channelId)} · ${describeCounter(counter)}`;
  const channel = guild.channels.cache.get(channelId);
  if (!channel) return `${line}\n⚠️ Ce salon n'existe plus. Le compteur va être oublié.`;
  if (roleId && !guild.roles.cache.has(roleId)) {
    return `${line}\n⚠️ Ce rôle n'existe plus. Supprime le compteur avec \`/counter delete\`.`;
  }
  const problem = counterProblem(channel);
  return problem ? `${line}\n⚠️ ${problem}` : line;
}

async function run(interaction: Interaction): Promise<string | undefined> {
  switch (interaction.options.getSubcommand()) {
    case 'create':
      return create(interaction);
    case 'rename':
      return rename(interaction);
    case 'delete':
      return remove(interaction);
    default:
      return undefined;
  }
}

export const counter: Command = {
  data: new SlashCommandBuilder()
    .setName('counter')
    .setDescription('Gère les salons qui affichent un nombre tenu à jour')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Crée un salon qui affiche un nombre')
        .addStringOption((option) =>
          option
            .setName('type')
            .setDescription('Ce qui est compté')
            .setRequired(true)
            .addChoices(
              Object.values(CounterType).map((value) => ({ name: LABELS[value], value })),
            ),
        )
        .addStringOption(nameOption)
        .addRoleOption((option) =>
          option.setName('role').setDescription(`Le rôle à compter, pour « ${LABELS.ROLE} »`),
        )
        .addChannelOption((option) =>
          option
            .setName('category')
            .setDescription('Où ranger le salon. Ceux qui la voient verront le compteur')
            .addChannelTypes(ChannelType.GuildCategory),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('rename')
        .setDescription("Change le nom d'un compteur")
        .addStringOption(counterOption)
        .addStringOption((option) => nameOption(option).setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Supprime un compteur et son salon')
        .addStringOption(counterOption),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Affiche les compteurs du serveur')),

  async autocomplete(interaction) {
    const { guild, guildId, options } = interaction;
    const search = options.getFocused();
    const choices = (await getCounters(guildId)).map(({ channelId, type, template }) => ({
      // Le type distingue deux compteurs du même nom.
      name: truncate(
        `${guild.channels.cache.get(channelId)?.name ?? template} · ${LABELS[type]}`,
        100,
      ),
      value: channelId,
    }));
    await interaction.respond(choices.filter(({ name }) => matches(name, search)).slice(0, 25));
  },

  async execute(interaction) {
    // Charger les membres ou renommer un salon peut dépasser 3 secondes.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const done = await run(interaction);
    const { guild, guildId } = interaction;
    const counters = await getCounters(guildId);
    await interaction.editReply(
      settingsMessage('🔢 Compteurs', [], {
        done,
        description:
          counters.map((row) => describeLine(guild, row)).join('\n') ||
          'Aucun compteur. Crées-en un avec `/counter create`.',
        footer: `${counters.length}/${MAX_COUNTERS} · Mis à jour toutes les 10 minutes`,
      }),
    );
  },
};
