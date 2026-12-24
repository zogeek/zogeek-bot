import { UserError } from '../../core/errors';
import { prisma } from '../../database/client';
import type { StaffNote } from '../../generated/prisma/client';
import { paginate, type Pages } from '../../lib/pagination';

/** Autant que de choix dans une liste proposée : toutes les notes peuvent y être choisies. */
export const MAX_NOTES = 25;
export const MAX_NOTE_LENGTH = 600;

export function countNotes(guildId: string, userId: string): Promise<number> {
  return prisma.staffNote.count({ where: { guildId, userId } });
}

/** Enregistre la note et renvoie le nombre de notes du membre, celle-ci comprise. */
export async function addNote(
  data: Pick<StaffNote, 'guildId' | 'userId' | 'authorId' | 'content'>,
): Promise<{ note: StaffNote; total: number }> {
  const { guildId, userId } = data;
  return prisma.$transaction(async (tx) => {
    // Un ajout à la fois par membre : numéros uniques et limite respectée.
    const lock = `note:${guildId}:${userId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
    const { _count: count, _max: max } = await tx.staffNote.aggregate({
      where: { guildId, userId },
      _count: true,
      _max: { number: true },
    });
    if (count >= MAX_NOTES) {
      throw new UserError(
        `Ce membre a déjà ${MAX_NOTES} notes, le maximum. Supprimes-en une avec \`/note remove\`.`,
      );
    }
    const note = await tx.staffNote.create({ data: { ...data, number: (max.number ?? 0) + 1 } });
    return { note, total: count + 1 };
  });
}

/** Supprime la note et la renvoie, pour que son texte puisse être remis en cas d'erreur. */
export async function removeNote(
  guildId: string,
  userId: string,
  number: number,
): Promise<StaffNote> {
  const note = await prisma.staffNote.findUnique({
    where: { guildId_userId_number: { guildId, userId, number } },
  });
  // Deux modérateurs en même temps : un seul la supprime.
  const { count } = note
    ? await prisma.staffNote.deleteMany({ where: { id: note.id } })
    : { count: 0 };
  if (!note || count === 0) {
    throw new UserError(
      `Ce membre n'a pas de note n°${number}. Regarde les numéros avec \`/note list\`.`,
    );
  }
  return note;
}

/** Notes d'un membre, les plus récentes d'abord. */
export async function getNotes(
  guildId: string,
  userId: string,
  size = MAX_NOTES,
  page = 0,
): Promise<{ total: number; pages: Pages; notes: StaffNote[] }> {
  const total = await countNotes(guildId, userId);
  const pages = paginate(total, size, page);
  const notes = await prisma.staffNote.findMany({
    where: { guildId, userId },
    orderBy: { number: 'desc' },
    skip: pages.skip,
    take: size,
  });
  return { total, pages, notes };
}
