import type {
  ChatInputCommandInteraction,
  GuildMember,
  SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../core/errors';
import { parseDuration } from '../../lib/duration';
import { formatDuration } from '../../lib/format';

type Action = 'bannable' | 'kickable' | 'moderatable';

/** Le journal d'audit de Discord limite la raison à 512 caractères, modérateur compris. */
export const reasonOption = (option: SlashCommandStringOption) =>
  option.setName('raison').setDescription('Raison de la sanction').setMaxLength(400);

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

export function readDuration(text: string, minMs: number, maxMs: number): number {
  const duration = parseDuration(text);
  if (duration === null) {
    throw new UserError('Durée invalide. Exemples : `30m`, `2h`, `7j`, `1j 12h`.');
  }
  if (duration < minMs || duration > maxMs) {
    throw new UserError(
      `La durée doit être entre ${formatDuration(minMs)} et ${formatDuration(maxMs)}.`,
    );
  }
  return duration;
}
