import { MessageFlags, PermissionFlagsBits, type Guild, type GuildMember } from 'discord.js';

import { UserError } from '../../core/errors';
import type { Component } from '../../core/module';
import { ReportStatus, type Report } from '../../generated/prisma/client';
import { permissionNames } from '../../lib/permissions';
import { sendPrivate } from '../../lib/private-message';
import { refreshReport } from './report.message';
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

async function notifyReporters(guild: Guild, { id, number }: Report, resolved: boolean) {
  const text = resolved
    ? `✅ L'équipe de **${guild.name}** a traité ton signalement n°${number}. Merci de l'avoir prévenue.`
    : `ℹ️ L'équipe de **${guild.name}** a examiné ton signalement n°${number} et n'y donne pas suite.`;
  for (const reporterId of await getReporters(id, MAX_NOTIFIED)) {
    const member = await guild.members.fetch(reporterId).catch(() => null);
    if (member) await sendPrivate(member, text);
  }
}

/** Applique la décision d'un modérateur et renvoie la réponse à lui montrer. */
export async function decideReport(
  member: GuildMember,
  key: { id: string } | { number: number },
  decision: Decision,
): Promise<{ answer: string; notify: () => Promise<void> }> {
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
    resolve: 'traité. Ses auteurs sont prévenus en privé',
    dismiss: 'classé sans suite. Ses auteurs sont prévenus en privé',
    reopen: 'rouvert',
  }[decision];
  return {
    answer:
      `✅ Signalement n°${report.number} ${done}.` +
      (shown ? '' : "\n⚠️ Je n'ai pas pu modifier son message : il a peut-être été supprimé."),
    notify: () =>
      decision === 'reopen'
        ? Promise.resolve()
        : notifyReporters(guild, report, decision === 'resolve'),
  };
}

const decisionButton = (decision: Decision): Component => ({
  kind: 'button',
  id: decision,
  async execute(interaction, [id = '']) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { answer, notify } = await decideReport(interaction.member, { id }, decision);
    await interaction.editReply(answer);
    await notify();
  },
});

export const decisionButtons = [
  decisionButton('resolve'),
  decisionButton('dismiss'),
  decisionButton('reopen'),
];
