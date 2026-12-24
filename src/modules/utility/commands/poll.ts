import { PermissionFlagsBits, PollLayoutType, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';

const CHOICES = ['choice1', 'choice2', 'choice3', 'choice4', 'choice5'] as const;

const data = new SlashCommandBuilder()
  .setName('poll')
  .setDescription('Lance un sondage')
  .addStringOption((option) =>
    option.setName('question').setDescription('La question').setRequired(true).setMaxLength(300),
  );
CHOICES.forEach((name, index) =>
  data.addStringOption((option) =>
    option
      .setName(name)
      .setDescription(`Réponse ${index + 1}`)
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
    option.setName('multiple').setDescription('Autoriser plusieurs réponses'),
  );

export const poll: Command = {
  data,
  cooldownSeconds: 30,

  async execute(interaction) {
    const { options } = interaction;
    // Le sondage est envoyé par le bot : Discord ne vérifie pas la permission du membre.
    if (!interaction.memberPermissions.has(PermissionFlagsBits.SendPolls)) {
      throw new UserError("Tu n'as pas la permission de créer des sondages ici.");
    }
    const answers = CHOICES.map((name) => options.getString(name))
      .filter((text) => text !== null)
      .map((text) => ({ text }));
    await interaction.reply({
      poll: {
        question: { text: options.getString('question', true) },
        answers,
        duration: options.getInteger('hours') ?? 24,
        allowMultiselect: options.getBoolean('multiple') ?? false,
        layoutType: PollLayoutType.Default,
      },
    });
  },
};
