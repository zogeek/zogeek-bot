import { ActivityType, Client, Events, GatewayCloseCodes } from 'discord.js';

import { env } from '../config/env';
import { prisma } from '../database/client';
import { registerModuleEvents } from './events';
import { createInteractionHandler } from './interactions';
import { logger } from './logger';
import type { BotModule } from './module';
import { Registry } from './registry';
import { Scheduler } from './scheduler';

declare module 'discord.js' {
  interface Client {
    registry: Registry;
  }
}

export interface Bot {
  start(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * `onDisconnect` est appelé si Discord coupe la connexion pour de bon (token changé, intent
 * désactivé). Discord.js n'essaie alors plus de se reconnecter et ne lève aucune erreur.
 */
export function createBot(modules: BotModule[], onDisconnect: () => void = () => {}): Bot {
  const registry = new Registry(modules);
  const client = new Client({
    intents: registry.intents(),
    partials: registry.partials(),
    // Ici et non au démarrage : Discord l'oublie à chaque nouvelle session.
    presence: {
      activities: [{ name: '/help | zogeek.fr', type: ActivityType.Playing }],
      status: 'online',
    },
    // Par défaut, aucun message du bot ne peut mentionner @everyone ou un rôle.
    allowedMentions: { parse: ['users'], repliedUser: true },
  });
  client.registry = registry;
  let scheduler: Scheduler | undefined;

  let stopping = false;
  const running = new Set<Promise<void>>();
  /** Retient ce qui est en cours, pour que `stop` l'attende. Ces actions ne lèvent jamais d'erreur. */
  const run = (action: () => Promise<void>): void => {
    if (stopping) return;
    const execution: Promise<void> = action().finally(() => running.delete(execution));
    running.add(execution);
  };

  const handleInteraction = createInteractionHandler(registry);
  client.on(Events.InteractionCreate, (interaction) => run(() => handleInteraction(interaction)));
  for (const module of modules) registerModuleEvents(client, module, run);

  client.on(Events.Error, (error) => logger.error({ err: error }, 'Erreur du client Discord'));
  client.on(Events.Warn, (message) => logger.warn(message));
  client.on(Events.ShardError, (error) => logger.error({ err: error }, 'Erreur de connexion'));
  client.on(Events.ShardDisconnect, ({ code }) => {
    logger.fatal(
      { code, reason: GatewayCloseCodes[code] },
      'Discord refuse la connexion : vérifie le token et les intents dans le portail développeur',
    );
    onDisconnect();
  });

  client.once(Events.ClientReady, (ready) => {
    logger.info(
      { guilds: ready.guilds.cache.size, commands: registry.commands.size },
      `Connecté en tant que ${ready.user.tag}`,
    );
    scheduler = new Scheduler(
      ready,
      registry.tasks,
      modules.flatMap((module) => module.jobs ?? []),
    );
    scheduler.start();
  });

  return {
    async start() {
      // Échouer tout de suite si la base est injoignable ou pas à jour.
      // Lire une table de la dernière migration qui en crée une.
      await prisma.applicationForm.count();
      await client.login(env.DISCORD_TOKEN);
    },
    async stop() {
      // Couper un bannissement temporaire entre Discord et la base le rendrait définitif.
      stopping = true;
      await Promise.all([scheduler?.stop(), ...running]);
      await client.destroy();
      await prisma.$disconnect();
    },
  };
}
