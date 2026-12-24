import { EmbedBuilder, type APIEmbedField } from 'discord.js';

import { Colors } from './colors';

/**
 * Réponse commune à toutes les commandes de réglage : ce qui vient de changer, puis l'état complet.
 * `done` est vide quand la commande ne fait qu'afficher les réglages.
 */
export function settingsMessage(
  title: string,
  fields: APIEmbedField[],
  { done, footer }: { done?: string; footer?: string } = {},
) {
  const embed = new EmbedBuilder().setColor(Colors.primary).setTitle(title).addFields(fields);
  if (footer) embed.setFooter({ text: footer });
  return { content: done, embeds: [embed], allowedMentions: { parse: [] } };
}
