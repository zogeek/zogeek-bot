import { logger } from '../../core/logger';
import { discordTransaction, prisma } from '../../database/client';
import type { StarredMessage } from '../../generated/prisma/client';

interface Post {
  id: string;
  delete: () => Promise<unknown>;
}

export function getStarred(messageId: string): Promise<StarredMessage | null> {
  return prisma.starredMessage.findUnique({ where: { messageId } });
}

/**
 * Publie la copie une seule fois par message, même si l'équipe l'a supprimée depuis.
 * Si Discord refuse, rien n'est gardé. Renvoie `false` si le message était déjà connu.
 */
export async function publishCopy(
  data: { messageId: string; guildId: string; boardId: string },
  send: () => Promise<Post>,
): Promise<boolean> {
  let post: Post | undefined;
  try {
    return await discordTransaction(async (tx) => {
      // Attend une publication simultanée du même message, puis ne crée rien si elle a réussi.
      const { count } = await tx.starredMessage.createMany({ data, skipDuplicates: true });
      if (count === 0) return false;
      post = await send();
      await tx.starredMessage.update({
        where: { messageId: data.messageId },
        data: { postId: post.id },
      });
      return true;
    });
  } catch (error) {
    // Sans ligne en base, cette copie ne serait plus jamais mise à jour ni supprimée.
    await post?.delete().catch((deleteError: unknown) => {
      logger.warn(
        { err: deleteError, guildId: data.guildId },
        "Copie orpheline au tableau d'honneur",
      );
    });
    throw error;
  }
}

/** Oublie le message et retire sa copie. Si Discord échoue, la ligne reste pour réessayer. */
export async function forgetStarred(
  messageId: string,
  removePost: (starred: StarredMessage) => Promise<unknown>,
): Promise<void> {
  await discordTransaction(async (tx) => {
    const starred = await tx.starredMessage.findUnique({ where: { messageId } });
    if (!starred) return;
    const { count } = await tx.starredMessage.deleteMany({ where: { messageId } });
    if (count > 0) await removePost(starred);
  });
}

/** L'équipe a supprimé ces copies : ne plus les publier, quel que soit le nombre d'étoiles. */
export async function hideCopies(guildId: string, postIds: string[]): Promise<void> {
  await prisma.starredMessage.updateMany({
    where: { guildId, postId: { in: postIds } },
    data: { postId: null },
  });
}
