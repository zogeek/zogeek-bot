import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { cancelTask } from '../../core/scheduler';
import { prisma } from '../../database/client';
import type { Announcement, AnnouncementRepeat, Prisma } from '../../generated/prisma/client';
import { paginate } from '../../lib/pagination';
import { parisInstant, parisParts } from '../../lib/paris-time';
import { lockAnnouncement, publishTask, schedulePublication } from './publish';
import { firstRun, nextRun, type readDate } from './schedule';

/** Limite de Discord pour une liste proposée. */
export const MAX_ANNOUNCEMENTS = 25;

const GONE = "Cette annonce n'existe plus. Regarde celles qui restent avec `/announce list`.";
const PAST =
  "L'heure choisie est passée pendant que tu écrivais. Relance `/announce create` avec une heure à venir.";

function cleanContent(content: string): string {
  const text = content.trim();
  if (!text) throw new UserError("Le texte de l'annonce ne peut pas être vide. Écris-en un.");
  return text;
}

async function lockOwn(tx: Prisma.TransactionClient, guildId: string, id: string) {
  const row = await lockAnnouncement(tx, id);
  if (row?.guildId !== guildId) throw new UserError(GONE);
  return row;
}

export async function createAnnouncement(
  data: Pick<
    Announcement,
    'guildId' | 'channelId' | 'roleId' | 'content' | 'repeat' | 'createdBy'
  > & { minute?: number },
  runAt: Date,
  now = new Date(),
): Promise<Announcement> {
  const content = cleanContent(data.content);
  if (runAt <= now) throw new UserError(PAST);
  const { day, hour, minute } = parisParts(runAt);
  const { guildId } = data;
  // Crée la ligne GuildConfig au besoin : elle sert de verrou pour ne pas dépasser la limite.
  await getGuildSettings(guildId);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "GuildConfig" WHERE "guildId" = ${guildId} FOR UPDATE`;
    if ((await tx.announcement.count({ where: { guildId } })) >= MAX_ANNOUNCEMENTS) {
      throw new UserError(
        `Il y a déjà ${MAX_ANNOUNCEMENTS} annonces, le maximum. Supprimes-en une avec \`/announce delete\`.`,
      );
    }
    const row = await tx.announcement.create({
      data: { ...data, content, nextRunAt: runAt, day, minute: data.minute ?? hour * 60 + minute },
    });
    await schedulePublication(tx, row, runAt);
    return row;
  });
}

/** `version` : celle affichée dans le formulaire, pour ne pas écraser le travail d'un autre. */
export async function updateContent(
  guildId: string,
  id: string,
  version: number,
  text: string,
  changedBy: string,
): Promise<Announcement> {
  const content = cleanContent(text);
  return prisma.$transaction(async (tx) => {
    const row = await lockOwn(tx, guildId, id);
    if (row.version !== version) {
      throw new UserError(
        "Quelqu'un d'autre a modifié cette annonce pendant que tu écrivais. Relance `/announce edit` pour partir de son texte.",
      );
    }
    return tx.announcement.update({
      where: { id },
      data: { content, version: { increment: 1 }, createdBy: changedBy },
    });
  });
}

export interface ScheduleChange {
  minute?: number;
  date?: ReturnType<typeof readDate>;
  repeat?: AnnouncementRepeat;
  channelId?: string;
  /** Membre qui répond maintenant de l'annonce. */
  changedBy?: string;
}

/** Change le moment ou le salon. Ce qui n'est pas donné reste, et une annonce arrêtée repart. */
export async function reschedule(
  guildId: string,
  id: string,
  change: ScheduleChange,
  now = new Date(),
): Promise<Announcement> {
  return prisma.$transaction(async (tx) => {
    const row = await lockOwn(tx, guildId, id);
    const minute = change.minute ?? row.minute;
    const repeat = change.repeat ?? row.repeat;
    const restart = change.date !== undefined || row.nextRunAt === null;

    let runAt: Date;
    let { day } = row;
    if (restart || !row.nextRunAt) {
      runAt = firstRun(minute, change.date ?? null, now);
      ({ day } = parisParts(runAt));
    } else {
      // Même jour, à la nouvelle heure. Si elle est passée, la date suivante.
      const sameDay = parisInstant(parisParts(row.nextRunAt), minute);
      if (repeat !== row.repeat) ({ day } = parisParts(sameDay));
      runAt =
        sameDay > now
          ? sameDay
          : (nextRun(sameDay, { repeat, minute, day }, now) ?? firstRun(minute, null, now));
    }
    const updated = await tx.announcement.update({
      where: { id },
      data: {
        minute,
        repeat,
        day,
        nextRunAt: runAt,
        problem: null,
        createdBy: change.changedBy,
        ...(change.channelId ? { channelId: change.channelId } : {}),
      },
    });
    await schedulePublication(tx, updated, runAt);
    return updated;
  });
}

export async function deleteAnnouncement(guildId: string, id: string): Promise<Announcement> {
  return prisma.$transaction(async (tx) => {
    const row = await lockOwn(tx, guildId, id);
    await tx.announcement.delete({ where: { id } });
    await cancelTask(publishTask, id, tx);
    return row;
  });
}

export async function getAnnouncement(guildId: string, id: string): Promise<Announcement> {
  const row = await prisma.announcement.findFirst({ where: { id, guildId } });
  if (!row) throw new UserError(GONE);
  return row;
}

/** Les annonces arrêtées d'abord : elles attendent une décision. */
const ORDER: Prisma.AnnouncementOrderByWithRelationInput[] = [
  { nextRunAt: { sort: 'asc', nulls: 'first' } },
  { id: 'asc' },
];

export function getAnnouncements(guildId: string) {
  return prisma.announcement.findMany({ where: { guildId }, orderBy: ORDER });
}

export async function listAnnouncements(guildId: string, size: number, page: number) {
  const all = await getAnnouncements(guildId);
  const pages = paginate(all.length, size, page);
  return { total: all.length, pages, rows: all.slice(pages.skip, pages.skip + size) };
}
