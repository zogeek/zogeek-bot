import { UserError } from '../core/errors';
import { formatDuration } from './format';

export const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

const UNITS: Record<string, number> = {
  s: 1000,
  m: MINUTE_MS,
  h: 60 * MINUTE_MS,
  j: DAY_MS,
  d: DAY_MS,
};

/** Lit une durée comme « 30m », « 2h » ou « 1j 12h ». Renvoie `null` si elle est invalide. */
export function parseDuration(text: string): number | null {
  const compact = text.toLowerCase().replace(/\s+/g, '');
  if (!/^(\d{1,6}[smhjd])+$/.test(compact)) return null;
  let total = 0;
  for (const [, value, unit] of compact.matchAll(/(\d+)([smhjd])/g)) {
    total += Number(value) * (UNITS[unit ?? ''] ?? 0);
  }
  return total;
}

/** Comme `parseDuration`, mais explique à l'utilisateur ce qui ne va pas. */
export function readDuration(text: string, minMs: number, maxMs: number): number {
  const duration = parseDuration(text);
  if (duration === null) {
    throw new UserError(
      'Je ne comprends pas cette durée. Écris par exemple `30m`, `2h`, `7j` ou `1j 12h`.',
    );
  }
  if (duration < minMs || duration > maxMs) {
    throw new UserError(
      `La durée doit être entre **${formatDuration(minMs)}** et **${formatDuration(maxMs)}**. Choisis-en une autre.`,
    );
  }
  return duration;
}
