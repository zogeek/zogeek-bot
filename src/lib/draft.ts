import {
  EmbedBuilder,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';

import { UserError } from '../core/errors';
import { Colors } from './colors';

/**
 * Lance `run` et, en cas de refus, rend au membre le long texte qu'il vient d'écrire : Discord a
 * déjà vidé la commande ou fermé le formulaire. À appeler après un `deferReply` privé.
 */
export async function keepDraft(
  interaction: ChatInputCommandInteraction<'cached'> | ModalSubmitInteraction<'cached'>,
  text: string,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    await interaction.editReply({
      content: `${error.emoji} ${error.message}`,
      embeds: [
        new EmbedBuilder()
          .setColor(Colors.warning)
          .setTitle('📝 Ton texte, à copier')
          .setDescription(text),
      ],
      allowedMentions: { parse: [] },
    });
  }
}
