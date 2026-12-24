import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { formatDuration } from '../../../lib/format';
import { missingPermissions } from '../../../lib/permissions';

export const slowmode: Command = {
  data: new SlashCommandBuilder()
    .setName('slowmode')
    .setDescription('Impose un délai entre deux messages du même membre dans ce salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addIntegerOption((option) =>
      option
        .setName('seconds')
        .setDescription('Délai en secondes (0 pour désactiver, 21600 au maximum)')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(21_600),
    ),
  botPermissions: [PermissionFlagsBits.ManageChannels],

  async execute(interaction) {
    const seconds = interaction.options.getInteger('seconds', true);
    if (!interaction.channel) throw new UserError('Lance cette commande dans un salon de texte.');
    // Dans un fil, Discord demande une autre permission que dans un salon.
    if (
      interaction.channel.isThread() &&
      !interaction.appPermissions.has(PermissionFlagsBits.ManageThreads)
    ) {
      throw new UserError(missingPermissions(['ManageThreads']));
    }
    await interaction.deferReply();
    await interaction.channel.setRateLimitPerUser(seconds, `Par ${interaction.user.tag}`);
    await interaction.editReply(
      seconds === 0
        ? '🐇 Mode lent désactivé : plus de délai entre deux messages.'
        : `🐌 Mode lent activé : attends **${formatDuration(seconds * 1000)}** entre deux messages.`,
    );
  },
};
