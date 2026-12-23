import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';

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
