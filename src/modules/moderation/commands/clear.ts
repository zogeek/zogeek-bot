import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';

export const clear: Command = {
  data: new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Supprime les derniers messages du salon (moins de 14 jours)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((option) =>
      option
        .setName('nombre')
        .setDescription('Nombre de messages à supprimer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(100),
    )
    .addUserOption((option) =>
      option
        .setName('utilisateur')
        .setDescription('Seulement les messages de cet utilisateur, parmi les 100 derniers'),
    ),
  botPermissions: [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.ManageMessages,
  ],

  async execute(interaction) {
    const { channel, options } = interaction;
    if (!channel) throw new UserError('Lance cette commande dans un salon.');
    const count = options.getInteger('nombre', true);
    const user = options.getUser('utilisateur');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const recent = await channel.messages.fetch({ limit: user ? 100 : count });
    const targets = [...recent.values()]
      .filter((message) => !message.pinned && (!user || message.author.id === user.id))
      .slice(0, count);
    // `true` : ignorer les messages de plus de 14 jours, que Discord refuse.
    const deleted = await channel.bulkDelete(targets, true);
    await interaction.editReply(
      `🧹 ${deleted.size} message(s) supprimé(s). Les messages épinglés sont gardés.`,
    );
  },
};
