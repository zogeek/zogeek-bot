import {
  EmbedBuilder,
  PermissionFlagsBits,
  channelMention,
  roleMention,
  type APIEmbedField,
  type Guild,
  type GuildBasedChannel,
} from 'discord.js';

import { Colors } from './colors';
import { plural, truncate } from './format';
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

/** Problèmes détaillés : assez pour commencer, et ils tiennent dans un champ. */
const MAX_PROBLEMS = 3;
const MAX_FIELD = 1024;

/**
 * Sous une liste, ce qui bloque certaines de ses lignes : chaque raison une seule fois. Répétée à
 * chaque ligne, elle ferait dépasser la limite de Discord. Vide s'il n'y a pas de problème.
 */
export function problemFields(name: string, problems: readonly string[]): APIEmbedField[] {
  const unique = [...new Set(problems)];
  if (unique.length === 0) return [];
  const hidden = unique.length - MAX_PROBLEMS;
  const more =
    hidden > 0 ? `\n… et ${plural(hidden, 'autre')}, à voir une fois ceux-ci réglés.` : '';
  const shown = unique.slice(0, MAX_PROBLEMS).join('\n');
  return [{ name, value: truncate(shown, MAX_FIELD - more.length) + more }];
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

/** Rôle que le bot mentionne dans `channel`, avec un avertissement s'il ne sera pas notifié. */
export function notifiedRoleSetting(
  guild: Guild,
  id: string | null,
  channel: GuildBasedChannel | undefined,
): string {
  const shown = roleSetting(guild, id, 'Aucun', { given: false });
  const role = id ? guild.roles.cache.get(id) : undefined;
  const { me } = guild.members;
  const silent =
    role &&
    channel &&
    me &&
    !role.mentionable &&
    !channel.permissionsFor(me).has(PermissionFlagsBits.MentionEveryone);
  return silent
    ? `${shown}\n⚠️ Ce rôle ne sera pas notifié. Dans Paramètres du serveur > Rôles, permets à tout le monde de le mentionner.`
    : shown;
}
