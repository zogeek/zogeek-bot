import { PermissionFlagsBits, type GuildMember, type Role } from 'discord.js';

import { UserError } from '../core/errors';
import { permissionNames } from './permissions';

/** Un rôle distribué automatiquement ne doit donner aucun de ces pouvoirs. */
export const SENSITIVE = [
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

/** Raison pour laquelle le bot ne doit pas distribuer ce rôle, ou `null` si tout va bien. */
export function roleProblem(role: Role): string | null {
  if (role.id === role.guild.id || role.managed) {
    return `Le rôle ${role} ne peut pas être distribué : il est réservé à Discord ou à un bot. Choisis-en un autre.`;
  }
  if (!role.editable) {
    return `Je ne peux pas donner ${role} : mon rôle est trop bas. Il faut le placer au-dessus dans Paramètres du serveur > Rôles.`;
  }
  if (role.permissions.any(SENSITIVE)) {
    return `${role} donne des permissions sensibles, je refuse de le distribuer. Il faut un rôle sans pouvoir de modération.`;
  }
  return null;
}

/** À revérifier au moment de donner le rôle : ses permissions ont pu changer. */
export function assertDistributable(role: Role): void {
  const problem = roleProblem(role);
  if (problem) throw new UserError(problem);
}

/** Vérifie que `member` a le droit de faire distribuer ce rôle par le bot. */
export function assertAssignableRole(member: GuildMember, role: Role): void {
  assertDistributable(role);
  assertAbove(member, role);
}

/**
 * Pour un réglage ouvert à qui gère le serveur, et qui fait donner un rôle par le bot. Sans la
 * permission de gérer les rôles, il permettrait de se donner un rôle, par exemple avec un objet
 * gratuit de la boutique.
 */
export function assertMayDistribute(member: GuildMember, role: Role): void {
  if (!member.permissions.has(PermissionFlagsBits.ManageRoles)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames(['ManageRoles'])} pour choisir un rôle que je donnerai. Demande à un administrateur.`,
    );
  }
  assertAssignableRole(member, role);
}

/** Discord interdit de donner ou de retirer un rôle placé au niveau du sien ou plus haut. */
export function assertAbove(member: GuildMember, role: Role): void {
  if (member.id !== role.guild.ownerId && member.roles.highest.comparePositionTo(role) <= 0) {
    throw new UserError(
      `${role} est égal ou supérieur à ton rôle le plus haut. Choisis un rôle placé plus bas que le tien.`,
    );
  }
}
