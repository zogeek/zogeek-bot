import {
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
  roleMention,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildBasedChannel,
  type SendableChannels,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import type { Component } from '../../core/module';
import { prisma } from '../../database/client';
import type { ApplicationForm } from '../../generated/prisma/client';
import { sendProblem } from '../../lib/channels';
import { truncate } from '../../lib/format';
import { isPublic } from '../logs/log.service';
import {
  APPLICATIONS_MODULE,
  MAX_ANSWER,
  answersEmbed,
  applicationMessage,
  describeCandidate,
} from './application.message';
import { addApplication, assertMayApply, assertSameVersion } from './application.service';

/** Limite de Discord pour le titre d'un champ et celui d'un formulaire. */
const MAX_LABEL = 45;

/** Ce qui empêche ce salon de recevoir les candidatures, ou `null`. */
export async function applicationsProblem(channel: GuildBasedChannel): Promise<string | null> {
  if (await isPublic(channel)) {
    return "Ce salon est visible par tous, et montrerait les réponses des candidats. Choisis un salon réservé à l'équipe.";
  }
  return sendProblem(channel, [
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory,
  ]);
}

async function staffChannel(guild: Guild): Promise<GuildBasedChannel & SendableChannels> {
  const { config } = await getGuildSettings(guild.id);
  if (!config.applicationsChannel) {
    throw new UserError(
      "Les candidatures ne sont pas ouvertes sur ce serveur. L'équipe peut choisir leur salon avec `/applications settings`.",
    );
  }
  const channel = guild.channels.cache.get(config.applicationsChannel);
  if (!channel?.isSendable() || (await applicationsProblem(channel))) {
    throw new UserError(
      "Je ne peux pas transmettre ta candidature : leur salon est mal réglé. Préviens l'équipe, qui verra le problème avec `/applications view`.",
    );
  }
  return channel;
}

function applicationForm({ id, version, name, questions }: ApplicationForm): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(customId(APPLICATIONS_MODULE, 'send', id, version))
    .setTitle(truncate(`Candidature : ${name}`, MAX_LABEL))
    .addLabelComponents(
      questions.map((question, index) => {
        const label = new LabelBuilder().setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(`answer${index}`)
            .setStyle(TextInputStyle.Paragraph)
            .setMaxLength(MAX_ANSWER)
            .setRequired(true),
        );
        // Une question trop longue pour le titre passe dessous, en entier.
        return question.length <= MAX_LABEL
          ? label.setLabel(question)
          : label.setLabel(`Question ${index + 1}`).setDescription(question);
      }),
    );
}

/** Ouvre le formulaire, après avoir vérifié que la candidature pourra partir. */
export async function openApplication(
  interaction: ChatInputCommandInteraction<'cached'> | ButtonInteraction<'cached'>,
  form: ApplicationForm | null,
): Promise<void> {
  await staffChannel(interaction.guild);
  await interaction.showModal(applicationForm(await assertMayApply(form, interaction.user.id)));
}

const findForm = (guildId: string, id: string) =>
  prisma.applicationForm.findFirst({ where: { id, guildId } });

/** Bouton d'un panneau, voir `/applications panel`. */
export const applyButton: Component = {
  kind: 'button',
  id: 'apply',
  async execute(interaction, [id = '']) {
    await openApplication(interaction, await findForm(interaction.guildId, id));
  },
};

export const applicationFormSubmit: Component = {
  kind: 'modal',
  id: 'send',
  async execute(interaction, [formId = '', rawVersion]) {
    const { guild, guildId, member, user, fields } = interaction;
    const version = Number(rawVersion);
    // En cas de refus, le répartiteur rend les réponses au membre.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = await staffChannel(guild);
    // Avant de lire les réponses : elles ne correspondraient plus aux questions.
    const found = await findForm(guildId, formId);
    assertSameVersion(found, version);
    const { questions } = await assertMayApply(found, user.id);
    const answers = questions.map((_, index) => fields.getTextInputValue(`answer${index}`).trim());
    if (answers.some((answer) => !answer)) {
      throw new UserError('Il manque une réponse. Remplis tous les champs du formulaire.');
    }

    const { config } = await getGuildSettings(guildId);
    const role = config.applicationsRole;
    const candidate = await describeCandidate(member);
    const { number, position } = await addApplication(
      { guildId, formId, version, userId: user.id, channelId: channel.id },
      (application) =>
        channel.send({
          ...applicationMessage(
            application,
            answersEmbed(application, candidate, questions, answers),
          ),
          ...(role && { content: roleMention(role), allowedMentions: { roles: [role] } }),
        }),
    );
    await interaction.editReply({
      content: `📨 Candidature n°${number} envoyée pour **${escapeMarkdown(position)}**. Tu recevras la réponse en message privé : garde les tiens ouverts pour ce serveur.`,
      allowedMentions: { parse: [] },
    });
  },
};
