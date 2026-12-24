import {
  ActionRowBuilder,
  ApplicationCommandOptionType,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type APIApplicationCommandOption,
  type AnySelectMenuInteraction,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { customId } from '../../../core/custom-id';
import { UserError } from '../../../core/errors';
import { getGuildSettings } from '../../../core/guild-settings';
import type { BotModule, Command, Component } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { matches } from '../../../lib/search';

/** Limite de Discord pour un menu. */
const MAX_CHOICES = 25;
const OVERVIEW = 'accueil';

/** Premiers pas proposés, si la commande est visible pour le membre. */
export const FIRST_STEPS: [command: string, text: string][] = [
  ['daily', 'reçois tes premiers coins'],
  ['shop', 'regarde ce que tu peux acheter'],
  ['rank', 'suis ton niveau'],
  ['reminder', 'programme un rappel'],
];
/** Mise en route du bot, pour ceux qui le règlent. */
export const SETUP_STEPS: [command: string, text: string][] = [
  ['config', 'choisis le salon du journal avec `/config logs`'],
  ['welcome', 'accueille les nouveaux avec `/welcome message`'],
  ['tickets', "installe l'aide avec `/tickets settings`, puis `/tickets panel`"],
  ['security', 'bloque le spam avec `/security filter`'],
  ['reports', 'reçois les signalements des membres avec `/reports settings`'],
  ['applications', 'recrute avec `/applications settings`, puis `/applications create`'],
  ['invitetracker', 'vois qui fait venir des membres avec `/invitetracker enable`'],
  ['counter', 'affiche le nombre de membres dans la liste des salons avec `/counter create`'],
  ['faqs', 'prépare tes réponses aux questions fréquentes avec `/faqs create`'],
  ['announce', 'programme une annonce avec `/announce create`'],
  ['youtube', 'annonce les nouvelles vidéos de tes chaînes avec `/youtube add`'],
  ['sticky', "garde un rappel en bas d'un salon avec `/sticky set`"],
  ['modules', 'coupe ce qui ne te sert pas avec `/modules disable`'],
];

type HelpInteraction =
  | ChatInputCommandInteraction<'cached'>
  | AutocompleteInteraction<'cached'>
  | AnySelectMenuInteraction<'cached'>;
interface VisibleModule {
  module: BotModule;
  commands: Command[];
}

/** Modules actifs, avec les seules commandes que le membre peut lancer. */
async function visibleModules(interaction: HelpInteraction): Promise<VisibleModule[]> {
  const { disabledModules } = await getGuildSettings(interaction.guildId);
  return [...interaction.client.registry.modules.values()]
    .filter((module) => module.core || !disabledModules.has(module.name))
    .map((module) => ({
      module,
      commands: (module.commands ?? []).filter(({ data }) => {
        const required = data.default_member_permissions;
        return !required || interaction.memberPermissions.has(BigInt(required));
      }),
    }))
    .filter(({ commands }) => commands.length > 0);
}

/** Une ligne par action : une commande à sous-commandes ne se lance pas seule. */
function describeCommand({ data }: Command): string[] {
  const { name, description, options = [] } = data.toJSON();
  const subcommands = options.filter(
    (option: APIApplicationCommandOption) =>
      option.type === ApplicationCommandOptionType.Subcommand,
  );
  if (subcommands.length === 0) return [`\`/${name}\` · ${description}`];
  return subcommands.map((sub) => `\`/${name} ${sub.name}\` · ${sub.description}`);
}

function overviewEmbed(visible: VisibleModule[]): EmbedBuilder {
  const available = new Set(
    visible.flatMap(({ commands }) => commands.map(({ data }) => data.name)),
  );
  const steps = (list: typeof FIRST_STEPS, line: (name: string, text: string) => string) =>
    list
      .filter(([name]) => available.has(name))
      .map(([name, text]) => line(name, text))
      .join('\n');

  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('📋 Aide')
    .setDescription(
      'Tape `/` dans un salon pour lancer une commande. Choisis un thème dans le menu pour voir ses commandes.\n\n' +
        visible
          .map(({ module }) => `${module.emoji} **${module.label}** · ${module.description}`)
          .join('\n'),
    );
  const first = steps(FIRST_STEPS, (name, text) => `\`/${name}\` : ${text}`);
  if (first) embed.addFields({ name: '🚀 Pour commencer', value: first });
  const setup = available.has('config') && steps(SETUP_STEPS, (_name, text) => `• ${text}`);
  if (setup) embed.addFields({ name: '🛠️ Pour installer le bot', value: setup });
  return embed;
}

function moduleEmbed({ module, commands }: VisibleModule): EmbedBuilder {
  const lines = (team: boolean) =>
    commands
      .filter(({ data }) => Boolean(data.default_member_permissions) === team)
      .flatMap(describeCommand);
  const actions = (module.messageActions ?? []).map(
    ({ data, description }) =>
      `**${data.name_localizations?.fr ?? data.name}** · ${description} (clic droit ou appui long sur un message, puis Applications)`,
  );
  const [everyone, team] = [[...lines(false), ...actions], lines(true)];
  const parts = [module.description];
  if (everyone.length > 0) parts.push(everyone.join('\n'));
  if (team.length > 0) parts.push(`**🔒 Pour l'équipe**\n${team.join('\n')}`);
  return new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle(`${module.emoji} ${module.label}`)
    .setDescription(parts.join('\n\n'));
}

/** Vue d'ensemble, ou détail du module `name`, avec le menu pour passer de l'une à l'autre. */
async function helpMessage(interaction: HelpInteraction, name: string) {
  const visible = await visibleModules(interaction);
  const found = visible.find(({ module }) => module.name === name);
  if (!found && name !== OVERVIEW) {
    throw new UserError(
      "Ce thème est inconnu, désactivé ou réservé à l'équipe. Lance `/help` pour voir les autres.",
    );
  }
  const menu = new StringSelectMenuBuilder()
    .setCustomId(customId('utility', 'help'))
    .setPlaceholder('Choisis un thème')
    .addOptions(
      { label: "Vue d'ensemble", value: OVERVIEW, emoji: '📋', default: !found },
      ...visible.slice(0, MAX_CHOICES - 1).map(({ module }) => ({
        label: module.label,
        value: module.name,
        emoji: module.emoji,
        default: module === found?.module,
      })),
    );
  return {
    embeds: [found ? moduleEmbed(found) : overviewEmbed(visible)],
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
  };
}

export const helpMenu: Component = {
  kind: 'select',
  id: 'help',
  async execute(interaction) {
    await interaction.update(await helpMessage(interaction, interaction.values[0] ?? OVERVIEW));
  },
};

export const help: Command = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Explique ce que fait le bot et par où commencer')
    .addStringOption((option) =>
      option
        .setName('module')
        .setDescription("Va droit aux commandes d'un thème, à choisir dans la liste")
        .setAutocomplete(true),
    ),

  async execute(interaction) {
    const name = interaction.options.getString('module') ?? OVERVIEW;
    await interaction.reply({
      ...(await helpMessage(interaction, name)),
      flags: MessageFlags.Ephemeral,
    });
  },

  async autocomplete(interaction) {
    const search = interaction.options.getFocused();
    await interaction.respond(
      (await visibleModules(interaction))
        .filter(({ module }) => matches(module.label, search))
        .slice(0, MAX_CHOICES)
        .map(({ module }) => ({ name: module.label, value: module.name })),
    );
  },
};
