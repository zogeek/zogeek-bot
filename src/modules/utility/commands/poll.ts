import { PermissionFlagsBits, PollLayoutType, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { permissionNames } from '../../../lib/permissions';
import { assertAllowedText } from '../../security/blocked-text';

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

export const poll: Command = {
  data,
  cooldownSeconds: 30,

  async execute(interaction) {
    const { options } = interaction;
    // Le sondage est envoyé par le bot : Discord ne vérifie pas la permission du membre.
    if (!interaction.memberPermissions.has(PermissionFlagsBits.SendPolls)) {
      throw new UserError(
        `Il te faut la permission ${permissionNames(['SendPolls'])} dans ce salon. Essaie dans un autre salon, ou demande à l'équipe.`,
      );
    }
    // Une commande marche aussi dans un salon en lecture seule, comme celui des annonces.
    const send = interaction.channel?.isThread() ? 'SendMessagesInThreads' : 'SendMessages';
    if (!interaction.memberPermissions.has(send)) {
      throw new UserError(
        `Il te faut la permission ${permissionNames([send])} dans ce salon. Lance ton sondage là où tu peux écrire.`,
      );
    }
    const answers = CHOICES.map((name) => options.getString(name))
      .filter((text) => text !== null)
      .map((text) => ({ text }));
    const question = options.getString('question', true);
    if (interaction.channel) {
      const texts = [question, ...answers.map(({ text }) => text)];
      // Répondre d'abord rendrait un refus visible par tous.
      await assertAllowedText(interaction.member, interaction.channel, texts, { maxWaitMs: 2000 });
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
