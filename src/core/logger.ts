import pino from 'pino';

import { env } from '../config/env';

interface LoggedError {
  url?: unknown;
  requestBody?: unknown;
  aggregateErrors?: LoggedError[];
}

/**
 * Une erreur de discord.js contient la requête entière : le texte des messages, et dans l'URL
 * le jeton d'une interaction, qui permet de répondre à la place du bot pendant 15 minutes.
 */
function redact<T extends LoggedError>(error: T): T {
  delete error.requestBody;
  if (typeof error.url === 'string') {
    error.url = error.url.replace(/(\/(?:interactions|webhooks)\/\d+\/)[^/?]+/, '$1[masqué]');
  }
  error.aggregateErrors?.forEach(redact);
  return error;
}

export const serializers = {
  err: (error: unknown) =>
    error instanceof Error ? redact(pino.stdSerializers.err(error) as LoggedError) : error,
};

/** Texte lisible en développement, JSON en production. */
export const logger = pino({
  level: env.LOG_LEVEL,
  serializers,
  ...(env.NODE_ENV === 'development' && {
    transport: {
      target: 'pino-pretty',
      options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
    },
  }),
});
