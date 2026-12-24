import {
  EmbedBuilder,
  TimestampStyles,
  escapeMarkdown,
  roleMention,
  time,
  type Guild,
  type GuildMember,
  type Role,
} from 'discord.js';

import { Colors } from '../../lib/colors';
import { describeMember, nameOf } from '../../lib/members';
import { sendPrivate } from '../../lib/private-message';
import { sendLog } from '../logs/log.service';

/** En privé, une mention de rôle ne s'affiche pas : écrire son nom. */
const roleName = (role: Role | undefined) => `**${escapeMarkdown(role?.name ?? 'temporaire')}**`;

/** Le journal d'audit ne recopie pas les rôles donnés par le bot : l'écrire ici. */
export async function announceStart(
  member: GuildMember,
  role: Role,
  details: { expiresAt: Date; givenBy: string; reason: string | null; moved: boolean },
): Promise<void> {
  const { expiresAt, givenBy, reason, moved } = details;
  const lines = [
    `**Cible :** ${member} · ${nameOf(member.user)}`,
    `**Rôle :** ${role}`,
    `**Fin :** ${time(expiresAt, TimestampStyles.ShortDateTime)}`,
    `**Par :** ${await describeMember(member.client, givenBy)}`,
  ];
  if (reason) lines.push(`**Raison :** ${reason}`);
  await sendLog(
    member.guild,
    new EmbedBuilder()
      .setColor(moved ? Colors.warning : Colors.success)
      .setTitle(moved ? '⏳ Fin de rôle temporaire déplacée' : '⏳ Rôle temporaire donné')
      .setDescription(lines.join('\n')),
  );
  const until = `${time(expiresAt, TimestampStyles.LongDateTime)} (${time(expiresAt, TimestampStyles.RelativeTime)})`;
  const server = `**${escapeMarkdown(member.guild.name)}**`;
  await sendPrivate(
    member,
    moved
      ? `⏳ Sur ${server}, la fin de ton rôle ${roleName(role)} a changé : tu l'as jusqu'au ${until}.`
      : `⏳ Sur ${server}, tu as reçu le rôle ${roleName(role)} jusqu'au ${until}.`,
  );
}

export async function announceEnd(member: GuildMember, roleId: string): Promise<void> {
  const { guild } = member;
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.neutral)
      .setTitle('⌛ Rôle temporaire terminé')
      .setDescription(
        `**Cible :** ${member} · ${nameOf(member.user)}\n**Rôle :** ${roleMention(roleId)}`,
      ),
  );
  await sendPrivate(
    member,
    `⌛ Ton rôle ${roleName(guild.roles.cache.get(roleId))} sur **${escapeMarkdown(guild.name)}** est terminé.`,
  );
}

/** Le membre avait reçu une date de fin : lui dire qu'elle ne tient plus. `member` : null s'il est parti. */
export async function announceRemoval(
  guild: Guild,
  role: Role,
  details: { userId: string; member: GuildMember | null; removedBy: string },
): Promise<void> {
  const { userId, member, removedBy } = details;
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.danger)
      .setTitle('➖ Rôle temporaire retiré avant la fin')
      .setDescription(
        `**Cible :** ${await describeMember(guild.client, userId)}\n**Rôle :** ${role}\n**Par :** ${await describeMember(guild.client, removedBy)}`,
      ),
  );
  if (!member) return;
  await sendPrivate(
    member,
    `➖ L'équipe de **${escapeMarkdown(guild.name)}** t'a retiré le rôle ${roleName(role)} avant sa date de fin.`,
  );
}

/** Personne n'a lancé de commande : sans ce message, le membre garderait le rôle en silence. */
export async function reportStuck(guild: Guild, userId: string, roleId: string): Promise<void> {
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.danger)
      .setTitle('⚠️ Rôle temporaire non retiré')
      .setDescription(
        `**Cible :** ${await describeMember(guild.client, userId)}\n**Rôle :** ${roleMention(roleId)}\n` +
          "Discord refuse que je le retire. Vérifie que mon rôle est au-dessus et que j'ai la permission **Gérer les rôles**. Je réessaie pendant 4 heures au plus ; ensuite, retire-le à la main.",
      ),
  );
}
