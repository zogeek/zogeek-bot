import {
  MessageFlags,
  PermissionFlagsBits,
  PollLayoutType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { draftMessage } from '../../../lib/draft';
import { permissionNames } from '../../../lib/permissions';
import { assertAllowedText } from '../../security/blocked-text';

const COOLDOWN_SECONDS = 30;
const CHOICES = ['choice1', 'choice2', 'choice3', 'choice4', 'choice5'] as const;

const data = new SlashCommandBuilder()
  .setName('poll')
  .setDescription('Lance un sondage dans ce salon, avec 2 à 5 réponses')
  .addStringOption((option) =>
    option
      .setName('question')
      .setDescription('La question à poser')
      .setRequired(true)
      .setMaxLength(300),
  );
CHOICES.forEach((name, index) =>
  data.addStringOption((option) =>
    option
      .setName(name)
      .setDescription(
        index < 2
          ? `Réponse ${index + 1} proposée aux membres`
          : `Réponse ${index + 1} (facultative)`,
      )
      .setRequired(index < 2)
      .setMaxLength(55),
  ),
);
data
  .addIntegerOption((option) =>
    option
      .setName('hours')
      .setDescription('Durée en heures (24 par défaut)')
      .setMinValue(1)
      .setMaxValue(768),
  )
  .addBooleanOption((option) =>
    option
      .setName('multiple')
      .setDescription('Autoriser plusieurs réponses par membre (non par défaut)'),
  );

async function assertMayPoll(
  { channel, member, memberPermissions }: ChatInputCommandInteraction<'cached'>,
  texts: string[],
): Promise<void> {
  // Le sondage est envoyé par le bot : Discord ne vérifie pas la permission du membre.
  if (!memberPermissions.has(PermissionFlagsBits.SendPolls)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames(['SendPolls'])} dans ce salon. Essaie dans un autre salon, ou demande à l'équipe.`,
    );
  }
  // Une commande marche aussi dans un salon en lecture seule, comme celui des annonces.
  const send = channel?.isThread() ? 'SendMessagesInThreads' : 'SendMessages';
  if (!memberPermissions.has(send)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames([send])} dans ce salon. Lance ton sondage là où tu peux écrire.`,
    );
  }
  // Répondre d'abord rendrait un refus visible par tous.
  if (channel) await assertAllowedText(member, channel, texts, { maxWaitMs: 2000 });
}

export const poll: Command = {
  data,
  cooldownSeconds: COOLDOWN_SECONDS,

  async execute(interaction) {
    const { options } = interaction;
    const answers = CHOICES.map((name) => options.getString(name))
      .filter((text) => text !== null)
      .map((text) => ({ text }));
    const question = options.getString('question', true);
    const texts = [question, ...answers.map(({ text }) => text)];
    try {
      await assertMayPoll(interaction, texts);
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      // Discord a vidé la commande : rendre la question et les réponses, longues à retaper.
      await interaction.reply({
        ...draftMessage(error, texts.join('\n'), COOLDOWN_SECONDS),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.reply({
      poll: {
        question: { text: question },
        answers,
        duration: options.getInteger('hours') ?? 24,
        allowMultiselect: options.getBoolean('multiple') ?? false,
        layoutType: PollLayoutType.Default,
      },
    });
  },
};
