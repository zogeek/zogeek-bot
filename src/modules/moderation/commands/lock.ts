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
    throw new UserError('Cette commande ne marche pas dans un fil.');
  }
  await interaction.deferReply();
  // `null` rend au salon le réglage du rôle @everyone.
  const allowed = locked ? false : null;
  await channel.permissionOverwrites.edit(
    guild.roles.everyone,
    { SendMessages: allowed, SendMessagesInThreads: allowed },
    { reason: `Par ${interaction.user.tag}` },
  );
  await interaction.editReply(locked ? '🔒 Salon verrouillé.' : '🔓 Salon déverrouillé.');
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
    .setDescription('Rouvre un salon verrouillé avec /lock')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  botPermissions: [PermissionFlagsBits.ManageRoles],
  execute: (interaction) => setLocked(interaction, false),
};
