import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  RESTJSONErrorCodes,
  TextInputBuilder,
  TextInputStyle,
  TimestampStyles,
  escapeMarkdown,
  time,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  type ModalSubmitInteraction,
  type Role,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { UserError } from '../../core/errors';
import type { Component } from '../../core/module';
import {
  ApplicationStatus,
  type Application,
  type ApplicationForm,
} from '../../generated/prisma/client';
import { canSeeStaffPost } from '../../lib/channels';
import { hasCode } from '../../lib/discord-errors';
import { assertMemberHas } from '../../lib/permissions';
import { sendPrivate } from '../../lib/private-message';
import { roleProblem } from '../../lib/roles';
import {
  APPLICATIONS_MODULE,
  MAX_REASON,
  applicationLabel,
  refreshApplication,
} from './application.message';
import { answerApplication, findApplication, retryDate } from './application.service';

type Key = { id: string } | { number: number };
type Interaction =
  | ButtonInteraction<'cached'>
  | ChatInputCommandInteraction<'cached'>
  | ModalSubmitInteraction<'cached'>;

/** Candidature à laquelle ce membre de l'équipe a le droit de répondre. */
async function findToAnswer(member: GuildMember, key: Key, expected: ApplicationStatus) {
  const { guild } = member;
  assertMemberHas(member, 'ManageGuild', 'pour répondre à une candidature');
  const application = await findApplication(guild.id, key);
  if (!canSeeStaffPost(member, application.channelId)) {
    throw new UserError(
      "Tu n'as pas accès au salon de cette candidature. Demande à quelqu'un qui le voit.",
    );
  }
  if (application.userId === member.id && member.id !== guild.ownerId) {
    throw new UserError(
      "C'est ta propre candidature. Laisse quelqu'un d'autre de l'équipe y répondre.",
    );
  }
  const { number, status } = application;
  if (status !== expected) {
    throw new UserError(
      status === ApplicationStatus.REJECTED
        ? `La candidature ${applicationLabel(application)} est déjà refusée. Pour changer d'avis, clique sur **Accepter finalement** sous son message.`
        : `La candidature n°${number} est déjà acceptée. Pour revenir en arrière, retire son rôle au membre à la main.`,
    );
  }
  return application;
}

/** Le candidat, ou `null` s'il est parti. Une panne de Discord ne le fait pas passer pour parti. */
async function findCandidate(guild: Guild, userId: string): Promise<GuildMember | null> {
  try {
    return await guild.members.fetch(userId);
  } catch (error) {
    if (hasCode(error, [RESTJSONErrorCodes.UnknownMember])) return null;
    throw error;
  }
}

/** Rôle à donner, ou `null` si le poste n'en donne pas. */
function roleToGive(guild: Guild, form: ApplicationForm | null): Role | null {
  if (!form?.roleId) return null;
  const role = guild.roles.cache.get(form.roleId);
  const problem = role
    ? roleProblem(role)
    : "Le rôle donné par ce poste n'existe plus. Choisis-en un autre.";
  if (problem) {
    throw new UserError(
      `${problem} Règle-le avec \`/applications role\`, puis accepte de nouveau la candidature.`,
    );
  }
  return role ?? null;
}

/** Montre la réponse au modérateur, met le message à jour et prévient le candidat. */
async function finish(
  interaction: Interaction,
  { id, number }: Application,
  { done, candidate, text }: { done: string; candidate: GuildMember | null; text: string },
): Promise<void> {
  const shown = await refreshApplication(interaction.guild, id);
  const sent = candidate && (await sendPrivate(candidate, text));
  const notes = [
    `✅ Candidature n°${number} ${done}.`,
    sent
      ? '📨 Le candidat est prévenu en privé.'
      : candidate
        ? "⚠️ Le candidat n'est pas prévenu : ses messages privés sont fermés. Écris-lui toi-même."
        : 'ℹ️ Le candidat a quitté le serveur : il ne peut pas être prévenu.',
    !shown && "⚠️ Je n'ai pas pu modifier son message : il a peut-être été supprimé.",
  ];
  await interaction.editReply({
    content: notes.filter(Boolean).join('\n'),
    allowedMentions: { parse: [] },
  });
}

/** Accepte, après un `deferReply` privé. */
export async function accept(
  interaction: Interaction,
  key: Key,
  expected: ApplicationStatus = ApplicationStatus.PENDING,
): Promise<void> {
  const { guild, member, user } = interaction;
  const application = await findToAnswer(member, key, expected);
  const { form, number, position, userId } = application;
  const candidate = await findCandidate(guild, userId);
  if (!candidate) {
    throw new UserError(
      'Ce candidat a quitté le serveur. Attends son retour, ou refuse sa candidature.',
    );
  }
  const role = roleToGive(guild, form);
  await answerApplication(
    application,
    { status: ApplicationStatus.ACCEPTED, handledBy: user.id },
    async () => {
      await (role &&
        candidate.roles.add(role, `Candidature n°${number} acceptée par ${user.username}`));
    },
  );
  await finish(interaction, application, {
    done: role ? `acceptée, avec le rôle ${role}` : 'acceptée',
    candidate,
    text:
      `🎉 Ta candidature pour **${escapeMarkdown(position)}** sur **${escapeMarkdown(guild.name)}** est acceptée !` +
      (role
        ? ` Tu as reçu le rôle **${escapeMarkdown(role.name)}**.`
        : " L'équipe va te contacter."),
  });
}

/** Refuse, après un `deferReply` privé. */
export async function reject(
  interaction: Interaction,
  key: Key,
  rawReason: string | null,
): Promise<void> {
  const { guild, member, user } = interaction;
  const application = await findToAnswer(member, key, ApplicationStatus.PENDING);
  const reason = rawReason?.trim() || null;
  const candidate = await findCandidate(guild, application.userId);
  await answerApplication(application, {
    ...{ status: ApplicationStatus.REJECTED, handledBy: user.id, reason },
  });
  await finish(interaction, application, {
    done: 'refusée',
    candidate,
    text:
      `ℹ️ Ta candidature pour **${escapeMarkdown(application.position)}** sur **${escapeMarkdown(guild.name)}** n'est pas retenue.` +
      (reason ? `\n**Raison :** ${reason}` : '') +
      // Un poste fermé ou supprimé entre-temps : ne rien promettre.
      (application.form?.open
        ? `\n⏰ Tu pourras retenter ta chance ${time(retryDate(new Date()), TimestampStyles.RelativeTime)}.`
        : ''),
  });
}

export const decisionComponents: Component[] = [
  {
    kind: 'button',
    id: 'accept',
    async execute(interaction, [id = '']) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await accept(interaction, { id });
    },
  },
  {
    // Séparé de `accept` : un message pas encore à jour ne doit pas annuler le refus d'un autre.
    kind: 'button',
    id: 'reconsider',
    async execute(interaction, [id = '']) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await accept(interaction, { id }, ApplicationStatus.REJECTED);
    },
  },
  {
    kind: 'button',
    id: 'reject',
    async execute(interaction, [id = '']) {
      // Avant de faire écrire une raison pour rien.
      const { number } = await findToAnswer(interaction.member, { id }, ApplicationStatus.PENDING);
      const reason = new TextInputBuilder()
        .setCustomId('reason')
        .setLabel('Raison envoyée au candidat (facultatif)')
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(MAX_REASON)
        .setRequired(false);
      await interaction.showModal(
        new ModalBuilder()
          .setCustomId(customId(APPLICATIONS_MODULE, 'reject', id))
          .setTitle(`Refuser la candidature n°${number}`)
          .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reason)),
      );
    },
  },
  {
    kind: 'modal',
    id: 'reject',
    async execute(interaction, [id = '']) {
      const reason = interaction.fields.getTextInputValue('reason');
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await reject(interaction, { id }, reason);
    },
  },
];
