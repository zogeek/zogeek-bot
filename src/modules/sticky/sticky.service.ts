import { UserError } from '../../core/errors';
import { discordTransaction, prisma } from '../../database/client';
import type { Prisma, StickyMessage } from '../../generated/prisma/client';

export const MAX_STICKIES = 20;

/** Actions sur Discord, faites pendant que la ligne est verrouillée. */
export interface StickyActions {
  /** Publie le texte et renvoie l'ID du message. */
  send: (content: string) => Promise<string>;
  /** Supprime un message. Ne lève pas d'erreur s'il a déjà disparu. */
  remove: (messageId: string) => Promise<unknown>;
}

/**
 * Salons concernés, par serveur : lu à chaque message reçu. Comme pour les réglages, une seule
 * instance du bot, et toute écriture passe par ce fichier.
 */
const channels = new Map<string, Promise<ReadonlySet<string>>>();

export async function hasSticky(guildId: string, channelId: string): Promise<boolean> {
  let loading = channels.get(guildId);
  if (!loading) {
    const started = prisma.stickyMessage
      .findMany({ where: { guildId }, select: { channelId: true } })
      .then((rows) => new Set(rows.map((row) => row.channelId)));
    loading = started;
    channels.set(guildId, started);
    // Ne pas garder un échec : le prochain message réessaiera.
    started.catch(() => {
      if (channels.get(guildId) === started) channels.delete(guildId);
    });
  }
  return (await loading).has(channelId);
}

export function getSticky(channelId: string): Promise<StickyMessage | null> {
  return prisma.stickyMessage.findUnique({ where: { channelId } });
}

export function listStickies(guildId: string): Promise<StickyMessage[]> {
  return prisma.stickyMessage.findMany({
    where: { guildId },
    orderBy: [{ createdAt: 'asc' }, { channelId: 'asc' }],
  });
}

async function lockSticky(
  tx: Prisma.TransactionClient,
  channelId: string,
): Promise<StickyMessage | null> {
  await tx.$queryRaw`SELECT "channelId" FROM "StickyMessage" WHERE "channelId" = ${channelId} FOR UPDATE`;
  return tx.stickyMessage.findUnique({ where: { channelId } });
}

/**
 * Publie le nouveau message, puis supprime l'ancien : le salon n'en est jamais privé. Si la suite
 * échoue, le nouveau est retiré, sinon il y en aurait deux pour toujours.
 */
async function replacing<T>(
  { send, remove }: StickyActions,
  run: (publish: (content: string, oldId?: string) => Promise<string>) => Promise<T>,
): Promise<T> {
  let sent: string | undefined;
  try {
    return await run(async (content, oldId) => {
      sent = await send(content);
      if (oldId) await remove(oldId);
      return sent;
    });
  } catch (error) {
    // L'erreur d'origine compte plus que celle du nettoyage.
    if (sent) await remove(sent).catch(() => undefined);
    throw error;
  }
}

/** `version` : celle affichée dans le formulaire (0 : aucun message), pour ne rien écraser. */
export async function saveSticky(
  data: Pick<StickyMessage, 'guildId' | 'channelId' | 'content' | 'createdBy'>,
  version: number,
  actions: StickyActions,
): Promise<StickyMessage> {
  const { guildId, channelId, createdBy } = data;
  const content = data.content.trim();
  if (!content) throw new UserError('Le texte ne peut pas être vide. Écris ton message.');
  try {
    return await replacing(actions, (publish) =>
      discordTransaction(async (tx) => {
        // Un ajout à la fois par serveur, sinon la limite serait dépassée.
        const key = `sticky:${guildId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
        const current = await lockSticky(tx, channelId);
        if ((current?.version ?? 0) !== version) {
          throw new UserError(
            "Quelqu'un d'autre a changé le message de ce salon pendant que tu écrivais. Relance `/sticky set` pour voir où il en est.",
          );
        }
        if (!current && (await tx.stickyMessage.count({ where: { guildId } })) >= MAX_STICKIES) {
          throw new UserError(
            `Ce serveur a déjà ${MAX_STICKIES} messages collants, le maximum. Retire-en un avec \`/sticky remove\`.`,
          );
        }
        const messageId = await publish(content, current?.messageId);
        return tx.stickyMessage.upsert({
          where: { channelId },
          create: { guildId, channelId, content, createdBy, messageId },
          update: { content, createdBy, messageId, version: { increment: 1 } },
        });
      }),
    );
  } finally {
    channels.delete(guildId);
  }
}

/**
 * Remet le message en bas du salon. `lastMessageId` donne le dernier message connu : s'il s'agit
 * déjà du message collant, rien n'est fait. Renvoie `true` s'il a été republié.
 */
export async function moveDown(
  channelId: string,
  lastMessageId: () => string | null,
  actions: StickyActions,
): Promise<boolean> {
  const atBottom = (row: StickyMessage | null) => !row || row.messageId === lastMessageId();
  // Sans verrou d'abord : le message du bot provoque lui aussi une vérification.
  if (atBottom(await getSticky(channelId))) return false;
  return replacing(actions, (publish) =>
    discordTransaction(async (tx) => {
      const row = await lockSticky(tx, channelId);
      // Retiré ou modifié pendant l'attente.
      if (!row || atBottom(row)) return false;
      const messageId = await publish(row.content, row.messageId);
      await tx.stickyMessage.update({ where: { channelId }, data: { messageId } });
      return true;
    }),
  );
}

/** Retire le message du salon. Si Discord échoue, rien n'est enregistré. */
export async function removeSticky<T>(
  guildId: string,
  channelId: string,
  remove: (messageId: string) => Promise<T>,
): Promise<T> {
  try {
    return await discordTransaction(async (tx) => {
      const row = await lockSticky(tx, channelId);
      if (row?.guildId !== guildId) {
        throw new UserError(
          "Ce salon n'a pas de message collant. Vois ceux du serveur avec `/sticky list`.",
        );
      }
      await tx.stickyMessage.delete({ where: { channelId } });
      return remove(row.messageId);
    });
  } finally {
    channels.delete(guildId);
  }
}

/** Oublie les messages de salons supprimés : ils compteraient dans la limite pour toujours. */
export async function forgetStickies(guildId: string, channelIds: string[]): Promise<void> {
  if (channelIds.length === 0) return;
  await prisma.stickyMessage.deleteMany({ where: { guildId, channelId: { in: channelIds } } });
  channels.delete(guildId);
}
