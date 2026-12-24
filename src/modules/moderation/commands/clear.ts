import {
  Constants,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type MessageType,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { plural } from '../../../lib/format';

/** Par exemple le premier message d'un fil. Un seul ferait refuser toute la suppression. */
const UNDELETABLE: readonly MessageType[] = Constants.UndeletableMessageTypes;

export const clear: Command = {
  data: new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Supprime les derniers messages du salon (moins de 14 jours)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((option) =>
      option
        .setName('count')
        .setDescription('Nombre de messages à supprimer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(100),
    )
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription('Seulement les messages de ce membre, parmi les 100 derniers du salon'),
    ),
  botPermissions: [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.ManageMessages,
  ],

  async execute(interaction) {
    const { channel, options } = interaction;
    if (!channel) throw new UserError('Lance cette commande dans un salon de texte.');
    const count = options.getInteger('count', true);
    const user = options.getUser('user');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const recent = await channel.messages.fetch({ limit: user ? 100 : count });
    const targets = [...recent.values()]
      .filter(
        (message) =>
          !message.pinned &&
          !UNDELETABLE.includes(message.type) &&
          (!user || message.author.id === user.id),
      )
      .slice(0, count);
    // `true` : ignorer les messages de plus de 14 jours, que Discord refuse.
    const deleted = await channel.bulkDelete(targets, true);
    const tooOld = targets.length - deleted.size;
    await interaction.editReply(
      deleted.size > 0
        ? `🧹 ${plural(deleted.size, 'message supprimé', 'messages supprimés')}. Les messages épinglés sont gardés.` +
            (tooOld > 0
              ? `\n⚠️ ${plural(tooOld, 'message a', 'messages ont')} plus de 14 jours : Discord refuse que je les supprime. Efface-les à la main.`
              : '')
        : '🧹 Rien à supprimer. Je garde les messages épinglés, et Discord refuse ceux de plus de 14 jours.',
    );
  },
};
