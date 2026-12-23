import { PollLayoutType, SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';

const CHOICES = ['choix1', 'choix2', 'choix3', 'choix4', 'choix5'] as const;

const data = new SlashCommandBuilder()
  .setName('sondage')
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
      .setName('heures')
      .setDescription('Durée en heures (24 par défaut)')
      .setMinValue(1)
      .setMaxValue(768),
  )
  .addBooleanOption((option) =>
    option.setName('multiple').setDescription('Autoriser plusieurs réponses'),
  );

export const sondage: Command = {
  data,
  cooldownSeconds: 30,

  async execute(interaction) {
    const { options } = interaction;
    const answers = CHOICES.map((name) => options.getString(name))
      .filter((text) => text !== null)
      .map((text) => ({ text }));
    await interaction.reply({
      poll: {
        question: { text: options.getString('question', true) },
        answers,
        duration: options.getInteger('heures') ?? 24,
        allowMultiselect: options.getBoolean('multiple') ?? false,
        layoutType: PollLayoutType.Default,
      },
    });
  },
};
