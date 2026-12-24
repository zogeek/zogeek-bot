import { DiscordAPIError, HTTPError, RESTJSONErrorCodes } from 'discord.js';

/** L'objet n'existe plus ou le bot n'y a plus accès : réessayer ne servirait à rien. */
export function isGone(error: unknown): boolean {
  return (
    error instanceof DiscordAPIError &&
    [
      RESTJSONErrorCodes.UnknownChannel,
      RESTJSONErrorCodes.UnknownGuild,
      RESTJSONErrorCodes.UnknownMember,
      RESTJSONErrorCodes.UnknownMessage,
      RESTJSONErrorCodes.UnknownUser,
      RESTJSONErrorCodes.MissingAccess,
      RESTJSONErrorCodes.MissingPermissions,
    ].includes(Number(error.code))
  );
}

export const hasCode = (error: unknown, codes: RESTJSONErrorCodes[]) =>
  error instanceof DiscordAPIError && codes.includes(Number(error.code));

const DISAPPEARED = [
  RESTJSONErrorCodes.UnknownChannel,
  RESTJSONErrorCodes.UnknownMessage,
  RESTJSONErrorCodes.UnknownMember,
  RESTJSONErrorCodes.UnknownRole,
];

/** Le bot n'a pas le droit d'agir : permission retirée, ou rôle placé trop bas. */
export function isForbidden(error: unknown): boolean {
  return hasCode(error, [RESTJSONErrorCodes.MissingAccess, RESTJSONErrorCodes.MissingPermissions]);
}

/**
 * Refus de Discord que le membre ou l'équipe peut comprendre, avec quoi faire ensuite. `null` pour
 * une autre erreur : c'est alors un défaut du bot. Les commandes vérifient déjà les cas courants ;
 * il reste ceux qui changent entre la vérification et l'action, ou que seul Discord connaît.
 */
export function explainDiscordError(error: unknown): string | null {
  if (isForbidden(error)) {
    return "Discord m'a refusé cette action : il me manque une permission, ou mon rôle est trop bas. Un administrateur peut le corriger dans Paramètres du serveur > Rôles, et dans les permissions du salon.";
  }
  if (hasCode(error, DISAPPEARED)) {
    return "Discord ne trouve plus le salon, le message, le membre ou le rôle concerné : il vient sans doute de disparaître. Vérifie qu'il existe encore, puis recommence.";
  }
  if (hasCode(error, [RESTJSONErrorCodes.MaximumNumberOfGuildChannelsReached])) {
    return "Ce serveur a atteint le nombre maximum de salons permis par Discord. L'équipe doit en supprimer avant de réessayer.";
  }
  if (hasCode(error, [RESTJSONErrorCodes.TwoFactorAuthenticationIsRequired])) {
    return "Ce serveur demande l'authentification à deux facteurs pour modérer, et le compte Discord qui possède le bot ne l'a pas activée. Préviens la personne qui gère le bot : elle doit l'activer dans Paramètres utilisateur > Mon compte.";
  }
  if (hasCode(error, [RESTJSONErrorCodes.MaximumNumberOfNonGuildMemberBansHasBeenExceeded])) {
    return "Ce serveur a atteint le nombre maximum de bannissements de personnes absentes permis par Discord. L'équipe doit en lever dans Paramètres du serveur > Bannissements avant de réessayer.";
  }
  if ((error instanceof DiscordAPIError || error instanceof HTTPError) && error.status >= 500) {
    return 'Discord a un problème en ce moment. Réessaie dans quelques minutes.';
  }
  return null;
}
