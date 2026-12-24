import { DAY_MS } from '../../lib/duration';
import { parisInstant, parisParts } from '../../lib/paris-time';

export const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
] as const;

export interface Birthdate {
  day: number;
  /** 1 pour janvier. */
  month: number;
}
interface Today extends Birthdate {
  year: number;
  hour: number;
}

export function today(now = new Date()): Today {
  const { year, month, day, hour } = parisParts(now);
  return { year, month, day, hour };
}

/** Prochain minuit à Paris, changement d'heure compris. */
export function nextMidnight(now = new Date()): Date {
  const { year, month, day } = parisParts(now);
  return parisInstant({ year, month, day: day + 1 });
}

const isLeap = (year: number) => new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;

/** Le 29 février existe : il est fêté le 28 les autres années. */
export function isRealDate({ day, month }: Birthdate): boolean {
  const date = new Date(Date.UTC(2024, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Dates de naissance à fêter ce jour-là. */
export function celebratedOn({ day, month, year }: Omit<Today, 'hour'>): Birthdate[] {
  const dates = [{ day, month }];
  if (day === 28 && month === 2 && !isLeap(year)) dates.push({ day: 29, month: 2 });
  return dates;
}

/** Nombre de jours avant la prochaine fête, 0 si elle est aujourd'hui. */
export function daysUntil(
  { day, month }: Birthdate,
  { year, ...now }: Omit<Today, 'hour'>,
): number {
  const start = Date.UTC(year, now.month - 1, now.day);
  const inYear = (target: number) =>
    Date.UTC(target, month - 1, day === 29 && month === 2 && !isLeap(target) ? 28 : day);
  const next = inYear(year) >= start ? inYear(year) : inYear(year + 1);
  return Math.round((next - start) / DAY_MS);
}

export function formatDate({ day, month }: Birthdate): string {
  return `${day === 1 ? '1er' : day} ${MONTHS[month - 1] ?? ''}`;
}
