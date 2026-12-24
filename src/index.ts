import { createBot } from './core/bot';
import { logger } from './core/logger';
import { modules } from './modules';

const SHUTDOWN_TIMEOUT_MS = 10_000;

// Redémarrer rend la panne visible, et suffit une fois le token ou les intents corrigés.
const bot = createBot(modules, () => shutdown('connexion refusée par Discord', 1));
let stopping = false;

function shutdown(reason: string, exitCode: number): void {
  if (stopping) return;
  stopping = true;
  logger.info({ reason }, 'Arrêt du bot...');

  setTimeout(() => {
    logger.error('Arrêt trop long, sortie forcée');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  bot
    .stop()
    .catch((error: unknown) => logger.error({ err: error }, "Erreur pendant l'arrêt"))
    .finally(() => process.exit(exitCode));
}

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('unhandledRejection', (error) => {
  logger.error({ err: error }, 'Promesse rejetée sans gestion');
});
process.on('uncaughtException', (error) => {
  // L'état du processus n'est plus fiable : redémarrer proprement.
  logger.fatal({ err: error }, 'Exception non gérée');
  shutdown('uncaughtException', 1);
});

bot.start().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Démarrage impossible');
  shutdown('échec du démarrage', 1);
});
