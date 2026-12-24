import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { discordTransaction, prisma } from '../../database/client';
import { SuggestionStatus, type Prisma, type Suggestion } from '../../generated/prisma/client';
import { paginate } from '../../lib/pagination';

export interface Votes {
  up: number;
  down: number;
}

/** Suggestions en attente prises en compte par `/suggestions list`. */
const MAX_PENDING = 200;

/** Enregistre la suggestion, puis publie son message. Si Discord refuse, rien n'est gardé. */
export async function createSuggestion(
  data: { guildId: string; channelId: string; authorId: string; content: string },
  publish: (suggestion: Suggestion) => Promise<{ id: string; delete: () => Promise<unknown> }>,
): Promise<Suggestion> {
  const { guildId } = data;
  let message: Awaited<ReturnType<typeof publish>> | undefined;
  try {
    return await discordTransaction(async (tx) => {
      // Une création à la fois par serveur : numéros uniques.
      // Pas en bloquant GuildConfig : l'équipe ne pourrait plus rien régler en attendant Discord.
      const lock = `suggestion:${guildId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const last = await tx.suggestion.aggregate({ where: { guildId }, _max: { number: true } });
      const suggestion = await tx.suggestion.create({
        data: { ...data, number: (last._max.number ?? 0) + 1 },
      });
      message = await publish(suggestion);
      return tx.suggestion.update({
        where: { id: suggestion.id },
        data: { messageId: message.id },
      });
    });
  } catch (error) {
    // Ne pas laisser un message dont les boutons ne marcheraient pas.
    await message?.delete().catch((deleteError: unknown) => {
      logger.warn({ err: deleteError, guildId }, 'Message de suggestion orphelin');
    });
    throw error;
  }
}

/**
 * Enregistre un vote. Voter deux fois pareil le retire, voter l'inverse le remplace.
 * Renvoie le vote du membre après l'action, ou `null` s'il n'en a plus.
 */
export async function vote(
  guildId: string,
  suggestionId: string,
  userId: string,
  up: boolean,
): Promise<boolean | null> {
  return prisma.$transaction(async (tx) => {
    // Verrou : aucun vote ne doit passer après la décision, ni compter deux fois.
    await tx.$queryRaw`SELECT "id" FROM "Suggestion" WHERE "id" = ${suggestionId} FOR UPDATE`;
    const suggestion = await tx.suggestion.findFirst({ where: { id: suggestionId, guildId } });
    if (!suggestion)
      throw new UserError("Cette suggestion n'existe plus : l'équipe l'a supprimée.");
    if (suggestion.status !== SuggestionStatus.PENDING) {
      throw new UserError(
        "Les votes sont terminés pour cette suggestion. La réponse de l'équipe est dans le message.",
      );
    }
    const key = { suggestionId_userId: { suggestionId, userId } };
    const current = await tx.suggestionVote.findUnique({ where: key });
    if (current?.up === up) {
      await tx.suggestionVote.delete({ where: key });
      return null;
    }
    await tx.suggestionVote.upsert({
      where: key,
      create: { suggestionId, userId, up },
      update: { up },
    });
    return up;
  });
}

export async function getSuggestion(guildId: string, number: number): Promise<Suggestion> {
  const suggestion = await prisma.suggestion.findUnique({
    where: { guildId_number: { guildId, number } },
  });
  if (!suggestion)
    throw new UserError(
      `La suggestion n°${number} n'existe pas. Son numéro est dans le titre de son message.`,
    );
  return suggestion;
}

/** Suggestions qu'une sous-commande peut viser, les plus récentes d'abord. */
export function getChoices(
  guildId: string,
  status?: Prisma.SuggestionWhereInput['status'],
): Promise<{ number: number; content: string }[]> {
  return prisma.suggestion.findMany({
    where: { guildId, status },
    orderBy: { number: 'desc' },
    take: 100,
    select: { number: true, content: true },
  });
}

/** Suggestion et votes actuels, ou `null` si elle a été supprimée. */
export async function getWithVotes(
  id: string,
): Promise<{ suggestion: Suggestion; votes: Votes } | null> {
  const [suggestion, up, down] = await prisma.$transaction([
    prisma.suggestion.findUnique({ where: { id } }),
    prisma.suggestionVote.count({ where: { suggestionId: id, up: true } }),
    prisma.suggestionVote.count({ where: { suggestionId: id, up: false } }),
  ]);
  return suggestion && { suggestion, votes: { up, down } };
}

/** Accepte ou refuse une suggestion. Une seule décision est retenue. */
export async function decide(
  guildId: string,
  number: number,
  decision: {
    status: typeof SuggestionStatus.APPROVED | typeof SuggestionStatus.REJECTED;
    decidedBy: string;
    answer: string | null;
  },
): Promise<Suggestion> {
  const { count } = await prisma.suggestion.updateMany({
    where: { guildId, number, status: SuggestionStatus.PENDING },
    data: { ...decision, decidedAt: new Date() },
  });
  const suggestion = await getSuggestion(guildId, number);
  if (count === 0) {
    throw new UserError(
      `La suggestion n°${number} est déjà traitée. Pour changer : \`/suggestions reopen\`.`,
    );
  }
  return suggestion;
}

/** Annule la décision et rouvre les votes. */
export async function reopen(guildId: string, number: number): Promise<Suggestion> {
  const { count } = await prisma.suggestion.updateMany({
    where: { guildId, number, status: { not: SuggestionStatus.PENDING } },
    data: { status: SuggestionStatus.PENDING, answer: null, decidedBy: null, decidedAt: null },
  });
  const suggestion = await getSuggestion(guildId, number);
  if (count === 0)
    throw new UserError(
      `La suggestion n°${number} est déjà ouverte aux votes. Réponds avec \`/suggestions approve\` ou \`/suggestions reject\`.`,
    );
  return suggestion;
}

/** Efface la suggestion, son texte et ses votes. */
export async function deleteSuggestion(
  suggestion: Suggestion,
  apply: () => Promise<unknown>,
): Promise<void> {
  await discordTransaction(async (tx) => {
    const { count } = await tx.suggestion.deleteMany({ where: { id: suggestion.id } });
    if (count === 0)
      throw new UserError('Cette suggestion est déjà supprimée. Il ne reste rien à faire.');
    await apply();
  });
}

/** Suggestions en attente, les mieux notées d'abord. */
export async function getPending(guildId: string, limit = 10, page = 0) {
  const where = { guildId, status: SuggestionStatus.PENDING };
  const [total, suggestions] = await Promise.all([
    prisma.suggestion.count({ where }),
    prisma.suggestion.findMany({ where, orderBy: { number: 'desc' }, take: MAX_PENDING }),
  ]);
  const counts = await prisma.suggestionVote.groupBy({
    by: ['suggestionId', 'up'],
    where: { suggestionId: { in: suggestions.map(({ id }) => id) } },
    _count: true,
  });
  const votes = new Map<string, Votes>(suggestions.map(({ id }) => [id, { up: 0, down: 0 }]));
  for (const { suggestionId, up, _count } of counts) {
    const entry = votes.get(suggestionId);
    if (entry) entry[up ? 'up' : 'down'] = _count;
  }
  const ranked = suggestions
    .map((suggestion) => ({ ...suggestion, ...(votes.get(suggestion.id) ?? { up: 0, down: 0 }) }))
    .sort((a, b) => b.up - b.down - (a.up - a.down));
  const pages = paginate(ranked.length, limit, page);
  return { total, pages, suggestions: ranked.slice(pages.skip, pages.skip + limit) };
}
