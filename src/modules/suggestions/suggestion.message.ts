import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  userMention,
  type Guild,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { logger } from '../../core/logger';
import { SuggestionStatus, type Suggestion } from '../../generated/prisma/client';
import { Colors } from '../../lib/colors';
import { noMaskedLinks } from '../../lib/format';
import { LatestRunner } from '../../lib/latest-runner';
import { getWithVotes, type Votes } from './suggestion.service';

export const SUGGESTIONS_MODULE = 'suggestions';

const STATUS: Record<SuggestionStatus, { label: string; color: number }> = {
  PENDING: { label: '🗳️ Votes ouverts', color: Colors.primary },
  APPROVED: { label: '✅ Acceptée', color: Colors.success },
  REJECTED: { label: '❌ Refusée', color: Colors.danger },
};

export function suggestionMessage(suggestion: Suggestion, votes: Votes) {
  const { id, number, content, authorId, status, answer, decidedBy } = suggestion;
  const { label, color } = STATUS[status];
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`💡 Suggestion n°${number}`)
    // Un membre ne doit pas pouvoir cacher une adresse sous un autre texte au nom du bot.
    .setDescription(`${noMaskedLinks(content)}\n\n👤 Proposée par ${userMention(authorId)}`)
    .addFields({
      name: label,
      value: decidedBy
        ? `Par ${userMention(decidedBy)}${answer ? `\n📝 ${answer}` : ''}`
        : 'Donne ton avis avec les boutons.',
    });
  const button = (vote: 'up' | 'down', emoji: string, style: ButtonStyle) =>
    new ButtonBuilder()
      .setCustomId(customId(SUGGESTIONS_MODULE, vote, id))
      .setLabel(String(votes[vote]))
      .setEmoji(emoji)
      .setStyle(style)
      .setDisabled(status !== SuggestionStatus.PENDING);
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button('up', '👍', ButtonStyle.Success),
        button('down', '👎', ButtonStyle.Danger),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

const refreshes = new LatestRunner();

/**
 * Remet le message à jour depuis la base. Une mise à jour à la fois : sinon, un vieux total
 * arrivé en retard pourrait remplacer le bon, ou rouvrir les votes à l'écran.
 * Renvoie `false` si le message n'a pas pu être modifié.
 */
export async function refreshMessage(guild: Guild, id: string): Promise<boolean> {
  try {
    await refreshes.run(id, async () => {
      const current = await getWithVotes(id);
      if (!current?.suggestion.messageId) return;
      const { suggestion, votes } = current;
      const channel = guild.channels.cache.get(suggestion.channelId);
      if (!channel?.isTextBased()) throw new Error('Salon de la suggestion introuvable');
      await channel.messages.edit(
        current.suggestion.messageId,
        suggestionMessage(suggestion, votes),
      );
    });
    return true;
  } catch (error) {
    logger.warn({ err: error, guildId: guild.id, id }, 'Message de suggestion non mis à jour');
    return false;
  }
}
