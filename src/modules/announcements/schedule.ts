import { UserError } from '../../core/errors';
import type { AnnouncementRepeat } from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';
import { parisInstant, parisParts, type LocalDate } from '../../lib/paris-time';

const MAX_AHEAD_MS = 366 * DAY_MS;
const TOO_FAR = "Cette date est trop loin. Choisis-en une dans moins d'un an.";

/** Ordre du menu de la commande. */
export const REPEATS: Record<AnnouncementRepeat, string> = {
  ONCE: 'Une seule fois',
  DAILY: 'Tous les jours',
  WEEKLY: 'Toutes les semaines',
  BIWEEKLY: 'Toutes les deux semaines',
  MONTHLY: 'Tous les mois',
};

export interface Timing {
  repeat: AnnouncementRepeat;
  /** Heure de Paris, en minutes depuis minuit. */
  minute: number;
  /** Jour du mois voulu, pour une annonce mensuelle. */
  day: number;
}

/** Lit « 18:30 », « 18h30 » ou « 18h », en minutes depuis minuit. */
export function readTime(text: string): number {
  const [, hours, minutes = '0'] = /^(\d{1,2})(?:\s*[h:]\s*(\d{2})?)?$/i.exec(text.trim()) ?? [];
  if (hours === undefined || Number(hours) > 23 || Number(minutes) > 59) {
    throw new UserError('Je ne comprends pas cette heure. Écris par exemple `18:30` ou `18h`.');
  }
  return Number(hours) * 60 + Number(minutes);
}

const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Lit « 25/12 » ou « 25/12/2027 ». */
export function readDate(text: string): { day: number; month: number; year?: number } {
  const [, day, month, year] =
    /^(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}))?$/.exec(text.trim()) ?? [];
  const date = { day: Number(day), month: Number(month), year: year ? Number(year) : undefined };
  // Sans année, le 29 février existe : 2028 est bissextile.
  const exists =
    date.month >= 1 &&
    date.month <= 12 &&
    date.day >= 1 &&
    date.day <= daysInMonth(date.year ?? 2028, date.month);
  if (!exists) {
    throw new UserError(
      "Cette date n'existe pas. Écris le jour puis le mois, par exemple `25/12` ou `25/12/2027`.",
    );
  }
  return date;
}

/** Première publication. Sans date : aujourd'hui, ou demain si l'heure est passée. */
export function firstRun(
  minute: number,
  date: ReturnType<typeof readDate> | null,
  now = new Date(),
): Date {
  const today = parisParts(now);
  if (!date) {
    const run = parisInstant(today, minute);
    return run > now ? run : parisInstant({ ...today, day: today.day + 1 }, minute);
  }
  const years = date.year ? [date.year] : [today.year, today.year + 1];
  const run = years
    .filter((year) => date.day <= daysInMonth(year, date.month))
    .map((year) => parisInstant({ ...date, year }, minute))
    .find((candidate) => candidate > now);
  if (!run) {
    throw new UserError(
      date.year ? 'Cette date est déjà passée. Choisis-en une à venir.' : TOO_FAR,
    );
  }
  if (run.getTime() - now.getTime() > MAX_AHEAD_MS) {
    throw new UserError(TOO_FAR);
  }
  return run;
}

function step({ year, month, day }: LocalDate, timing: Timing): LocalDate {
  if (timing.repeat === 'MONTHLY') {
    const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
    return { ...next, day: Math.min(timing.day, daysInMonth(next.year, next.month)) };
  }
  const days = { ONCE: 0, DAILY: 1, WEEKLY: 7, BIWEEKLY: 14 }[timing.repeat];
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

/**
 * Première date après `now`, en partant de la publication `from`. Le rythme est gardé même si le
 * bot a manqué des publications. `null` si l'annonce ne se répète pas.
 */
export function nextRun(from: Date, timing: Timing, now: Date): Date | null {
  if (timing.repeat === 'ONCE') return null;
  let date: LocalDate = parisParts(from);
  let run: Date;
  do {
    date = step(date, timing);
    run = parisInstant(date, timing.minute);
  } while (run <= now);
  return run;
}
