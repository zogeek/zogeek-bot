import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandUserOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { requireMember } from '../../../lib/members';
import { STAFF_ONLY, closeCurrentTicket } from '../components';
import { assertTextChannel, isStaff } from '../ticket.channel';
import { getTicket } from '../ticket.service';

const userOption = (option: SlashCommandUserOption) =>
  option.setName('user').setDescription('Le membre à ajouter ou à retirer').setRequired(true);

export const ticket: Command = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Ferme le ticket de ce salon, ou gère qui y a accès')
    .addSubcommand((sub) =>
      sub.setName('close').setDescription("Ferme ce ticket : seule l'équipe le voit encore"),
    )
    .addSubcommand((sub) =>
      sub.setName('add').setDescription('Ajoute un membre au ticket').addUserOption(userOption),
    )
    .addSubcommand((sub) =>
      sub.setName('remove').setDescription('Retire un membre du ticket').addUserOption(userOption),
    ),
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { channel, options, guildId } = interaction;
    const subcommand = options.getSubcommand();
    if (subcommand === 'close') {
      await closeCurrentTicket(interaction);
      return;
    }

    assertTextChannel(channel);
    const current = await getTicket(guildId, channel.id);
    const { config } = await getGuildSettings(guildId);
    if (!isStaff(interaction.member, config)) throw new UserError(STAFF_ONLY);
    if (current.closedAt)
      throw new UserError("Ce ticket est fermé. Rouvre-le d'abord avec le bouton **Rouvrir**.");
    const target = requireMember(options.getMember('user'));
    if (target.id === interaction.client.user.id || target.id === current.ownerId) {
      throw new UserError(
        "L'auteur du ticket et moi devons garder notre accès. Choisis un autre membre.",
      );
    }

    if (subcommand === 'add') {
      await interaction.deferReply();
      await channel.permissionOverwrites.edit(target, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      });
      await interaction.editReply(`➕ ${target} a été ajouté au ticket.`);
    } else {
      // Discord répondrait par une erreur : il n'y a pas de permission à retirer.
      if (!channel.permissionOverwrites.cache.has(target.id)) {
        throw new UserError(
          isStaff(target, config)
            ? `${target} voit ce ticket par son rôle. Pour lui retirer l'accès, retire-lui ce rôle.`
            : `${target} n'a pas été ajouté à ce ticket. Choisis un membre ajouté avec \`/ticket add\`.`,
        );
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await channel.permissionOverwrites.delete(target);
      await interaction.editReply(`➖ ${target} a été retiré du ticket.`);
    }
  },
};
