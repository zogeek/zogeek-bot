import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandUserOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { closeCurrentTicket } from '../components';
import { assertTextChannel, isStaff } from '../ticket.channel';
import { getTicket } from '../ticket.service';

const userOption = (option: SlashCommandUserOption) =>
  option.setName('utilisateur').setDescription('Le membre concerné').setRequired(true);

export const ticket: Command = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Gère le ticket de ce salon')
    .addSubcommand((sub) => sub.setName('fermer').setDescription('Ferme ce ticket'))
    .addSubcommand((sub) =>
      sub.setName('ajouter').setDescription('Ajoute un membre au ticket').addUserOption(userOption),
    )
    .addSubcommand((sub) =>
      sub.setName('retirer').setDescription('Retire un membre du ticket').addUserOption(userOption),
    ),
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { channel, options, guildId } = interaction;
    const subcommand = options.getSubcommand();
    if (subcommand === 'fermer') {
      await closeCurrentTicket(interaction);
      return;
    }

    assertTextChannel(channel);
    const current = await getTicket(guildId, channel.id);
    const { config } = await getGuildSettings(guildId);
    if (!isStaff(interaction.member, config)) throw new UserError("Réservé à l'équipe.");
    if (current.closedAt) throw new UserError('Ce ticket est fermé.');
    const target = options.getMember('utilisateur');
    if (!target) throw new UserError("Cet utilisateur n'est pas sur ce serveur.");
    if (target.id === interaction.client.user.id || target.id === current.ownerId) {
      throw new UserError('Cet accès ne peut pas être modifié.');
    }

    if (subcommand === 'ajouter') {
      await channel.permissionOverwrites.edit(target, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      });
      await interaction.reply(`➕ ${target} a été ajouté au ticket.`);
    } else {
      await channel.permissionOverwrites.delete(target);
      await interaction.reply({
        content: `➖ ${target} a été retiré du ticket.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
