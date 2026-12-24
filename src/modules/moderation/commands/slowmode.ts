import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { formatDuration } from '../../../lib/format';

export const slowmode: Command = {
  data: new SlashCommandBuilder()
    .setName('slowmode')
    .setDescription('Règle le mode lent de ce salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addIntegerOption((option) =>
      option
        .setName('seconds')
        .setDescription('Délai entre deux messages, 0 pour désactiver')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(21_600),
    ),
  botPermissions: [PermissionFlagsBits.ManageChannels],

  async execute(interaction) {
    const seconds = interaction.options.getInteger('seconds', true);
    if (!interaction.channel) throw new UserError('Lance cette commande dans un salon.');
    await interaction.deferReply();
    await interaction.channel.setRateLimitPerUser(seconds, `Par ${interaction.user.tag}`);
    await interaction.editReply(
      seconds === 0
        ? '🐇 Mode lent désactivé.'
        : `🐌 Mode lent : un message toutes les **${formatDuration(seconds * 1000)}**.`,
    );
  },
};
