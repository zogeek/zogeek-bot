import {
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { missingPermissions } from '../../../lib/permissions';
import { lockChannel, unlockChannel, type WriteAccess } from '../lock.service';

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
  const isClosed = () =>
    channel.permissionOverwrites.cache.get(guild.id)?.deny.has(PermissionFlagsBits.SendMessages) ??
    false;
  if (locked && isClosed()) {
    throw new UserError(
      'Les membres ne peuvent déjà pas écrire dans ce salon. Il ne reste rien à verrouiller.',
    );
  }
  // Discord refuse qu'un bot règle une permission qu'il n'a pas lui-même sur le serveur.
  const { me } = guild.members;
  if (locked && me && !me.permissions.has(PermissionFlagsBits.SendMessagesInThreads)) {
    throw new UserError(missingPermissions(['SendMessagesInThreads'], 'serveur'));
  }
  // Avant tout `await` : discord.js modifie `everyone` dès que le salon change.
  const setting = (permission: bigint) =>
    everyone?.allow.has(permission) ? true : everyone?.deny.has(permission) ? false : null;
  const current: WriteAccess = {
    sendMessages: setting(PermissionFlagsBits.SendMessages),
    sendMessagesInThreads: setting(PermissionFlagsBits.SendMessagesInThreads),
  };
  await interaction.deferReply();
  const apply = ({ sendMessages, sendMessagesInThreads }: WriteAccess) =>
    channel.permissionOverwrites.edit(
      guild.roles.everyone,
      { SendMessages: sendMessages, SendMessagesInThreads: sendMessagesInThreads },
      { reason: `Par ${interaction.user.tag}` },
    );
  if (locked) {
    await lockChannel(guild.id, channel.id, current, () =>
      apply({ sendMessages: false, sendMessagesInThreads: false }),
    );
  } else {
    await unlockChannel(channel.id, isClosed, apply);
  }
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
