import {
  ApplicationCommandOptionType,
  ComponentType,
  EmbedBuilder,
  type ChatInputCommandInteraction,
  type CommandInteractionOption,
  type ModalSubmitInteraction,
  type RepliableInteraction,
} from 'discord.js';

import { UserError } from '../core/errors';
import { Colors } from './colors';
import { formatDuration, truncate } from './format';

/** Limite de Discord pour la description d'un embed. */
const MAX_DESCRIPTION = 4096;
/** En dessous, une option se retape vite, ou n'est que l'identifiant d'un choix de liste. */
const MIN_OPTION = 40;

export const draftEmbed = (text: string) =>
  new EmbedBuilder()
    .setColor(Colors.warning)
    .setTitle('📝 Ton texte, à copier')
    .setDescription(truncate(text, MAX_DESCRIPTION));

function longOptions(options: readonly CommandInteractionOption[]): string[] {
  return options.flatMap(({ type, value, options: nested }) => {
    if (nested) return longOptions(nested);
    const isLong = type === ApplicationCommandOptionType.String && typeof value === 'string';
    return isLong && value.length >= MIN_OPTION ? [value] : [];
  });
}

/** Ce que le membre a écrit dans un formulaire, ou dans les longues options d'une commande. */
export function typedText(interaction: RepliableInteraction): string | null {
  let texts: string[] = [];
  if (interaction.isChatInputCommand()) {
    texts = longOptions(interaction.options.data);
  } else if (interaction.isModalSubmit()) {
    texts = [...interaction.fields.fields.values()].flatMap((field) =>
      field.type === ComponentType.TextInput && field.value.trim() ? [field.value] : [],
    );
  }
  return texts.join('\n\n') || null;
}

/**
 * Refus accompagné du texte à recopier. `cooldownSeconds` : délai anti-spam de la commande, qui
 * court déjà. Sans le dire, un nouvel essai trop rapide ferait perdre le texte une seconde fois.
 */
export function draftMessage(error: UserError, text: string, cooldownSeconds = 0) {
  const wait =
    cooldownSeconds > 0
      ? `\n⏰ Attends **${formatDuration(cooldownSeconds * 1000)}** avant de le renvoyer.`
      : '';
  return {
    content: `${error.emoji} ${error.message}${wait}`,
    embeds: [draftEmbed(text)],
    allowedMentions: { parse: [] },
  };
}

/**
 * Lance `run` et, en cas de refus, rend au membre le long texte qu'il vient d'écrire : Discord a
 * déjà vidé la commande ou fermé le formulaire. À appeler après un `deferReply` privé. Le
 * répartiteur le fait déjà pour les autres refus : à utiliser pour annoncer un délai, ou pour un
 * texte plus court que `MIN_OPTION`.
 */
export async function keepDraft(
  interaction: ChatInputCommandInteraction<'cached'> | ModalSubmitInteraction<'cached'>,
  text: string,
  run: () => Promise<void>,
  cooldownSeconds?: number,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    await interaction.editReply(draftMessage(error, text, cooldownSeconds));
  }
}
