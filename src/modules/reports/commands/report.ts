import { MessageFlags, SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { submitReport } from '../submit';

export const report: Command = {
  data: new SlashCommandBuilder()
    .setName('report')
    .setDescription("Signale un membre à l'équipe, sans qu'il soit prévenu")
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription("Le membre à signaler (ou son ID s'il est parti)")
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('reason')
        .setDescription("Ce qui s'est passé, et où")
        .setRequired(true)
        .setMinLength(5)
        .setMaxLength(1000),
    ),
  cooldownSeconds: 30,

  async execute(interaction) {
    const { options } = interaction;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await submitReport(interaction, {
      target: options.getUser('user', true),
      reason: options.getString('reason', true),
    });
  },
};
