import {
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';

async function setLocked(
  interaction: ChatInputCommandInteraction<'cached'>,
  locked: boolean,
): Promise<void> {
  const { channel, guild } = interaction;
  if (!channel || channel.isThread()) {
    throw new UserError(
      'Cette commande ne marche pas dans un fil. Lance-la dans le salon qui le contient.',
    );
  }
  // Un salon d'annonces, par exemple : /unlock l'ouvrirait ensuite à tout le monde.
  const everyone = channel.permissionOverwrites.cache.get(guild.id);
  if (locked && everyone?.deny.has(PermissionFlagsBits.SendMessages)) {
    throw new UserError(
      'Les membres ne peuvent déjà pas écrire dans ce salon. Il ne reste rien à verrouiller.',
    );
  }
  await interaction.deferReply();
  // `null` rend au salon le réglage du rôle @everyone.
  const allowed = locked ? false : null;
  await channel.permissionOverwrites.edit(
    guild.roles.everyone,
    { SendMessages: allowed, SendMessagesInThreads: allowed },
    { reason: `Par ${interaction.user.tag}` },
  );
  await interaction.editReply(
    locked
      ? "🔒 Salon verrouillé : les membres sans rôle particulier ne peuvent plus écrire. L'équipe peut le rouvrir avec `/unlock`."
      : '🔓 Salon déverrouillé : vous pouvez de nouveau écrire.',
  );
}

export const lock: Command = {
  data: new SlashCommandBuilder()
    .setName('lock')
    .setDescription("Empêche les membres sans rôle particulier d'écrire dans ce salon")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  botPermissions: [PermissionFlagsBits.ManageRoles, PermissionFlagsBits.SendMessages],
  execute: (interaction) => setLocked(interaction, true),
};

export const unlock: Command = {
  data: new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Laisse de nouveau les membres écrire dans ce salon, après /lock')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  botPermissions: [PermissionFlagsBits.ManageRoles],
  execute: (interaction) => setLocked(interaction, false),
};
