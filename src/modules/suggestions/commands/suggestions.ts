import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Guild,
  type SlashCommandIntegerOption,
  type SlashCommandStringOption,
} from 'discord.js';

import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import { logger } from '../../../core/logger';
import type { Command } from '../../../core/module';
import { SuggestionStatus, type Suggestion } from '../../../generated/prisma/client';
import { assertCanSend, sendProblem } from '../../../lib/channels';
import { Colors } from '../../../lib/colors';
import { isGone } from '../../../lib/discord-errors';
import { noMaskedLinks, quoteNextLines, truncate } from '../../../lib/format';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { sendPrivate } from '../../../lib/private-message';
import { numberChoices } from '../../../lib/search';
import { channelSetting } from '../../../lib/settings';
import { SUGGESTIONS_MODULE, refreshMessage } from '../suggestion.message';
import {
  decide,
  deleteSuggestion,
  getChoices,
  getPending,
  getSuggestion,
  reopen,
} from '../suggestion.service';

type Interaction = ChatInputCommandInteraction<'cached'>;

const PAGE_SIZE = 5;
const MAX_PREVIEW = 300;

const numberOption = (option: SlashCommandIntegerOption) =>
  option
    .setName('number')
    .setDescription('La suggestion, à choisir dans la liste ou par son numéro')
    .setRequired(true)
    .setAutocomplete(true)
    .setMinValue(1)
    .setMaxValue(1_000_000);
const answerOption = (option: SlashCommandStringOption) =>
  option
    .setName('answer')
    .setDescription("Réponse affichée et envoyée à l'auteur")
    .setMaxLength(900);

/** Prévient l'auteur en privé. Renvoie `false` s'il est parti ou refuse les messages privés. */
async function notifyAuthor(guild: Guild, suggestion: Suggestion): Promise<boolean> {
  const approved = suggestion.status === SuggestionStatus.APPROVED;
  const lines = [
    `**Serveur :** ${guild.name}`,
    `**Suggestion :** ${noMaskedLinks(suggestion.content)}`,
  ];
  if (suggestion.answer) lines.push(`**Réponse :** ${suggestion.answer}`);
  try {
    const author = await guild.members.fetch(suggestion.authorId);
    const message = await sendPrivate(author, {
      embeds: [
        new EmbedBuilder()
          .setColor(approved ? Colors.success : Colors.danger)
          .setTitle(
            `${approved ? '✅' : '❌'} Ta suggestion n°${suggestion.number} est ${approved ? 'acceptée' : 'refusée'}`,
          )
          .setDescription(lines.join('\n')),
      ],
    });
    return message !== null;
  } catch (error) {
    logger.debug({ err: error }, 'Auteur de la suggestion introuvable');
    return false;
  }
}

async function removeMessage(guild: Guild, suggestion: Suggestion): Promise<void> {
  const channel = guild.channels.cache.get(suggestion.channelId);
  if (!suggestion.messageId || !channel?.isTextBased()) return;
  try {
    await channel.messages.delete(suggestion.messageId);
  } catch (error) {
    if (!isGone(error)) throw error;
  }
}

async function listPage(guild: Guild, viewerId: string, page: number) {
  const guildId = guild.id;
  const { config } = await getGuildSettings(guildId);
  const { total, pages, suggestions } = await getPending(guildId, PAGE_SIZE, page);
  const lines = suggestions.map(({ number, content, up, down, channelId, messageId }) => {
    const link = `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
    return `**[n°${number}](${link})** · 👍 ${up} · 👎 ${down}\n${quoteNextLines(noMaskedLinks(truncate(content, MAX_PREVIEW)))}`;
  });
  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('💡 Suggestions en attente')
    .setDescription(
      lines.join('\n\n') || 'Aucune pour le moment. Les membres en proposent avec `/suggest`.',
    )
    .addFields({
      name: '📣 Salon des suggestions',
      value: channelSetting(
        guild,
        config.suggestionsChannel,
        'Aucun : les suggestions sont fermées. Choisis-le avec `/suggestions settings`.',
        (channel) => sendProblem(channel, [PermissionFlagsBits.EmbedLinks]),
      ),
    });
  return pagedMessage(
    embed,
    pages,
    { module: SUGGESTIONS_MODULE, id: 'list', viewerId },
    total > 0 ? `${total} en attente, les mieux notées d'abord` : undefined,
  );
}

/** Pas de permission à vérifier : ces suggestions sont déjà publiées dans leur salon. */
export const suggestionPages = pageButton('list', ({ guild, user }, page) =>
  listPage(guild, user.id, page),
);

async function run(interaction: Interaction): Promise<string> {
  const { guild, guildId, options, user } = interaction;
  const subcommand = options.getSubcommand();
  if (subcommand === 'settings') {
    const channel = options.getChannel('channel', false, [ChannelType.GuildText]);
    if (channel) assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
    await updateGuildConfig(guildId, { suggestionsChannel: channel?.id ?? null });
    return channel
      ? `✅ Les suggestions arriveront dans ${channel}. Les membres utilisent \`/suggest\`.`
      : '✅ Suggestions fermées. Pour les rouvrir, choisis un salon avec `/suggestions settings`.';
  }

  const number = options.getInteger('number', true);
  if (subcommand === 'delete') {
    const suggestion = await getSuggestion(guildId, number);
    await deleteSuggestion(suggestion, () => removeMessage(guild, suggestion));
    return `🗑️ Suggestion n°${number} supprimée.`;
  }

  let result: string;
  let suggestion: Suggestion;
  if (subcommand === 'reopen') {
    suggestion = await reopen(guildId, number);
    result = `🗳️ Les votes de la suggestion n°${number} sont rouverts.`;
  } else {
    const approved = subcommand === 'approve';
    suggestion = await decide(guildId, number, {
      status: approved ? SuggestionStatus.APPROVED : SuggestionStatus.REJECTED,
      decidedBy: user.id,
      answer: options.getString('answer'),
    });
    result = `${approved ? '✅' : '❌'} Suggestion n°${number} ${approved ? 'acceptée' : 'refusée'}.`;
  }
  const shown = await refreshMessage(guild, suggestion.id);
  if (!shown) {
    result += "\n⚠️ Je n'ai pas pu modifier son message : il a peut-être été supprimé.";
  }
  if (subcommand !== 'reopen' && !(await notifyAuthor(guild, suggestion))) {
    result +=
      "\nℹ️ Je n'ai pas pu prévenir son auteur en privé : il est parti ou a fermé ses messages.";
  }
  return result;
}

export const suggestions: Command = {
  data: new SlashCommandBuilder()
    .setName('suggestions')
    .setDescription('Répond aux suggestions des membres et choisit leur salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('settings')
        .setDescription('Choisit le salon des suggestions')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Laisse vide pour fermer les suggestions')
            .addChannelTypes(ChannelType.GuildText),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription("Affiche les suggestions en attente, les mieux notées d'abord"),
    )
    .addSubcommand((sub) =>
      sub
        .setName('approve')
        .setDescription('Accepte une suggestion et prévient son auteur')
        .addIntegerOption(numberOption)
        .addStringOption(answerOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reject')
        .setDescription('Refuse une suggestion et prévient son auteur')
        .addIntegerOption(numberOption)
        .addStringOption(answerOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reopen')
        .setDescription('Annule la décision et rouvre les votes')
        .addIntegerOption(numberOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Supprime une suggestion, son message et ses votes')
        .addIntegerOption(numberOption),
    ),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (interaction.options.getSubcommand() === 'list') {
      await interaction.editReply(await listPage(interaction.guild, interaction.user.id, 0));
    } else {
      await interaction.editReply(await run(interaction));
    }
  },

  async autocomplete(interaction) {
    const { guildId, options } = interaction;
    const subcommand = options.getSubcommand();
    // Seulement celles que la sous-commande accepte.
    const status =
      subcommand === 'delete'
        ? undefined
        : subcommand === 'reopen'
          ? { not: SuggestionStatus.PENDING }
          : SuggestionStatus.PENDING;
    const rows = await getChoices(guildId, status);
    await interaction.respond(
      numberChoices(
        rows.map(({ number, content }) => ({ number, text: content })),
        options.getFocused(),
      ),
    );
  },
};
