import { UserError } from '../core/errors';

/** Refuse un compte choisi dans une commande qui n'est pas, ou plus, sur le serveur. */
export function requireMember<T>(member: T | null): T {
  if (!member) {
    throw new UserError("Cette personne n'est pas sur ce serveur. Choisis un membre présent.");
  }
  return member;
}
