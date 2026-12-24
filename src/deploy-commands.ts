import { REST, Routes } from 'discord.js';

import { env } from './config/env';
import { logger } from './core/logger';
import { Registry } from './core/registry';
import { modules } from './modules';

/** Sans option : serveur GUILD_ID, instantané. Avec --global : tous les serveurs. */
async function main(): Promise<void> {
  const global = process.argv.includes('--global');
  const registry = new Registry(modules);
  // Discord remplace toute la liste : ce qui manque ici disparaît du serveur.
  const body = [...registry.commandsPayload(), ...registry.messageActionsPayload()];
  const rest = new REST().setToken(env.DISCORD_TOKEN);

  if (global) {
    await rest.put(Routes.applicationCommands(env.CLIENT_ID), { body });
    // Sinon chaque commande apparaîtrait en double sur le serveur de développement.
    if (env.GUILD_ID) {
      await rest.put(Routes.applicationGuildCommands(env.CLIENT_ID, env.GUILD_ID), { body: [] });
    }
  } else {
    if (!env.GUILD_ID) throw new Error('GUILD_ID est requis (ou utilise npm run deploy:global)');
    await rest.put(Routes.applicationGuildCommands(env.CLIENT_ID, env.GUILD_ID), { body });
  }
  logger.info(`${body.length} commandes déployées (${global ? 'global' : 'serveur GUILD_ID'})`);
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Déploiement impossible');
  process.exitCode = 1;
});
