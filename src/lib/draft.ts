import {
  EmbedBuilder,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';

import { UserError } from '../core/errors';
import { Colors } from './colors';
import { formatDuration } from './format';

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
    embeds: [
      new EmbedBuilder()
        .setColor(Colors.warning)
        .setTitle('📝 Ton texte, à copier')
        .setDescription(text),
    ],
    allowedMentions: { parse: [] },
  };
}

/**
 * Lance `run` et, en cas de refus, rend au membre le long texte qu'il vient d'écrire : Discord a
 * déjà vidé la commande ou fermé le formulaire. À appeler après un `deferReply` privé.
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
