import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { customId } from '../../../core/custom-id';
import type { Command } from '../../../core/module';
import { assertCanSend } from '../../../lib/channels';
import { Colors } from '../../../lib/colors';
import { cut } from '../../../lib/format';
import { permissionNames } from '../../../lib/permissions';
import { assertAssignableRole } from '../../../lib/roles';

const ROLE_OPTIONS = ['role1', 'role2', 'role3', 'role4', 'role5'] as const;

const data = new SlashCommandBuilder()
  .setName('roles')
  .setDescription('Envoie dans ce salon un panneau où chacun choisit ses rôles')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .addStringOption((option) =>
    option.setName('title').setDescription('Titre du panneau').setRequired(true).setMaxLength(200),
  );
ROLE_OPTIONS.forEach((name, index) =>
  data.addRoleOption((option) =>
    option
      .setName(name)
      .setDescription(
        index === 0 ? 'Rôle proposé sur le premier bouton' : `Rôle du bouton ${index + 1}`,
      )
      .setRequired(index === 0),
  ),
);
data.addStringOption((option) =>
  option
    .setName('text')
    .setDescription('Texte sous le titre (une consigne simple par défaut)')
    .setMaxLength(1500),
);

export const roles: Command = {
  data,
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { options, member, memberPermissions, channel } = interaction;
    // Gérer les permissions d'un seul salon suffit à voir la commande, mais un rôle vaut partout.
    // Sans l'une ni l'autre, la commande a été ouverte exprès dans Intégrations.
    const { ManageRoles } = PermissionFlagsBits;
    if (memberPermissions.has(ManageRoles) && !member.permissions.has(ManageRoles)) {
      throw new UserError(
        `Il te faut la permission ${permissionNames(['ManageRoles'])} sur tout le serveur, pas seulement dans ce salon. Demande à un administrateur.`,
      );
    }
    if (!channel) throw new UserError('Lance cette commande dans un salon de texte.');
    assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);

    const chosen = new Map(
      ROLE_OPTIONS.map((name) => options.getRole(name))
        .filter((role) => role !== null)
        .map((role) => [role.id, role]),
    );
    for (const role of chosen.values()) assertAssignableRole(member, role);

    const buttons = [...chosen.values()].map((role) =>
      new ButtonBuilder()
        .setCustomId(customId('roles', 'toggle', role.id))
        .setLabel(cut(role.name, 80))
        .setStyle(ButtonStyle.Secondary),
    );
    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle(options.getString('title', true))
      .setDescription(
        options.getString('text') ??
          'Clique sur un bouton pour prendre un rôle. Clique encore pour le retirer.',
      );
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await channel.send({
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)],
    });
    await interaction.editReply(
      '✅ Panneau envoyé. Pour le changer, supprime son message et relance `/roles`.',
    );
  },
};
