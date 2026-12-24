import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  escapeMaskedLink,
  type ChatInputCommandInteraction,
  type Guild,
  type SlashCommandIntegerOption,
  type SlashCommandStringOption,
} from 'discord.js';

import { updateGuildConfig } from '../../../core/guild-settings';
import { logger } from '../../../core/logger';
import type { Command } from '../../../core/module';
import { SuggestionStatus, type Suggestion } from '../../../generated/prisma/client';
import { assertCanSend } from '../../../lib/channels';
import { Colors } from '../../../lib/colors';
import { isGone } from '../../../lib/discord-errors';
import { refreshMessage } from '../suggestion.message';
import { decide, deleteSuggestion, getPending, getSuggestion, reopen } from '../suggestion.service';

type Interaction = ChatInputCommandInteraction<'cached'>;

/** Dix suggestions doivent tenir dans les 4096 caractères d'un embed. */
const MAX_PREVIEW = 150;

const numberOption = (option: SlashCommandIntegerOption) =>
  option
    .setName('number')
    .setDescription('Numéro de la suggestion')
    .setRequired(true)
    .setMinValue(1)
    .setMaxValue(1_000_000);
const answerOption = (option: SlashCommandStringOption) =>
  option
    .setName('answer')
    .setDescription("Réponse affichée et envoyée à l'auteur")
    .setMaxLength(900);

/** Prévient l'auteur en privé. S'il refuse les messages privés, le message public suffit. */
async function notifyAuthor(guild: Guild, suggestion: Suggestion): Promise<void> {
  const approved = suggestion.status === SuggestionStatus.APPROVED;
  const lines = [
    `**Serveur :** ${guild.name}`,
    `**Suggestion :** ${escapeMaskedLink(suggestion.content)}`,
  ];
  if (suggestion.answer) lines.push(`**Réponse :** ${suggestion.answer}`);
  try {
    const author = await guild.members.fetch(suggestion.authorId);
    await author.send({
      embeds: [
        new EmbedBuilder()
          .setColor(approved ? Colors.success : Colors.danger)
          .setTitle(
            `${approved ? '✅' : '❌'} Ta suggestion n°${suggestion.number} est ${approved ? 'acceptée' : 'refusée'}`,
          )
          .setDescription(lines.join('\n')),
      ],
    });
  } catch (error) {
    logger.debug({ err: error }, 'Auteur de la suggestion non prévenu');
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

async function list(guildId: string): Promise<EmbedBuilder> {
  const { total, suggestions } = await getPending(guildId);
  const lines = suggestions.map(({ number, content, up, down, channelId, messageId }) => {
    const text = content.length > MAX_PREVIEW ? `${content.slice(0, MAX_PREVIEW)}…` : content;
    const link = `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
    return `**[n°${number}](${link})** · 👍 ${up} · 👎 ${down}\n${escapeMaskedLink(text)}`;
  });
  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('💡 Suggestions en attente')
    .setDescription(lines.join('\n\n') || 'Aucune pour le moment.');
  if (total > lines.length) {
    embed.setFooter({ text: `${lines.length} mieux notées sur ${total}` });
  }
  return embed;
}

async function run(interaction: Interaction): Promise<string> {
  const { guild, guildId, options, user } = interaction;
  const subcommand = options.getSubcommand();
  if (subcommand === 'settings') {
    const channel = options.getChannel('channel', false, [ChannelType.GuildText]);
    if (channel) assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
    await updateGuildConfig(guildId, { suggestionsChannel: channel?.id ?? null });
    return channel
      ? `✅ Les suggestions arriveront dans ${channel}. Les membres utilisent \`/suggest\`.`
      : '✅ Les nouvelles suggestions sont fermées.';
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
  if (subcommand !== 'reopen') await notifyAuthor(guild, suggestion);
  return shown
    ? result
    : `${result}\n⚠️ Je n'ai pas pu modifier son message : il a peut-être été supprimé.`;
}

export const suggestions: Command = {
  data: new SlashCommandBuilder()
    .setName('suggestions')
    .setDescription('Gère les suggestions des membres')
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
      sub.setName('list').setDescription('Affiche les suggestions en attente les mieux notées'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('approve')
        .setDescription('Accepte une suggestion')
        .addIntegerOption(numberOption)
        .addStringOption(answerOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reject')
        .setDescription('Refuse une suggestion')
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
      await interaction.editReply({ embeds: [await list(interaction.guildId)] });
    } else {
      await interaction.editReply(await run(interaction));
    }
  },
};
