import {
  MessageFlags,
  PermissionFlagsBits,
  hyperlink,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
} from 'discord.js';

import { UserError } from '../../core/errors';
import type { Component } from '../../core/module';
import { ReportStatus, type Report } from '../../generated/prisma/client';
import { plural } from '../../lib/format';
import { describeMember } from '../../lib/members';
import { permissionNames } from '../../lib/permissions';
import { sendPrivate } from '../../lib/private-message';
import { postLink, refreshReport } from './report.message';
import { closeReport, findReport, getReporters, reopenReport } from './report.service';

export type Decision = 'resolve' | 'dismiss' | 'reopen';

/** Discord peut bloquer un bot qui écrit en privé à trop de monde à la suite. */
const MAX_NOTIFIED = 10;

/** Le salon d'un signalement dit qui peut le lire. S'il est supprimé, ceux qui gèrent le serveur. */
export function canSeeReports(member: GuildMember, channelId: string): boolean {
  const channel = member.guild.channels.cache.get(channelId);
  return channel
    ? channel.permissionsFor(member).has(PermissionFlagsBits.ViewChannel)
    : member.permissions.has(PermissionFlagsBits.ManageGuild);
}

/** Prévient les auteurs, et dit au modérateur combien l'ont été. */
async function notifyReporters(
  guild: Guild,
  { id, number, targetId, sourceId, messageId }: Report,
  resolved: boolean,
): Promise<string> {
  const { total, userIds } = await getReporters(id, MAX_NOTIFIED);
  if (total === 0) return "ℹ️ Personne à prévenir : ses auteurs ont été effacés avec l'ancienneté.";
  const answer = resolved
    ? `✅ L'équipe de **${guild.name}** a traité ton signalement n°${number}. Merci de l'avoir prévenue.`
    : `ℹ️ L'équipe de **${guild.name}** a examiné ton signalement n°${number} et n'y donne pas suite.`;
  // La réponse peut arriver des jours après : un numéro seul ne rappelle rien.
  const lines = [answer, `**Membre signalé :** ${await describeMember(guild.client, targetId)}`];
  if (sourceId && messageId) {
    const link = postLink(guild.id, sourceId, messageId);
    lines.push(`**Message :** ${hyperlink('Voir le message', link)}`);
  }
  const text = lines.join('\n');
  let reached = 0;
  for (const reporterId of userIds) {
    const member = await guild.members.fetch(reporterId).catch(() => null);
    if (member && (await sendPrivate(member, text))) reached++;
  }
  const notified = `${plural(reached, 'auteur prévenu', 'auteurs prévenus')} en privé`;
  if (reached === total) return `📨 ${notified}.`;
  const missed = userIds.length - reached;
  const why = [
    missed > 0 &&
      plural(
        missed,
        'est parti ou a fermé ses messages privés',
        'sont partis ou ont fermé leurs messages privés',
      ),
    total > MAX_NOTIFIED && `je n'écris qu'aux ${MAX_NOTIFIED} premiers`,
  ].filter(Boolean);
  return `ℹ️ ${notified} sur ${total} : ${why.join(', et ')}.`;
}

/** Applique la décision d'un modérateur et renvoie la réponse à lui montrer. */
async function decideReport(
  member: GuildMember,
  key: { id: string } | { number: number },
  decision: Decision,
): Promise<{ answer: string; notify: () => Promise<string | null> }> {
  const { guild } = member;
  // Un bouton n'hérite pas des permissions de la commande.
  if (!member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames(['ModerateMembers'])} pour répondre à un signalement.`,
    );
  }
  const report = await findReport(guild.id, key);
  if (!canSeeReports(member, report.channelId)) {
    throw new UserError(
      "Tu n'as pas accès au salon de ce signalement. Demande à quelqu'un qui le voit.",
    );
  }
  if (report.targetId === member.id && member.id !== guild.ownerId) {
    throw new UserError(
      "Ce signalement te concerne. Laisse quelqu'un d'autre de l'équipe y répondre.",
    );
  }

  if (decision === 'reopen') await reopenReport(report);
  else {
    await closeReport(
      report,
      decision === 'resolve' ? ReportStatus.RESOLVED : ReportStatus.DISMISSED,
      member.id,
    );
  }
  const shown = await refreshReport(guild, report.id);
  const done = {
    resolve: 'traité',
    dismiss: 'classé sans suite',
    reopen: 'rouvert',
  }[decision];
  return {
    answer:
      `✅ Signalement n°${report.number} ${done}.` +
      (shown ? '' : "\n⚠️ Je n'ai pas pu modifier son message : il a peut-être été supprimé."),
    notify: () =>
      decision === 'reopen'
        ? Promise.resolve(null)
        : notifyReporters(guild, report, decision === 'resolve'),
  };
}

/** Applique la décision et y répond, après un `deferReply` privé. */
export async function answerDecision(
  interaction: ButtonInteraction<'cached'> | ChatInputCommandInteraction<'cached'>,
  key: { id: string } | { number: number },
  decision: Decision,
): Promise<void> {
  const { answer, notify } = await decideReport(interaction.member, key, decision);
  // Sans attendre les messages privés, qui peuvent être lents.
  await interaction.editReply(answer);
  const note = await notify();
  if (note) await interaction.editReply(`${answer}\n${note}`);
}

const decisionButton = (decision: Decision): Component => ({
  kind: 'button',
  id: decision,
  async execute(interaction, [id = '']) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await answerDecision(interaction, { id }, decision);
  },
});

export const decisionButtons = [
  decisionButton('resolve'),
  decisionButton('dismiss'),
  decisionButton('reopen'),
];
