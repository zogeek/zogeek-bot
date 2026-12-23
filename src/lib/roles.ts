import { PermissionFlagsBits, type GuildMember, type Role } from 'discord.js';

import { UserError } from '../core/errors';

/** Un rôle distribué automatiquement ne doit donner aucun de ces pouvoirs. */
const SENSITIVE = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MentionEveryone,
];

/** Vérifie qu'un rôle peut être distribué par le bot à la demande de `member`. */
export function assertAssignableRole(member: GuildMember, role: Role): void {
  if (role.id === role.guild.id || role.managed) {
    throw new UserError(`Le rôle ${role} ne peut pas être distribué.`);
  }
  if (!role.editable) {
    throw new UserError(`Je ne peux pas donner ${role} : mon rôle doit être au-dessus.`);
  }
  if (role.permissions.any(SENSITIVE)) {
    throw new UserError(`${role} donne des permissions sensibles, je refuse de le distribuer.`);
  }
  if (member.id !== role.guild.ownerId && member.roles.highest.comparePositionTo(role) <= 0) {
    throw new UserError(`${role} est égal ou supérieur à ton rôle le plus haut.`);
  }
}
