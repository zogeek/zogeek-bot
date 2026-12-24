import {
  PermissionFlagsBits,
  roleMention,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type MessageMentionOptions,
} from 'discord.js';

import { UserError } from '../../core/errors';
import type { Announcement } from '../../generated/prisma/client';
import { assertCanSend } from '../../lib/channels';
import { permissionNames } from '../../lib/permissions';

/** Texte affiché : le rôle @everyone porte l'identifiant du serveur. */
export const mentionText = (guildId: string, roleId: string) =>
  roleId === guildId ? '@everyone' : roleMention(roleId);

/** Message publié. Seul le rôle choisi est notifié, même si le texte en cite d'autres. */
export function announcementMessage(guildId: string, roleId: string | null, content: string) {
  const allowedMentions: MessageMentionOptions = !roleId
    ? { parse: [] }
    : roleId === guildId
      ? { parse: ['everyone'] }
      : { roles: [roleId] };
  return {
    content: roleId ? `${mentionText(guildId, roleId)}\n${content}` : content,
    allowedMentions,
  };
}

/**
 * Prévient d'une mention écrite dans le texte : elle s'affiche, mais ne notifie personne. Dans un
 * formulaire, Discord ne propose rien : « @VIP » y reste souvent du texte simple.
 */
export function silentMentions(
  guild: Guild,
  { content, roleId }: Pick<Announcement, 'content' | 'roleId'>,
): string {
  // Tout le monde est déjà notifié.
  if (roleId === guild.id) return '';
  // Déjà notifié, au-dessus du texte : le citer aussi n'est pas un oubli.
  const chosen = roleId ? guild.roles.cache.get(roleId) : undefined;
  const text = chosen
    ? content.replaceAll(roleMention(chosen.id), '').replaceAll(`@${chosen.name}`, '')
    : content;
  const cited =
    /@everyone|@here|<@[!&]?\d+>/.test(text) ||
    guild.roles.cache.some(({ name }) => text.includes(`@${name}`));
  if (!cited) return '';
  return (
    '\n⚠️ Une mention écrite dans le texte ne notifie personne. ' +
    "Pour notifier un rôle, supprime l'annonce et recrée-la avec l'option `role`."
  );
}

/** Discord n'envoie aucune notification dans ce cas, sans le signaler. */
export function mentionProblem(channel: GuildBasedChannel, roleId: string | null): string | null {
  if (!roleId) return null;
  const { guild } = channel;
  const role = guild.roles.cache.get(roleId);
  if (!role) return "Le rôle à notifier n'existe plus : l'annonce partira sans lui.";
  const { me } = guild.members;
  if (!me || mayMention(guild, channel, me, roleId)) return null;
  return `Je ne peux pas notifier ${mentionText(guild.id, roleId)} : il me manque la permission ${permissionNames(['MentionEveryone'])}.`;
}

function mayMention(
  guild: Guild,
  channel: GuildBasedChannel,
  member: GuildMember,
  roleId: string,
): boolean {
  const mentionable = roleId !== guild.id && guild.roles.cache.get(roleId)?.mentionable;
  return (
    mentionable === true || channel.permissionsFor(member).has(PermissionFlagsBits.MentionEveryone)
  );
}

/**
 * Le bot ne doit pas donner plus de droits que le membre n'en a : il doit pouvoir écrire dans ce
 * salon et y mentionner ce rôle lui-même. Vérifie aussi que le bot le peut.
 */
export function assertCanAnnounce(
  member: GuildMember,
  channel: GuildBasedChannel,
  roleId: string | null,
): void {
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];
  if (!channel.permissionsFor(member).has(needed)) {
    throw new UserError(
      `Tu ne peux pas écrire dans ${channel}. Choisis un salon où tu peux envoyer des messages.`,
    );
  }
  assertCanSend(channel);
  // Supprimé depuis : l'annonce partira sans lui.
  if (!roleId || !member.guild.roles.cache.has(roleId)) return;
  if (!mayMention(member.guild, channel, member, roleId)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames(['MentionEveryone'])} dans ${channel} pour notifier ce rôle. Demande-la à un administrateur, ou choisis un autre rôle.`,
    );
  }
  const problem = mentionProblem(channel, roleId);
  if (problem)
    throw new UserError(
      `${problem} Un administrateur peut la donner à mon rôle. Sinon, prépare l'annonce sans ce rôle.`,
    );
}
