import { RESTJSONErrorCodes, type Guild, type GuildMember } from 'discord.js';

import { UserError } from '../../core/errors';
import { hasCode } from '../../lib/discord-errors';
import { countNotes } from './note.service';

/** Le membre concerné, ou `null` s'il n'est pas sur le serveur. */
async function findMember(guild: Guild, userId: string): Promise<GuildMember | null> {
  try {
    return await guild.members.fetch(userId);
  } catch (error) {
    if (hasCode(error, [RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser]))
      return null;
    // Rang inconnu : ne rien montrer plutôt que de dévoiler les notes d'un supérieur.
    throw error;
  }
}

/**
 * Pourquoi ce modérateur n'a pas accès aux notes sur ce membre, ou `null`. Une note sur un membre
 * de l'équipe n'est lisible ni par lui, ni par ceux de son rang ou en dessous.
 */
async function noteProblem(
  guild: Guild,
  viewer: GuildMember,
  targetId: string,
): Promise<string | null> {
  if (viewer.id === guild.ownerId) return null;
  if (viewer.id === targetId) {
    return "Tu n'as pas accès aux notes qui te concernent. Demande à quelqu'un de plus haut placé.";
  }
  const target = await findMember(guild, targetId);
  if (!target) return null;
  if (
    targetId === guild.ownerId ||
    viewer.roles.highest.comparePositionTo(target.roles.highest) <= 0
  ) {
    return "Ce membre a un rôle égal ou supérieur au tien : tu n'as pas accès à ses notes. Demande à quelqu'un de plus haut placé.";
  }
  return null;
}

export async function assertNoteAccess(
  guild: Guild,
  viewer: GuildMember,
  targetId: string,
): Promise<void> {
  const problem = await noteProblem(guild, viewer, targetId);
  if (problem) throw new UserError(problem);
}

/** Nombre de notes à annoncer à ce modérateur : 0 s'il n'y a pas accès. */
export async function countReadableNotes(
  guild: Guild,
  viewer: GuildMember,
  targetId: string,
): Promise<number> {
  const total = await countNotes(guild.id, targetId);
  if (total === 0) return 0;
  // Un doute sur le rang ne doit pas empêcher de lire les sanctions.
  const problem = await noteProblem(guild, viewer, targetId).catch(() => 'rang inconnu');
  return problem ? 0 : total;
}
