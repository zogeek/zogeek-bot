import { escapeMarkdown, type GuildMember, type PartialGuildMember } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { cut, formatNumber } from '../../lib/format';
import { roleProblem } from '../../lib/roles';
import { fillVariables } from '../../lib/template';

export const DEFAULT_WELCOME = '👋 Bienvenue {membre} sur **{serveur}** ! Nous sommes {nombre}.';

/** Utilisables dans les messages de bienvenue et de départ. */
export const VARIABLES = ['membre', 'pseudo', 'serveur', 'nombre'] as const;

export function fillTemplate(template: string, member: GuildMember | PartialGuildMember): string {
  const values: Record<(typeof VARIABLES)[number], string> = {
    membre: `<@${member.id}>`,
    pseudo: escapeMarkdown(member.user.username),
    serveur: member.guild.name,
    nombre: formatNumber(member.guild.memberCount),
  };
  return cut(fillVariables(template, values), 2000);
}

export async function sendWelcome(
  member: GuildMember | PartialGuildMember,
  kind: 'welcomeMessage' | 'goodbyeMessage',
): Promise<void> {
  const { config } = await getGuildSettings(member.guild.id);
  const template = config[kind];
  if (!config.welcomeChannel || !template) return;
  const channel = member.guild.channels.cache.get(config.welcomeChannel);
  if (!channel?.isSendable()) return;
  await channel.send({
    content: fillTemplate(template, member),
    allowedMentions: { users: [member.id] },
  });
}

/**
 * Un rôle dispense d'accepter les règles du serveur : si Discord les demande, l'attendre.
 * `giveRoleAfterRules` prend alors le relais.
 */
export async function giveAutoRole(member: GuildMember): Promise<void> {
  if (member.pending) return;
  const { config } = await getGuildSettings(member.guild.id);
  if (!config.autoRole || member.user.bot) return;
  const role = member.guild.roles.cache.get(config.autoRole);
  const problem = role ? roleProblem(role) : "Le rôle n'existe plus.";
  if (!role || problem) {
    logger.warn({ guildId: member.guild.id, problem }, 'Rôle automatique impossible à donner');
    return;
  }
  await member.roles.add(role, 'Rôle automatique');
}

/** `pending` est inconnu pour un membre absent du cache : son rôle a pu lui être retiré exprès. */
export async function giveRoleAfterRules(
  before: GuildMember | PartialGuildMember,
  after: GuildMember,
): Promise<void> {
  if (before.pending === true && !after.pending) await giveAutoRole(after);
}
