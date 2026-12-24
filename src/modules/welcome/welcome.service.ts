import type { GuildMember, PartialGuildMember } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { cut } from '../../lib/format';
import { roleProblem } from '../../lib/roles';

export const DEFAULT_WELCOME = '👋 Bienvenue {membre} sur **{serveur}** ! Nous sommes {nombre}.';

export function fillTemplate(template: string, member: GuildMember | PartialGuildMember): string {
  const values: Record<string, string> = {
    membre: `<@${member.id}>`,
    pseudo: member.user.username,
    serveur: member.guild.name,
    nombre: String(member.guild.memberCount),
  };
  const text = template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
  return cut(text, 2000);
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

export async function giveAutoRole(member: GuildMember): Promise<void> {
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
