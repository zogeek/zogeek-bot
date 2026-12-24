/** Les dates et les heures choisies suivent Paris, quel que soit le fuseau de la machine. */
const TIME_ZONE = 'Europe/Paris';

export interface LocalDate {
  year: number;
  /** 1 pour janvier. */
  month: number;
  day: number;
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

export function parisParts(date: Date) {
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

/** Décalage de Paris à cet instant, qui doit tomber sur une seconde entière. */
function offset(at: number): number {
  const { year, month, day, hour, minute, second } = parisParts(new Date(at));
  return Date.UTC(year, month - 1, day, hour, minute, second) - at;
}

/**
 * Instant où il est cette heure à Paris, changement d'heure compris. Un jour ou un mois hors
 * limites déborde sur le suivant. Une heure sautée au printemps (2 h 30) devient 3 h 30.
 */
export function parisInstant({ year, month, day }: LocalDate, minuteOfDay = 0): Date {
  const wall = Date.UTC(year, month - 1, day, 0, minuteOfDay);
  // Le premier décalage donne une approximation, le second le résultat exact.
  return new Date(wall - offset(wall - offset(wall)));
}
