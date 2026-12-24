import type { Client, Guild } from 'discord.js';

import { logger } from '../../core/logger';
import { prisma } from '../../database/client';
import type { Arrival, Prisma } from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';
import { paginate, type Pages } from '../../lib/pagination';

/** Un compte créé moins de 7 jours avant son arrivée ne compte pas : il est facile d'en créer. */
export const RECENT_DAYS = 7;
/** Durée de conservation de l'arrivée d'un membre après son départ. */
export const KEEP_DAYS = 180;
/** Limite de Discord. */
const MEMBERS_PER_REQUEST = 100;

export interface NewArrival {
  userId: string;
  /** Création du compte Discord. */
  createdAt: Date;
  joinedAt: Date;
  code: string | null;
  inviterId: string | null;
}

export const isRecent = ({ createdAt, joinedAt }: Pick<NewArrival, 'createdAt' | 'joinedAt'>) =>
  joinedAt.getTime() - createdAt.getTime() < RECENT_DAYS * DAY_MS;

/**
 * Enregistre des arrivées. Un membre qui revient n'est compté qu'une fois, pour sa dernière
 * invitation : partir et revenir ne rapporte rien. `isPresent` : le membre est-il encore là ?
 */
export async function recordArrivals(
  guildId: string,
  arrivals: NewArrival[],
  isPresent: (userId: string) => boolean,
): Promise<void> {
  const ids = arrivals.map(({ userId }) => userId);
  await prisma.$transaction([
    prisma.arrival.deleteMany({ where: { guildId, userId: { in: ids } } }),
    prisma.arrival.createMany({
      data: arrivals.map(({ createdAt, ...arrival }) => ({
        ...arrival,
        guildId,
        recent: isRecent({ createdAt, joinedAt: arrival.joinedAt }),
      })),
    }),
  ]);
  // Après l'écriture : un départ reçu avant elle n'a rien trouvé à marquer.
  const gone = ids.filter((id) => !isPresent(id));
  if (gone.length > 0) await recordDeparture(guildId, gone);
}

export async function recordDeparture(guildId: string, userIds: string[]): Promise<void> {
  await prisma.arrival.updateMany({
    where: { guildId, userId: { in: userIds }, leftAt: null },
    data: { leftAt: new Date() },
  });
}

/** Discord n'annonce pas les départs qui ont eu lieu pendant un arrêt du bot : les retrouver. */
async function recordMissedDepartures({ id: guildId, members }: Guild): Promise<void> {
  const rows = await prisma.arrival.findMany({
    where: { guildId, leftAt: null },
    select: { userId: true },
  });
  const isUnknown = (userId: string) => !members.cache.has(userId);
  const unknown = rows.map(({ userId }) => userId).filter(isUnknown);
  for (let i = 0; i < unknown.length; i += MEMBERS_PER_REQUEST) {
    const user = unknown.slice(i, i + MEMBERS_PER_REQUEST);
    // Les membres trouvés entrent dans le cache : ils ne seront pas redemandés.
    await members.fetch({ user });
    // Relu ici : un membre a pu revenir pendant la demande.
    const gone = user.filter(isUnknown);
    if (gone.length > 0) await recordDeparture(guildId, gone);
  }
}

export async function recordAllMissedDepartures({ guilds }: Client<true>): Promise<void> {
  for (const guild of guilds.cache.values()) {
    if (!guild.available) continue;
    try {
      await recordMissedDepartures(guild);
    } catch (error) {
      logger.warn({ err: error, guildId: guild.id }, 'Départs manqués non recherchés');
    }
  }
}

/** Un membre revenu par son propre lien ne s'est pas invité lui-même. */
const notSelf = { NOT: { userId: { equals: prisma.arrival.fields.inviterId } } };
const counted = { leftAt: null, recent: false, ...notSelf } satisfies Prisma.ArrivalWhereInput;

export interface InviteCount {
  /** Membres comptés : encore présents, avec un compte assez ancien. */
  present: number;
  recent: number;
  left: number;
}

export async function countInvited(guildId: string, inviterId: string): Promise<InviteCount> {
  const count = (where: Prisma.ArrivalWhereInput) =>
    prisma.arrival.count({ where: { ...where, guildId, inviterId } });
  const [present, recent, left] = await Promise.all([
    count(counted),
    count({ ...counted, recent: true }),
    count({ ...notSelf, leftAt: { not: null } }),
  ]);
  return { present, recent, left };
}

export async function getTopInviters(
  guildId: string,
  size: number,
  page: number,
): Promise<{ total: number; pages: Pages; inviters: { inviterId: string; count: number }[] }> {
  const where = { ...counted, guildId, inviterId: { not: null } };
  const total = (await prisma.arrival.groupBy({ by: ['inviterId'], where })).length;
  const pages = paginate(total, size, page);
  const rows = await prisma.arrival.groupBy({
    by: ['inviterId'],
    where,
    _count: { userId: true },
    orderBy: [{ _count: { userId: 'desc' } }, { inviterId: 'asc' }],
    skip: pages.skip,
    take: size,
  });
  return {
    total,
    pages,
    inviters: rows.map(({ inviterId, _count }) => ({
      inviterId: inviterId ?? '',
      count: _count.userId,
    })),
  };
}

/** Place d'un membre dans `getTopInviters`, égalités comprises, ou `null` s'il n'y est pas. */
export async function getInviterRank(
  guildId: string,
  inviterId: string,
): Promise<{ rank: number; count: number } | null> {
  const { present: count } = await countInvited(guildId, inviterId);
  if (count === 0) return null;
  const atLeast = await prisma.arrival.groupBy({
    by: ['inviterId'],
    where: { ...counted, guildId, inviterId: { not: null } },
    _count: { userId: true },
    having: { userId: { _count: { gte: count } } },
  });
  const ahead = atLeast.filter(
    (row) => row._count.userId > count || (row.inviterId ?? '') < inviterId,
  );
  return { rank: ahead.length + 1, count };
}

/** Membres venus par les liens de `inviterId`, les plus récents d'abord. */
export async function getInvited(
  guildId: string,
  inviterId: string,
  size: number,
  page: number,
): Promise<{ total: number; pages: Pages; arrivals: Arrival[] }> {
  const where = { ...notSelf, guildId, inviterId };
  const total = await prisma.arrival.count({ where });
  const pages = paginate(total, size, page);
  const arrivals = await prisma.arrival.findMany({
    where,
    orderBy: [{ joinedAt: 'desc' }, { userId: 'asc' }],
    skip: pages.skip,
    take: size,
  });
  return { total, pages, arrivals };
}

export function getArrival(guildId: string, userId: string): Promise<Arrival | null> {
  return prisma.arrival.findUnique({ where: { guildId_userId: { guildId, userId } } });
}

export async function forgetOldArrivals(now = new Date()): Promise<number> {
  const { count } = await prisma.arrival.deleteMany({
    where: { leftAt: { lt: new Date(now.getTime() - KEEP_DAYS * DAY_MS) } },
  });
  return count;
}
