import {
  EmbedBuilder,
  channelMention,
  roleMention,
  type APIEmbedField,
  type Guild,
  type GuildBasedChannel,
} from 'discord.js';

import { Colors } from './colors';
import { roleProblem } from './roles';

/**
 * Réponse commune à toutes les commandes de réglage : ce qui vient de changer, puis l'état complet.
 * `done` est vide quand la commande ne fait qu'afficher les réglages.
 * `description` accueille une liste : un champ est limité à 1024 caractères.
 */
export function settingsMessage(
  title: string,
  fields: APIEmbedField[],
  { done, footer, description }: { done?: string; footer?: string; description?: string } = {},
) {
  const embed = new EmbedBuilder().setColor(Colors.primary).setTitle(title).addFields(fields);
  if (description) embed.setDescription(description);
  if (footer) embed.setFooter({ text: footer });
  return { content: done, embeds: [embed], allowedMentions: { parse: [] } };
}

/**
 * Salon enregistré dans les réglages. Il a pu être supprimé, ou fermé au bot, depuis : le dire
 * ici, car la fonction s'arrête alors sans prévenir personne.
 * `none` décrit l'absence de réglage, `problem` ce qui empêche le bot de se servir du salon.
 */
export function channelSetting(
  guild: Guild,
  id: string | null,
  none: string,
  problem: (channel: GuildBasedChannel) => string | null = () => null,
): string {
  if (!id) return none;
  const channel = guild.channels.cache.get(id);
  if (!channel) return "⚠️ Ce salon n'existe plus. Choisis-en un autre.";
  const found = problem(channel);
  return channelMention(id) + (found ? `\n⚠️ ${found}` : '');
}

/** Rôle enregistré dans les réglages. `given` : le bot le donne lui-même aux membres. */
export function roleSetting(
  guild: Guild,
  id: string | null,
  none: string,
  { given }: { given: boolean },
): string {
  if (!id) return none;
  const role = guild.roles.cache.get(id);
  if (!role) return "⚠️ Ce rôle n'existe plus. Choisis-en un autre.";
  const found = given ? roleProblem(role) : null;
  return roleMention(id) + (found ? `\n⚠️ ${found}` : '');
}
