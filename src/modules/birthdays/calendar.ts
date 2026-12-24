import { DAY_MS } from '../../lib/duration';

/** Les dates et l'heure d'annonce suivent l'heure de Paris, quel que soit le fuseau de la machine. */
const TIME_ZONE = 'Europe/Paris';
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

const format = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function localParts(date: Date) {
  const parts = new Map(format.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? 0;
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

export function today(now = new Date()): Today {
  const { year, month, day, hour } = localParts(now);
  return { year, month, day, hour };
}

/** Prochain minuit à Paris, changement d'heure compris. */
export function nextMidnight(now = new Date()): Date {
  const { year, month, day } = localParts(now);
  const midnight = Date.UTC(year, month - 1, day + 1);
  const offset = (at: number) => {
    const local = localParts(new Date(at));
    const { hour, minute, second } = local;
    return Date.UTC(local.year, local.month - 1, local.day, hour, minute, second) - at;
  };
  const wholeSeconds = Math.floor(now.getTime() / 1000) * 1000;
  // Le décalage de maintenant donne une approximation, celui de minuit le résultat exact.
  return new Date(midnight - offset(midnight - offset(wholeSeconds)));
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
