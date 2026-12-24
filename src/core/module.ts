import type {
  AnySelectMenuInteraction,
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  Client,
  ClientEvents,
  ContextMenuCommandBuilder,
  GatewayIntentBits,
  MessageContextMenuCommandInteraction,
  ModalSubmitInteraction,
  Partials,
  PermissionResolvable,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js';
import type { z } from 'zod';

/** Commande slash. Toutes les commandes sont réservées aux serveurs. */
export interface Command {
  data: SlashCommandBuilder | SlashCommandOptionsOnlyBuilder | SlashCommandSubcommandsOnlyBuilder;
  /** Délai anti-spam par utilisateur, en secondes (2 par défaut). */
  cooldownSeconds?: number;
  /** Permissions dont le bot a besoin dans le salon. */
  botPermissions?: PermissionResolvable[];
  execute(interaction: ChatInputCommandInteraction<'cached'>): Promise<void>;
  autocomplete?(interaction: AutocompleteInteraction<'cached'>): Promise<void>;
}

/** Action proposée par un clic droit sur un message, dans « Applications ». 5 au plus par bot. */
export interface MessageAction {
  data: ContextMenuCommandBuilder;
  /** Pour `/help` : Discord n'accepte pas de description ici. */
  description: string;
  cooldownSeconds?: number;
  botPermissions?: PermissionResolvable[];
  execute(interaction: MessageContextMenuCommandInteraction<'cached'>): Promise<void>;
}

/**
 * Bouton, menu ou formulaire qui continue de marcher après un redémarrage.
 * Son customId se construit avec `customId(module, id, ...args)`.
 */
export type Component = { id: string } & (
  | { kind: 'button'; execute(i: ButtonInteraction<'cached'>, args: string[]): Promise<void> }
  | {
      kind: 'select';
      execute(i: AnySelectMenuInteraction<'cached'>, args: string[]): Promise<void>;
    }
  | { kind: 'modal'; execute(i: ModalSubmitInteraction<'cached'>, args: string[]): Promise<void> }
);

export interface EventListener<E extends keyof ClientEvents = keyof ClientEvents> {
  event: E;
  /** Écouter aussi quand le module est désactivé, pour ce qui accompagne une tâche programmée. */
  evenIfDisabled?: boolean;
  execute(...args: ClientEvents[E]): Promise<void> | void;
}

export interface TaskContext {
  client: Client<true>;
  guildId: string | null;
  /** 1 à la première tentative. */
  attempt: number;
}

/**
 * Tâche programmée à une date, enregistrée en base (voir `scheduler.ts`).
 * `run` peut être rejoué après un crash : il doit supporter d'être exécuté deux fois.
 */
export interface TaskDefinition<T = unknown> {
  type: string;
  schema: z.ZodType<T>;
  run(payload: T, context: TaskContext): Promise<void>;
}

/** Travail répété tant que le bot tourne (nettoyage, statistiques...). */
export interface RecurringJob {
  name: string;
  everyMs: number;
  run(client: Client<true>): Promise<void>;
}

export interface BotModule {
  /** Identifiant stable, enregistré en base : ne pas le renommer. */
  name: string;
  label: string;
  emoji: string;
  description: string;
  /** Ce qui s'arrête ou continue une fois désactivé, si cela peut surprendre l'équipe. */
  disabledNote?: string;
  /** Un module essentiel ne peut pas être désactivé sur un serveur. */
  core?: boolean;
  intents?: GatewayIntentBits[];
  partials?: Partials[];
  commands?: Command[];
  messageActions?: MessageAction[];
  components?: Component[];
  events?: EventListener[];
  tasks?: TaskDefinition[];
  jobs?: RecurringJob[];
}

/** Vérifie les types des arguments selon l'événement choisi. */
export function defineEvent<E extends keyof ClientEvents>(
  listener: EventListener<E>,
): EventListener {
  return listener;
}

/** Vérifie que `run` reçoit bien les données décrites par `schema`. */
export function defineTask<T>(task: TaskDefinition<T>): TaskDefinition<T> {
  return task;
}
