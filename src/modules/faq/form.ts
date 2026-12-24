import {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type ModalSubmitInteraction,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { UserError } from '../../core/errors';
import type { Component } from '../../core/module';
import type { FaqEntry } from '../../generated/prisma/client';
import { Colors } from '../../lib/colors';
import { assertAllowedText } from '../security/blocked-text';
import { createEntry, updateEntry, type FaqText } from './faq.service';

export const FAQ_MODULE = 'faq';
/** Permission de l'équipe qui prépare les réponses. */
export const EDITOR = PermissionFlagsBits.ManageMessages;

const MAX_NAME = 50;
/** Laisse la place du nom et de la mention : un message est limité à 2000 caractères. */
const MAX_CONTENT = 1800;

/** Formulaire vide, ou rempli avec la réponse à modifier. Lui seul permet plusieurs lignes. */
export function faqForm(entry?: FaqEntry): ModalBuilder {
  const input = (id: keyof FaqText, label: string, style: TextInputStyle, max: number) => {
    const field = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setMaxLength(max)
      .setRequired(true);
    if (entry) field.setValue(entry[id]);
    return new ActionRowBuilder<TextInputBuilder>().addComponents(field);
  };
  return new ModalBuilder()
    .setCustomId(
      entry
        ? customId(FAQ_MODULE, 'edit', entry.id, entry.version)
        : customId(FAQ_MODULE, 'create'),
    )
    .setTitle(entry ? 'Modifier une réponse' : 'Nouvelle réponse')
    .addComponents(
      input('name', 'Nom, à choisir dans /faq', TextInputStyle.Short, MAX_NAME),
      input('content', 'Réponse', TextInputStyle.Paragraph, MAX_CONTENT),
    );
}

async function submit(
  interaction: ModalSubmitInteraction<'cached'>,
  save: (text: FaqText) => Promise<FaqEntry>,
): Promise<void> {
  const text = {
    name: interaction.fields.getTextInputValue('name'),
    content: interaction.fields.getTextInputValue('content'),
  };
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    // Un formulaire n'hérite pas des permissions de la commande.
    if (!interaction.memberPermissions.has(EDITOR)) {
      throw new UserError(
        'Il te faut la permission **Gérer les messages** pour préparer les réponses. Demande-la à un administrateur.',
      );
    }
    const { channel, member } = interaction;
    if (channel) await assertAllowedText(member, channel, [text.name, text.content]);
    const { name } = await save(text);
    await interaction.editReply({
      content: `✅ Réponse **${name}** enregistrée. Tout le monde peut l'afficher avec \`/faq\`.`,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    // Le formulaire est déjà fermé : rendre son texte au membre, pour qu'il n'ait pas à le réécrire.
    await interaction.editReply({
      content: `${error.emoji} ${error.message}`,
      embeds: [
        new EmbedBuilder()
          .setColor(Colors.warning)
          .setTitle('📝 Ton texte, à copier')
          .setDescription(text.content),
      ],
      allowedMentions: { parse: [] },
    });
  }
}

export const faqForms: Component[] = [
  {
    kind: 'modal',
    id: 'create',
    execute: (interaction) => submit(interaction, (text) => createEntry(interaction.guildId, text)),
  },
  {
    kind: 'modal',
    id: 'edit',
    execute: (interaction, [id = '', version]) =>
      submit(interaction, (text) => updateEntry(interaction.guildId, id, Number(version), text)),
  },
];
