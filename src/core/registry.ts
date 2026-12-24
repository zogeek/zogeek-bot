import {
  ApplicationIntegrationType,
  GatewayIntentBits,
  InteractionContextType,
  type Partials,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
  type RESTPostAPIContextMenuApplicationCommandsJSONBody,
} from 'discord.js';

import type { BotModule, Command, Component, MessageAction, TaskDefinition } from './module';

interface Registered<T> {
  module: BotModule;
  item: T;
}

const NAME_PATTERN = /^[a-z0-9-]+$/;
/** Toutes les commandes sont réservées aux serveurs. */
const GUILD_ONLY = {
  contexts: [InteractionContextType.Guild],
  integration_types: [ApplicationIntegrationType.GuildInstall],
};

/** Index de tout ce que déclarent les modules. Refuse de démarrer en cas de doublon. */
export class Registry {
  readonly modules = new Map<string, BotModule>();
  readonly commands = new Map<string, Registered<Command>>();
  readonly messageActions = new Map<string, Registered<MessageAction>>();
  readonly tasks = new Map<string, TaskDefinition>();
  private readonly components = new Map<string, Registered<Component>>();

  constructor(modules: BotModule[]) {
    for (const module of modules) {
      assertName('module', module.name);
      add(this.modules, 'Module', module.name, module);

      for (const command of module.commands ?? []) {
        add(this.commands, 'Commande', command.data.name, { module, item: command });
      }
      for (const action of module.messageActions ?? []) {
        add(this.messageActions, 'Action', action.data.name, { module, item: action });
      }
      for (const component of module.components ?? []) {
        assertName('composant', component.id);
        const key = componentKey(module.name, component.kind, component.id);
        add(this.components, 'Composant', key, { module, item: component });
      }
      for (const task of module.tasks ?? []) {
        add(this.tasks, 'Tâche', task.type, task);
      }
    }
  }

  getComponent<K extends Component['kind']>(module: string, kind: K, id: string) {
    return this.components.get(componentKey(module, kind, id)) as
      Registered<Extract<Component, { kind: K }>> | undefined;
  }

  /** Commandes slash au format attendu par l'API Discord. */
  commandsPayload(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
    return [...this.commands.values()].map(({ item }) => ({
      ...item.data.toJSON(),
      ...GUILD_ONLY,
    }));
  }

  /** Actions du clic droit sur un message, à déployer avec les commandes slash. */
  messageActionsPayload(): RESTPostAPIContextMenuApplicationCommandsJSONBody[] {
    return [...this.messageActions.values()].map(({ item }) => ({
      ...item.data.toJSON(),
      ...GUILD_ONLY,
    }));
  }

  /** Seuls les intents réellement déclarés par les modules sont demandés. */
  intents(): GatewayIntentBits[] {
    const declared = [...this.modules.values()].flatMap((module) => module.intents ?? []);
    return [...new Set([GatewayIntentBits.Guilds, ...declared])];
  }

  partials(): Partials[] {
    return [...new Set([...this.modules.values()].flatMap((module) => module.partials ?? []))];
  }
}

function componentKey(module: string, kind: string, id: string): string {
  return `${module}:${kind}:${id}`;
}

function assertName(what: string, name: string): void {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`Nom de ${what} invalide : « ${name} » (minuscules, chiffres et tirets)`);
  }
}

function add<T>(map: Map<string, T>, what: string, key: string, value: T): void {
  if (map.has(key)) throw new Error(`${what} en double : ${key}`);
  map.set(key, value);
}
