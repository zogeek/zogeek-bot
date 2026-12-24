import { escapeMarkdown, type GuildMember, type PartialGuildMember } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { BurstLimiter, RateLimiter } from '../../core/rate-limiter';
import { MINUTE_MS } from '../../lib/duration';
import { cut, formatNumber } from '../../lib/format';
import { roleProblem } from '../../lib/roles';
import { fillVariables } from '../../lib/template';

export const DEFAULT_WELCOME = '👋 Bienvenue {membre} sur **{serveur}** ! Nous sommes {nombre}.';

/** Utilisables dans les messages de bienvenue et de départ. */
export const VARIABLES = ['membre', 'pseudo', 'serveur', 'nombre'] as const;

/** Messages de bienvenue par minute et par serveur, et autant de messages de départ. */
export const MAX_PER_MINUTE = 10;
/** Une vague de faux comptes remplirait le salon. Les rôles automatiques ne sont pas concernés. */
const perGuild = new BurstLimiter(MAX_PER_MINUTE, MINUTE_MS);
/** Un membre qui part et revient sans arrêt n'est annoncé qu'une fois. */
const perMember = new RateLimiter();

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
  const key = `${kind}:${member.guild.id}`;
  if (perMember.hit(`${key}:${member.id}`, 10 * MINUTE_MS) > 0 || perGuild.hit(key) > 0) return;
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
