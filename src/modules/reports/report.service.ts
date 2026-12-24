import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { discordTransaction, prisma } from '../../database/client';
import {
  ReportStatus,
  type Prisma,
  type Report,
  type ReportEntry,
} from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';
import { paginate } from '../../lib/pagination';

/** Au-delà, un seul membre pourrait noyer le salon de l'équipe. */
export const MAX_PER_DAY = 10;
/** Raisons affichées au plus dans un signalement. */
const MAX_SHOWN = 10;
/** Durée de conservation des auteurs et des raisons après la décision. */
export const KEEP_DAYS = 180;

export interface NewReport {
  guildId: string;
  /** Salon de l'équipe. */
  channelId: string;
  reporterId: string;
  targetId: string;
  reason: string | null;
  message?: { id: string; channelId: string };
}

export interface ReportDetails {
  report: Report;
  /** Les plus anciens d'abord. */
  entries: ReportEntry[];
  /** Nombre de membres qui ont signalé, même au-delà de ceux de `entries`. */
  total: number;
  /** Autres signalements du même membre, sans ceux classés sans suite. */
  others: number;
}

/** Signalement de ce message, avec celui du membre s'il l'a déjà envoyé. */
async function lockByMessage(
  tx: Prisma.TransactionClient,
  guildId: string,
  messageId: string,
  reporterId: string,
) {
  // Verrou : une décision prise en même temps attend, et ce nouvel auteur en sera prévenu.
  await tx.$queryRaw`SELECT "id" FROM "Report" WHERE "guildId" = ${guildId} AND "messageId" = ${messageId} FOR UPDATE`;
  return tx.report.findUnique({
    where: { guildId_messageId: { guildId, messageId } },
    include: { entries: { where: { reporterId } } },
  });
}

/**
 * Enregistre un signalement, puis le publie. Si Discord refuse, rien n'est gardé.
 * Un message déjà signalé par un autre garde un seul signalement : `joined` est alors vrai et
 * `publish` n'est pas appelé.
 */
export async function addReport(
  { reporterId, reason, message, ...data }: NewReport,
  publish: (id: string, tx: Prisma.TransactionClient) => Promise<PublishedPost>,
): Promise<{ report: Report; joined: boolean }> {
  const { guildId, targetId } = data;
  let post: PublishedPost | undefined;
  try {
    return await discordTransaction(async (tx) => {
      // Un à la fois par serveur : numéros uniques, et un seul signalement par message.
      const lock = `report:${guildId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const existing = message
        ? await lockByMessage(tx, guildId, message.id, reporterId)
        : await tx.report.findFirst({
            where: {
              guildId,
              targetId,
              messageId: null,
              status: ReportStatus.OPEN,
              entries: { some: { reporterId } },
            },
            include: { entries: { where: { reporterId } } },
          });
      if (existing && existing.entries.length > 0) {
        throw new UserError(
          existing.status === ReportStatus.OPEN
            ? `Tu l'as déjà signalé : c'est le signalement n°${existing.number}. L'équipe va le regarder. ${
                message
                  ? 'Pour ajouter un détail, utilise `/report`.'
                  : "Pour ajouter un détail, signale le message en cause par un clic droit, ou écris directement à l'équipe."
              }`
            : `L'équipe a déjà répondu à ton signalement n°${existing.number}. S'il y a du nouveau, utilise \`/report\`.`,
        );
      }
      if (existing && existing.status !== ReportStatus.OPEN) {
        throw new UserError(
          "L'équipe a déjà examiné ce message. S'il y a du nouveau, utilise `/report`.",
        );
      }
      const recent = await tx.reportEntry.count({
        where: {
          reporterId,
          createdAt: { gt: new Date(Date.now() - DAY_MS) },
          report: { guildId },
        },
      });
      if (recent >= MAX_PER_DAY) {
        throw new UserError(
          `Tu as déjà envoyé ${MAX_PER_DAY} signalements en 24 heures. Si c'est urgent, écris directement à l'équipe.`,
        );
      }
      if (existing) {
        await tx.reportEntry.create({ data: { reportId: existing.id, reporterId, reason } });
        return { report: existing, joined: true };
      }

      const last = await tx.report.aggregate({ where: { guildId }, _max: { number: true } });
      const { id } = await tx.report.create({
        data: {
          ...data,
          number: (last._max.number ?? 0) + 1,
          messageId: message?.id,
          sourceId: message?.channelId,
          entries: { create: { reporterId, reason } },
        },
      });
      post = await publish(id, tx);
      const report = await tx.report.update({ where: { id }, data: { postId: post.id } });
      return { report, joined: false };
    });
  } catch (error) {
    // Ne pas laisser un message dont les boutons ne marcheraient pas.
    await post?.delete().catch((deleteError: unknown) => {
      logger.warn({ err: deleteError, guildId }, 'Message de signalement orphelin');
    });
    throw error;
  }
}

export interface PublishedPost {
  id: string;
  delete: () => Promise<unknown>;
}

/** Tout ce qu'affiche un signalement, ou `null` s'il n'existe pas. */
export async function getDetails(
  id: string,
  tx: Prisma.TransactionClient = prisma,
): Promise<ReportDetails | null> {
  const found = await tx.report.findUnique({
    where: { id },
    include: {
      entries: { orderBy: [{ createdAt: 'asc' }, { reporterId: 'asc' }], take: MAX_SHOWN },
      _count: { select: { entries: true } },
    },
  });
  if (!found) return null;
  const { entries, _count, ...report } = found;
  const others = await tx.report.count({
    where: {
      guildId: report.guildId,
      targetId: report.targetId,
      id: { not: id },
      status: { not: ReportStatus.DISMISSED },
    },
  });
  return { report, entries, total: _count.entries, others };
}

export async function findReport(
  guildId: string,
  key: { id: string } | { number: number },
): Promise<Report> {
  const report = await prisma.report.findFirst({ where: { guildId, ...key } });
  if (!report) {
    throw new UserError("Ce signalement n'existe pas. Regarde les numéros avec `/reports list`.");
  }
  return report;
}

/** Prend une décision. Si deux modérateurs répondent ensemble, une seule est retenue. */
export async function closeReport(
  { id, number }: Report,
  status: typeof ReportStatus.RESOLVED | typeof ReportStatus.DISMISSED,
  handledBy: string,
): Promise<void> {
  const { count } = await prisma.report.updateMany({
    where: { id, status: ReportStatus.OPEN },
    data: { status, handledBy, handledAt: new Date() },
  });
  if (count === 0) {
    throw new UserError(
      `Le signalement n°${number} est déjà traité. Pour changer la décision, rouvre-le avec le bouton de son message.`,
    );
  }
}

export async function reopenReport({ id, number }: Report): Promise<void> {
  const { count } = await prisma.report.updateMany({
    where: { id, status: { not: ReportStatus.OPEN } },
    data: { status: ReportStatus.OPEN, handledBy: null, handledAt: null },
  });
  if (count === 0) throw new UserError(`Le signalement n°${number} est déjà ouvert.`);
}

export async function movePost(id: string, channelId: string, postId: string): Promise<void> {
  await prisma.report.update({ where: { id }, data: { channelId, postId } });
}

/** Membres à prévenir de la décision, les premiers d'abord. */
export async function getReporters(
  reportId: string,
  limit: number,
): Promise<{ total: number; userIds: string[] }> {
  const total = await prisma.reportEntry.count({ where: { reportId } });
  const entries = await prisma.reportEntry.findMany({
    where: { reportId },
    orderBy: [{ createdAt: 'asc' }, { reporterId: 'asc' }],
    take: limit,
  });
  return { total, userIds: entries.map(({ reporterId }) => reporterId) };
}

/** Signalements à traiter, les plus anciens d'abord, parmi les salons acceptés par `canSee`. */
export async function getOpenReports(
  guildId: string,
  canSee: (channelId: string) => boolean,
  size: number,
  page: number,
) {
  const open = { guildId, status: ReportStatus.OPEN };
  const channels = await prisma.report.groupBy({ by: ['channelId'], where: open });
  const visible = channels.map(({ channelId }) => channelId).filter(canSee);
  const where = { ...open, channelId: { in: visible } };
  const total = await prisma.report.count({ where });
  const pages = paginate(total, size, page);
  const reports = await prisma.report.findMany({
    where,
    orderBy: { number: 'asc' },
    skip: pages.skip,
    take: size,
    include: {
      entries: { orderBy: [{ createdAt: 'asc' }, { reporterId: 'asc' }], take: 1 },
      _count: { select: { entries: true } },
    },
  });
  return { total, pages, reports };
}

/**
 * Efface qui a signalé et pourquoi, longtemps après la décision. Le signalement reste, pour ne pas
 * réutiliser son numéro et compter les précédents du membre signalé.
 */
export async function forgetReporters(now = new Date()): Promise<number> {
  const { count } = await prisma.reportEntry.deleteMany({
    where: {
      report: {
        status: { not: ReportStatus.OPEN },
        handledAt: { lt: new Date(now.getTime() - KEEP_DAYS * DAY_MS) },
      },
    },
  });
  return count;
}
