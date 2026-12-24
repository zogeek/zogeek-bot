import { MINUTE_MS } from '../../lib/duration';

/**
 * Discord n'annonce pas quelle invitation un membre a utilisée. On la retrouve en comparant le
 * nombre d'utilisations de chacune avant et après l'arrivée. En cas de doute, on ne choisit pas :
 * une réponse absente vaut mieux qu'une réponse fausse.
 */
export interface Link {
  uses: number;
  /** 0 : sans limite. */
  maxUses: number;
  inviterId: string | null;
  expiresAt: number | null;
  /** Lien personnalisé du serveur (discord.gg/nom). */
  vanity: boolean;
  /** Quand Discord a annoncé sa disparition, si le bot l'a su. */
  deletedAt?: number;
}

export type Links = ReadonlyMap<string, Link>;

export interface Snapshot {
  /** Utilisations déjà attribuées à une arrivée. */
  settled: Links;
  /** Dernières utilisations lues. Au-delà de `settled` : une arrivée pas encore annoncée. */
  latest: Links;
  latestAt: number;
}

/** Au-delà, une arrivée encore inexpliquée a été manquée (bot arrêté) : ne plus l'attendre. */
export const LATE_MS = MINUTE_MS / 6;

/** Le point de comparaison pour des arrivées qui commencent à `at`. */
function baseline({ settled, latest, latestAt }: Snapshot, at: number): Links {
  return latestAt < at - LATE_MS ? latest : settled;
}

/** Relit les invitations sans arrivée à expliquer. */
export function refreshSnapshot(
  snapshot: Snapshot | undefined,
  links: Links,
  now: number,
): Snapshot {
  return { settled: snapshot ? baseline(snapshot, now) : links, latest: links, latestAt: now };
}

function addedUses(before: Links, after: Links): Map<string, number> {
  const added = new Map<string, number>();
  for (const [code, link] of after) {
    // Absente avant, une invitation vient d'être créée. Le lien personnalisé, lui, peut être ancien.
    const known = before.get(code)?.uses ?? (link.vanity ? link.uses : 0);
    if (link.uses > known) added.set(code, link.uses - known);
  }
  return added;
}

/** Invitations qui ont pu disparaître parce que ces arrivées ont pris leurs dernières places. */
function usedUp(before: Links, after: Links, count: number, at: number): Map<string, number> {
  const found = new Map<string, number>();
  for (const [code, link] of before) {
    const remaining = link.maxUses - link.uses;
    if (after.has(code) || remaining <= 0 || remaining > count) continue;
    const expired = link.expiresAt !== null && link.expiresAt <= at;
    const deleted = link.deletedAt !== undefined && link.deletedAt < at - LATE_MS;
    if (!expired && !deleted) found.set(code, remaining);
  }
  return found;
}

/**
 * Explique `count` arrivées reçues à partir de `at`, d'après les invitations lues ensuite.
 * `code` vaut `null` si rien ne permet de trancher.
 */
export function resolveArrivals(
  snapshot: Snapshot,
  links: Links,
  { count, at, now }: { count: number; at: number; now: number },
): { code: string | null; link: Link | null; next: Snapshot } {
  const before = baseline(snapshot, at);
  const candidates = addedUses(before, links);
  const visible = [...candidates.values()].reduce((sum, uses) => sum + uses, 0);
  if (visible < count) {
    for (const [code, uses] of usedUp(before, links, count, at)) candidates.set(code, uses);
  }

  const next: Snapshot = { settled: links, latest: links, latestAt: now };
  const [found, ...others] = candidates;
  if (!found || others.length > 0 || found[1] < count) return { code: null, link: null, next };

  const [code, uses] = found;
  const link = links.get(code) ?? before.get(code) ?? null;
  if (link && uses > count) {
    // Quelqu'un d'autre vient d'utiliser ce lien : garder sa place jusqu'à l'annonce de son arrivée.
    next.settled = new Map(links).set(code, { ...link, uses: link.uses - (uses - count) });
  }
  return { code, link, next };
}
