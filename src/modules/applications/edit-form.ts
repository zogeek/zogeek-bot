import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
  type ModalSubmitInteraction,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { getGuildSettings } from '../../core/guild-settings';
import type { Component } from '../../core/module';
import type { ApplicationForm } from '../../generated/prisma/client';
import { plural } from '../../lib/format';
import { assertMemberHas } from '../../lib/permissions';
import { APPLICATIONS_MODULE } from './application.message';
import { MAX_QUESTION, MAX_QUESTIONS, createForm, updateForm } from './form.service';

export const MAX_NAME = 50;

/** Formulaire de l'équipe pour écrire les questions d'un poste, vide sans `current`. */
export function editForm(current?: ApplicationForm): ModalBuilder {
  const name = new TextInputBuilder()
    .setCustomId('name')
    .setLabel('Nom du poste')
    .setPlaceholder('Animateur')
    .setStyle(TextInputStyle.Short)
    .setMaxLength(MAX_NAME)
    .setRequired(true);
  const questions = new TextInputBuilder()
    .setCustomId('questions')
    .setLabel(`Questions, une par ligne (${MAX_QUESTIONS} au plus)`)
    .setPlaceholder("Quel âge as-tu ?\nPourquoi veux-tu rejoindre l'équipe ?")
    .setStyle(TextInputStyle.Paragraph)
    // Un peu de marge pour des lignes vides : la vraie limite est expliquée à l'envoi.
    .setMaxLength(MAX_QUESTIONS * (MAX_QUESTION + 20))
    .setRequired(true);
  if (current) {
    name.setValue(current.name);
    questions.setValue(current.questions.join('\n'));
  }
  const row = (input: TextInputBuilder) =>
    new ActionRowBuilder<TextInputBuilder>().addComponents(input);
  return new ModalBuilder()
    .setCustomId(
      current
        ? customId(APPLICATIONS_MODULE, 'edit', current.id, current.version)
        : customId(APPLICATIONS_MODULE, 'create'),
    )
    .setTitle(current ? 'Modifier le poste' : 'Nouveau poste')
    .addComponents(row(name), row(questions));
}

/** Sans salon, tout semble prêt alors que chaque membre serait refusé. */
export async function missingChannel(guildId: string): Promise<string> {
  const { config } = await getGuildSettings(guildId);
  return config.applicationsChannel
    ? ''
    : "\n⚠️ Personne ne peut encore candidater : choisis le salon de l'équipe avec `/applications settings`.";
}

async function save(
  interaction: ModalSubmitInteraction<'cached'>,
  write: (text: { name: string; questions: string }) => Promise<ApplicationForm>,
  answer: (form: ApplicationForm) => string | Promise<string>,
) {
  const { fields, member } = interaction;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  // Un formulaire n'hérite pas des permissions de la commande.
  assertMemberHas(member, 'ManageGuild', 'pour régler les candidatures');
  const form = await write({
    name: fields.getTextInputValue('name'),
    questions: fields.getTextInputValue('questions'),
  });
  await interaction.editReply({ content: await answer(form), allowedMentions: { parse: [] } });
}

export const editFormSubmits: Component[] = [
  {
    kind: 'modal',
    id: 'create',
    execute: (interaction) =>
      save(
        interaction,
        (text) => createForm(interaction.guildId, text),
        async ({ name, questions }) =>
          `✅ Poste **${escapeMarkdown(name)}** ouvert, avec ${plural(questions.length, 'question')}. Les membres candidatent avec \`/apply\`.\n` +
          'Pour donner un rôle aux candidats acceptés : `/applications role`. Pour envoyer un bouton dans un salon : `/applications panel`.' +
          (await missingChannel(interaction.guildId)),
      ),
  },
  {
    kind: 'modal',
    id: 'edit',
    execute: (interaction, [id = '', version]) =>
      save(
        interaction,
        (text) => updateForm(interaction.guildId, id, Number(version), text),
        ({ name, questions }) =>
          `✅ Poste **${escapeMarkdown(name)}** modifié, avec ${plural(questions.length, 'question')}. Les candidatures déjà reçues ne changent pas, ni le titre d'un bouton déjà envoyé : pour le changer, supprime son message et relance \`/applications panel\`.`,
      ),
  },
];
