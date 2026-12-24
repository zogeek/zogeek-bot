import { randomBytes } from 'node:crypto';

import {
  MessageFlags,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type MessageContextMenuCommandInteraction,
  type RepliableInteraction,
} from 'discord.js';

import { explainDiscordError } from '../lib/discord-errors';
import { draftEmbed, typedText } from '../lib/draft';
import { formatDuration } from '../lib/format';
import { missingPermissions } from '../lib/permissions';
import { parseCustomId } from './custom-id';
import { UserError } from './errors';
import { isModuleEnabled } from './guild-settings';
import { logger } from './logger';
import type { BotModule, Command } from './module';
import { BurstLimiter, RateLimiter } from './rate-limiter';
import type { Registry } from './registry';

const DEFAULT_COOLDOWN_SECONDS = 2;
/** Boutons, menus et formulaires : assez pour choisir cinq rôles à la suite. */
const COMPONENT_BURST = 5;
const COMPONENT_WINDOW_MS = 10_000;

interface Runnable<I> extends Pick<Command, 'cooldownSeconds' | 'botPermissions'> {
  execute(interaction: I): Promise<void>;
}

export type InteractionHandler = (interaction: Interaction) => Promise<void>;

/** Point d'entrée unique de toutes les interactions. Ne lève jamais d'erreur. */
export function createInteractionHandler(registry: Registry): InteractionHandler {
  const rateLimiter = new RateLimiter();
  const componentLimiter = new BurstLimiter(COMPONENT_BURST, COMPONENT_WINDOW_MS);

  return async (interaction) => {
    if (interaction.isAutocomplete()) {
      await handleAutocomplete(registry, interaction);
      return;
    }
    if (!interaction.isRepliable()) return;

    try {
      await dispatch(registry, rateLimiter, componentLimiter, interaction);
    } catch (error) {
      await replyWithError(interaction, error);
    }
  };
}

async function dispatch(
  registry: Registry,
  rateLimiter: RateLimiter,
  componentLimiter: BurstLimiter,
  interaction: RepliableInteraction,
): Promise<void> {
  if (!interaction.inCachedGuild()) {
    throw new UserError('Je ne réponds que sur un serveur. Relance la commande depuis un salon.');
  }

  if (interaction.isChatInputCommand()) {
    const entry = registry.commands.get(interaction.commandName);
    await runCommand(entry, rateLimiter, interaction);
    return;
  }
  if (interaction.isMessageContextMenuCommand()) {
    const entry = registry.messageActions.get(interaction.commandName);
    await runCommand(entry, rateLimiter, interaction);
    return;
  }

  const kind = interaction.isButton()
    ? 'button'
    : interaction.isAnySelectMenu()
      ? 'select'
      : interaction.isModalSubmit()
        ? 'modal'
        : null;
  if (!kind || !('customId' in interaction)) return;

  const { module, id, args } = parseCustomId(interaction.customId);
  // Composant temporaire géré par un collecteur dans une commande.
  if (!registry.modules.has(module)) return;

  const component = registry.getComponent(module, kind, id);
  if (!component) {
    throw new UserError(
      "Ce bouton ne marche plus. Relance la commande, ou demande à l'équipe de renvoyer le message.",
    );
  }
  assertNotSpamming(componentLimiter.hit(`${interaction.guildId}:${interaction.user.id}`));
  await assertEnabled(interaction.guildId, component.module);

  const { item } = component;
  if (item.kind === 'button' && interaction.isButton()) {
    await item.execute(interaction, args);
  } else if (item.kind === 'select' && interaction.isAnySelectMenu()) {
    await item.execute(interaction, args);
  } else if (item.kind === 'modal' && interaction.isModalSubmit()) {
    await item.execute(interaction, args);
  }
}

/** Commande slash ou action du clic droit : mêmes vérifications. */
async function runCommand<
  I extends ChatInputCommandInteraction<'cached'> | MessageContextMenuCommandInteraction<'cached'>,
>(
  entry: { module: BotModule; item: Runnable<I> } | undefined,
  rateLimiter: RateLimiter,
  interaction: I,
): Promise<void> {
  if (!entry) {
    throw new UserError("Cette commande n'existe plus. Regarde `/help` pour voir les autres.");
  }
  const { module, item: command } = entry;

  const waitMs = rateLimiter.hit(
    `${interaction.commandName}:${interaction.guildId}:${interaction.user.id}`,
    (command.cooldownSeconds ?? DEFAULT_COOLDOWN_SECONDS) * 1000,
  );
  assertNotSpamming(waitMs);

  await assertEnabled(interaction.guildId, module);

  const missing = interaction.appPermissions.missing(command.botPermissions ?? []);
  if (missing.length > 0) throw new UserError(missingPermissions(missing));

  await command.execute(interaction);
  logger.debug(
    { command: interaction.commandName, guildId: interaction.guildId, userId: interaction.user.id },
    'Commande exécutée',
  );
}

async function handleAutocomplete(
  registry: Registry,
  interaction: AutocompleteInteraction,
): Promise<void> {
  try {
    const command = registry.commands.get(interaction.commandName)?.item;
    if (command?.autocomplete && interaction.inCachedGuild()) {
      await command.autocomplete(interaction);
    } else {
      await interaction.respond([]);
    }
  } catch (error) {
    logger.warn({ err: error, command: interaction.commandName }, "Échec de l'autocomplétion");
  }
}

function assertNotSpamming(waitMs: number): void {
  if (waitMs > 0)
    throw new UserError(`Doucement ! Réessaie dans **${formatDuration(waitMs)}**.`, '⏰');
}

async function assertEnabled(guildId: string, module: BotModule): Promise<void> {
  if (!(await isModuleEnabled(guildId, module))) {
    throw new UserError(
      `Le module **${module.label}** est désactivé sur ce serveur. Un administrateur peut l'activer avec \`/modules enable\`.`,
    );
  }
}

async function replyWithError(interaction: RepliableInteraction, error: unknown): Promise<void> {
  let content: string;
  if (error instanceof UserError) {
    content = `${error.emoji} ${error.message}`;
  } else {
    // La référence permet de retrouver l'erreur dans les logs à partir d'une capture d'écran.
    const reference = randomBytes(4).toString('hex');
    logger.error(
      {
        err: error,
        reference,
        guildId: interaction.guildId,
        userId: interaction.user.id,
        action:
          'commandName' in interaction
            ? interaction.commandName
            : 'customId' in interaction
              ? interaction.customId
              : undefined,
      },
      'Erreur pendant une interaction',
    );
    const problem =
      explainDiscordError(error) ??
      'Une erreur est survenue de mon côté. Réessaie dans un instant.';
    content =
      `❌ ${problem} Si l'erreur revient, donne cette référence à l'équipe du serveur.\n` +
      `Référence : \`${reference}\``;
  }

  try {
    // Discord a déjà vidé la commande ou fermé le formulaire. Jamais dans une réponse publique, ni
    // après une réponse : l'action a sans doute abouti.
    const isPrivate = !interaction.deferred || interaction.ephemeral === true;
    const draft = interaction.replied ? null : typedText(interaction);
    const message = {
      content,
      allowedMentions: { parse: [] },
      ...(draft && isPrivate && { embeds: [draftEmbed(draft)] }),
    };
    if (interaction.deferred && !interaction.replied && interaction.ephemeral !== null) {
      // Après deferReply : remplacer le message d'attente.
      await interaction.editReply(message);
      // Une fois le refus affiché à tous : la suite peut être privée.
      if (draft && !isPrivate) {
        await interaction.followUp({
          embeds: [draftEmbed(draft)],
          allowedMentions: { parse: [] },
          flags: MessageFlags.Ephemeral,
        });
      }
    } else if (interaction.deferred || interaction.replied) {
      // Après reply ou deferUpdate : ne pas écraser le message existant.
      await interaction.followUp({ ...message, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ ...message, flags: MessageFlags.Ephemeral });
    }
  } catch (replyError) {
    // Interaction expirée ou message supprimé : plus personne à prévenir.
    logger.warn({ err: replyError }, "Impossible d'envoyer le message d'erreur");
  }
}
