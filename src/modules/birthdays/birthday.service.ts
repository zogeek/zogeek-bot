import { prisma } from '../../database/client';
import type { Prisma } from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';
import { celebratedOn, daysUntil, today, type Birthdate } from './calendar';

/** Moins d'un an : l'anniversaire suivant tombe toujours après, même un 29 février. */
const MIN_GAP_MS = 330 * DAY_MS;

const gapStart = (now: Date) => new Date(now.getTime() - MIN_GAP_MS);
/** Sinon, changer de date chaque jour donnerait une annonce et le rôle chaque jour. */
const notRecentlyCelebrated = (now: Date): Prisma.BirthdayWhereInput => ({
  OR: [{ celebratedAt: null }, { celebratedAt: { lt: gapStart(now) } }],
});

/** Enregistre la date. `skipped` : la prochaine fête est trop proche de la dernière. */
export async function saveBirthday(
  guildId: string,
  userId: string,
  date: Birthdate,
  now = new Date(),
): Promise<{ skipped: boolean }> {
  const { day, month } = date;
  const { celebratedAt } = await prisma.birthday.upsert({
    where: { guildId_userId: { guildId, userId } },
    create: { guildId, userId, day, month },
    update: { day, month },
  });
  const next = now.getTime() + daysUntil(date, today(now)) * DAY_MS;
  return { skipped: celebratedAt !== null && next - celebratedAt.getTime() < MIN_GAP_MS };
}

/**
 * Efface la date. Si elle vient d'être fêtée, seul le jour de cette fête est gardé, le temps
 * qu'un nouvel anniversaire soit possible. Renvoie faux s'il n'y avait pas de date.
 */
export async function forgetBirthday(
  guildId: string,
  userId: string,
  now = new Date(),
): Promise<boolean> {
  const where = { guildId, userId, day: { not: null } };
  const deleted = await prisma.birthday.deleteMany({
    where: { ...where, ...notRecentlyCelebrated(now) },
  });
  if (deleted.count > 0) return true;
  const cleared = await prisma.birthday.updateMany({ where, data: { day: null, month: null } });
  return cleared.count > 0;
}

/** Retire les lignes sans date, une fois qu'elles ne servent plus. */
export async function purgeForgotten(now: Date): Promise<void> {
  await prisma.birthday.deleteMany({
    where: { day: null, celebratedAt: { lt: gapStart(now) } },
  });
}

const dueWhere = (guildId: string, now: Date): Prisma.BirthdayWhereInput => ({
  guildId,
  AND: [{ OR: celebratedOn(today(now)) }, notRecentlyCelebrated(now)],
});

/** Membres à fêter maintenant. */
export async function getDue(guildId: string, now: Date, limit: number): Promise<string[]> {
  const rows = await prisma.birthday.findMany({
    where: dueWhere(guildId, now),
    orderBy: { userId: 'asc' },
    take: limit,
    select: { userId: true },
  });
  return rows.map(({ userId }) => userId);
}

/** Marque ces membres comme fêtés. Un même membre n'est renvoyé qu'à un seul appel. */
export async function claimDue(
  tx: Prisma.TransactionClient,
  guildId: string,
  userIds: string[],
  now: Date,
): Promise<string[]> {
  const rows = await tx.birthday.updateManyAndReturn({
    where: { ...dueWhere(guildId, now), userId: { in: userIds } },
    data: { celebratedAt: now },
    select: { userId: true },
  });
  return rows.map(({ userId }) => userId).sort();
}

export interface Upcoming extends Birthdate {
  userId: string;
  days: number;
}

/** Tous les anniversaires du serveur, le plus proche d'abord. */
export async function getUpcoming(guildId: string, now = new Date()): Promise<Upcoming[]> {
  const rows = await prisma.birthday.findMany({
    where: { guildId, day: { not: null } },
    orderBy: { userId: 'asc' },
  });
  const current = today(now);
  return rows
    .flatMap(({ userId, day, month }) =>
      day && month ? [{ userId, day, month, days: daysUntil({ day, month }, current) }] : [],
    )
    .sort((a, b) => a.days - b.days);
}
