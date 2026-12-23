import type {
  ChatInputCommandInteraction,
  GuildMember,
  SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../core/errors';

type Action = 'bannable' | 'kickable' | 'moderatable';

/** Le journal d'audit de Discord limite la raison à 512 caractères, modérateur compris. */
export const reasonOption = (option: SlashCommandStringOption) =>
  option.setName('reason').setDescription('Raison de la sanction').setMaxLength(400);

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
  if (targetId === user.id) throw new UserError('Tu ne peux pas te sanctionner toi-même !');
  if (targetId === interaction.client.user.id)
    throw new UserError('Je ne peux pas me sanctionner !');
  if (targetId === guild.ownerId) {
    throw new UserError('Tu ne peux pas sanctionner le propriétaire du serveur.');
  }
  if (!member) return;
  if (
    user.id !== guild.ownerId &&
    moderator.roles.highest.comparePositionTo(member.roles.highest) <= 0
  ) {
    throw new UserError('Ce membre a un rôle égal ou supérieur au tien.');
  }
  if (action && !member[action]) {
    throw new UserError(
      'Je ne peux pas agir sur ce membre : mon rôle doit être au-dessus du sien.',
    );
  }
}
