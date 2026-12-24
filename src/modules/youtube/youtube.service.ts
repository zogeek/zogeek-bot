import { UserError } from '../../core/errors';
import { discordTransaction, prisma } from '../../database/client';
import type { Prisma, YoutubeFollow } from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';
import type { Feed, Video } from './feed';

export const MAX_FOLLOWS = 10;
/**
 * Une vidéo plus ancienne n'est plus une nouveauté. Sert aussi quand une chaîne supprime une vidéo :
 * une ancienne réapparaît alors au bout de la liste de YouTube.
 */
export const MAX_AGE_MS = DAY_MS;
/** Bien plus que les 15 vidéos données par YouTube. */
const MAX_SEEN = 50;

const unknownFollow = () =>
  new UserError(
    "Cette chaîne YouTube n'est pas suivie. Choisis-en une dans la liste, ou vois `/youtube list`.",
  );

export function getFollows(guildId: string): Promise<YoutubeFollow[]> {
  return prisma.youtubeFollow.findMany({
    where: { guildId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

export async function getFollow(guildId: string, id: string): Promise<YoutubeFollow> {
  const row = await prisma.youtubeFollow.findFirst({ where: { id, guildId } });
  if (!row) throw unknownFollow();
  return row;
}

/** Les vidéos déjà en ligne sont notées comme vues : seules les suivantes seront annoncées. */
export async function addFollow(
  data: Pick<
    YoutubeFollow,
    'guildId' | 'youtubeId' | 'channelId' | 'roleId' | 'template' | 'shorts' | 'createdBy'
  >,
  feed: Feed,
): Promise<YoutubeFollow> {
  const { guildId, youtubeId } = data;
  return prisma.$transaction(async (tx) => {
    // Un ajout à la fois par serveur, sinon la limite serait dépassée.
    const key = `youtube:${guildId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const rows = await tx.youtubeFollow.findMany({ where: { guildId } });
    const same = rows.find((row) => row.youtubeId === youtubeId);
    if (same) {
      throw new UserError(
        `Cette chaîne est déjà annoncée dans <#${same.channelId}>. Change ses réglages avec \`/youtube edit\`.`,
      );
    }
    if (rows.length >= MAX_FOLLOWS) {
      throw new UserError(
        `Ce serveur suit déjà ${MAX_FOLLOWS} chaînes YouTube, le maximum. Retires-en une avec \`/youtube remove\`.`,
      );
    }
    return tx.youtubeFollow.create({
      data: { ...data, title: feed.title, seen: feed.videos.map(({ id }) => id) },
    });
  });
}

export async function editFollow(
  guildId: string,
  id: string,
  data: Pick<YoutubeFollow, 'createdBy'> &
    Partial<Pick<YoutubeFollow, 'channelId' | 'roleId' | 'template' | 'shorts'>>,
): Promise<YoutubeFollow> {
  const [row] = await prisma.youtubeFollow.updateManyAndReturn({ where: { id, guildId }, data });
  if (!row) throw unknownFollow();
  return row;
}

export async function removeFollow(guildId: string, id: string): Promise<YoutubeFollow> {
  const row = await getFollow(guildId, id);
  const { count } = await prisma.youtubeFollow.deleteMany({ where: { id, guildId } });
  if (count === 0) throw unknownFollow();
  return row;
}

/** YouTube a répondu. Une chaîne peut aussi changer de nom. */
export async function markChecked(youtubeId: string, title: string, now: Date): Promise<void> {
  await prisma.youtubeFollow.updateMany({
    where: { youtubeId },
    data: { title, checkedAt: now },
  });
}

/** Vidéos à annoncer, de la plus ancienne à la plus récente. */
export function newVideos(
  { seen, shorts }: Pick<YoutubeFollow, 'seen' | 'shorts'>,
  videos: readonly Video[],
  now: Date,
): Video[] {
  return videos
    .filter(
      ({ id, short, publishedAt }) =>
        !seen.includes(id) &&
        (shorts || !short) &&
        now.getTime() - publishedAt.getTime() <= MAX_AGE_MS,
    )
    .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
}

async function lockFollow(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "YoutubeFollow" WHERE "id" = ${id} FOR UPDATE`;
  return tx.youtubeFollow.findUnique({ where: { id } });
}

/**
 * Annonce une vidéo une seule fois. Si Discord refuse, elle reste à annoncer. Renvoie `false` si la
 * chaîne n'est plus suivie, si son salon a changé entre-temps, ou si la vidéo est déjà annoncée.
 */
export function announceOnce(
  { id, channelId }: Pick<YoutubeFollow, 'id' | 'channelId'>,
  videoId: string,
  send: (row: YoutubeFollow) => Promise<unknown>,
): Promise<boolean> {
  return discordTransaction(async (tx) => {
    const row = await lockFollow(tx, id);
    if (!row || row.channelId !== channelId || row.seen.includes(videoId)) return false;
    await tx.youtubeFollow.update({
      where: { id },
      data: { seen: [...row.seen, videoId].slice(-MAX_SEEN) },
    });
    await send(row);
    return true;
  });
}
