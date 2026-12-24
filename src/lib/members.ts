import { setTimeout as sleep } from 'node:timers/promises';

import {
  escapeMarkdown,
  userMention,
  type Client,
  type Collection,
  type Guild,
  type GuildMember,
} from 'discord.js';

import { UserError } from '../core/errors';
import { logger } from '../core/logger';

/** Discord n'attend une réponse que 3 secondes : au-delà, se contenter de mentions. */
const MAX_WAIT_MS = 1500;

/** Refuse un compte choisi dans une commande qui n'est pas, ou plus, sur le serveur. */
export function requireMember<T>(member: T | null): T {
  if (!member) {
    throw new UserError("Cette personne n'est pas sur ce serveur. Choisis un membre présent.");
  }
  return member;
}

/**
 * Tous les membres du serveur, ou `null` si Discord refuse : il n'accepte cette demande que toutes
 * les 30 secondes. Le cache ne suffit que s'il est au complet, et sans membre parti.
 */
export async function loadMembers(guild: Guild): Promise<Collection<string, GuildMember> | null> {
  if (guild.members.cache.size === guild.memberCount) return guild.members.cache;
  try {
    return await guild.members.fetch();
  } catch (error) {
    logger.warn({ err: error, guildId: guild.id }, 'Liste des membres non chargée');
    return null;
  }
}

/** Nom d'utilisateur, lisible même quand Discord ne sait plus afficher la mention. */
export const nameOf = ({ username }: { username: string }) => `**${escapeMarkdown(username)}**`;

/** Mention suivie du nom : Discord affiche souvent un membre parti comme un simple numéro. */
export async function describeMember(client: Client, userId: string): Promise<string> {
  try {
    return `${userMention(userId)} · ${nameOf(await client.users.fetch(userId))}`;
  } catch (error) {
    logger.debug({ err: error, userId }, 'Nom du membre introuvable');
    return userMention(userId);
  }
}

/**
 * Pour une liste : la mention d'un membre présent, « **zoe** (parti) » pour les autres, que Discord
 * afficherait comme un simple numéro. Si Discord tarde ou refuse, tous gardent leur mention.
 */
export async function memberLabels(
  guild: Guild,
  userIds: readonly string[],
): Promise<(userId: string) => string> {
  const gone = new Map<string, string>();
  const find = async () => {
    const unknown = [...new Set(userIds)].filter((id) => !guild.members.cache.has(id));
    if (unknown.length === 0) return;
    const present = await guild.members.fetch({ user: unknown, time: MAX_WAIT_MS });
    const absent = unknown.filter((id) => !present.has(id));
    await Promise.allSettled(
      absent.map(async (id) => {
        gone.set(id, `${nameOf(await guild.client.users.fetch(id))} (parti)`);
      }),
    );
  };
  await Promise.race([
    find().catch((error: unknown) => {
      logger.debug({ err: error, guildId: guild.id }, 'Membres partis non reconnus');
    }),
    sleep(MAX_WAIT_MS),
  ]);
  return (userId) => gone.get(userId) ?? userMention(userId);
}
