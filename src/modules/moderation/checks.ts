import {
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type GuildMember,
  type SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../core/errors';

type Action = 'bannable' | 'kickable' | 'moderatable';

/** À dire quand `member.moderatable` est faux : le rang du bot n'y est alors pour rien. */
export const ADMIN_TIMEOUT =
  "Discord ne permet pas d'exclure temporairement un administrateur. Retire-lui d'abord le rôle qui lui donne cette permission.";
export const isAdmin = (member: GuildMember) =>
  member.permissions.has(PermissionFlagsBits.Administrator);

/** Le journal d'audit de Discord limite la raison à 512 caractères, modérateur compris. */
export const reasonOption = (option: SlashCommandStringOption) =>
  option
    .setName('reason')
    .setDescription("Raison, visible par le membre et dans l'historique")
    .setMaxLength(400);

export const auditReason = (
  interaction: ChatInputCommandInteraction<'cached'>,
  reason: string | null,
) => `${interaction.user.tag} : ${reason ?? 'aucune raison'}`;

export const reasonLine = (reason: string | null) => (reason ? `\n📝 ${reason}` : '');

/**
 * Refuse de sanctionner soi-même, le bot, ou un membre de rang égal ou supérieur.
 * `action` vérifie en plus que le bot est assez haut dans les rôles.
 */
export function assertCanSanction(
  interaction: ChatInputCommandInteraction<'cached'>,
  targetId: string,
  member: GuildMember | null,
  action?: Action,
): void {
  const { guild, user, member: moderator } = interaction;
  if (targetId === user.id)
    throw new UserError('Tu ne peux pas te sanctionner toi-même. Choisis un autre membre.');
  if (targetId === interaction.client.user.id)
    throw new UserError('Je ne peux pas me sanctionner moi-même. Choisis un autre membre.');
  if (targetId === guild.ownerId) {
    throw new UserError(
      'Personne ne peut sanctionner le propriétaire du serveur. Choisis un autre membre.',
    );
  }
  if (!member) return;
  if (
    user.id !== guild.ownerId &&
    moderator.roles.highest.comparePositionTo(member.roles.highest) <= 0
  ) {
    throw new UserError(
      "Ce membre a un rôle égal ou supérieur au tien. Demande à quelqu'un de plus haut placé.",
    );
  }
  if (action && !member[action]) {
    if (action === 'moderatable' && isAdmin(member)) throw new UserError(ADMIN_TIMEOUT);
    throw new UserError(
      'Je ne peux pas agir sur ce membre : mon rôle est trop bas. Il faut le placer au-dessus du sien dans Paramètres du serveur > Rôles.',
    );
  }
}
