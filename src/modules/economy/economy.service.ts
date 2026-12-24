import { UserError } from '../../core/errors';
import { prisma } from '../../database/client';
import { getOrCreateUser, lockUsers } from '../../database/users';
import {
  TransactionType,
  type CooldownType,
  type Item,
  type Transaction,
  type User,
} from '../../generated/prisma/client';
import { formatCoins, formatDuration } from '../../lib/format';
import { paginate, type Pages } from '../../lib/pagination';
import { acquireCooldown } from './cooldown.service';

/** Limite d'un entier PostgreSQL : au-delà, la base refuse l'écriture. */
export const MAX_AMOUNT = 2_147_483_647;

/** Mouvement de coins sur un seul profil : positif pour créditer, négatif pour débiter. */
export async function moveCoins(
  userId: string,
  guildId: string,
  amount: number,
  type: TransactionType,
  description?: string,
): Promise<User> {
  if (!Number.isSafeInteger(amount) || amount === 0)
    throw new Error(`Montant invalide : ${amount}`);

  return prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    assertBalance(user.coins, amount);
    await tx.transaction.create({ data: { userId: user.id, type, amount, description } });
    return tx.user.update({ where: { id: user.id }, data: { coins: { increment: amount } } });
  });
}

/** Crédite une récompense au plus une fois par période, même si la commande est lancée en double. */
export async function claimReward(options: {
  userId: string;
  guildId: string;
  amount: number;
  type: TransactionType;
  cooldown: CooldownType;
  cooldownMs: number;
  waitMessage: (remaining: string) => string;
}): Promise<User> {
  const { userId, guildId, amount, type, cooldown, cooldownMs, waitMessage } = options;
  assertPositive(amount);

  // Une seule transaction : si le crédit échoue, le délai n'est pas consommé.
  return prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    const availableAt = await acquireCooldown(tx, userId, guildId, cooldown, cooldownMs);
    if (availableAt) {
      throw new UserError(waitMessage(formatDuration(availableAt.getTime() - Date.now())), '⏰');
    }
    assertBalance(user.coins, amount);
    await tx.transaction.create({ data: { userId: user.id, type, amount } });
    return tx.user.update({ where: { id: user.id }, data: { coins: { increment: amount } } });
  });
}

export async function transferCoins(
  senderId: string,
  recipientId: string,
  guildId: string,
  amount: number,
): Promise<void> {
  assertPositive(amount);
  if (senderId === recipientId) {
    throw new UserError("Tu ne peux pas t'envoyer des coins à toi-même. Choisis un autre membre.");
  }

  await prisma.$transaction(async (tx) => {
    const [sender, recipient] = await lockUsers(tx, guildId, [senderId, recipientId]);
    assertBalance(sender.coins, -amount);
    if (recipient.coins + amount > MAX_AMOUNT) {
      throw new UserError('Ce membre a atteint le solde maximum. Envoie-lui moins de coins.');
    }

    await tx.user.update({ where: { id: sender.id }, data: { coins: { decrement: amount } } });
    await tx.user.update({ where: { id: recipient.id }, data: { coins: { increment: amount } } });
    await tx.transaction.createMany({
      data: [
        {
          userId: sender.id,
          type: TransactionType.TRANSFER_SEND,
          amount: -amount,
          recipientId,
        },
        {
          userId: recipient.id,
          type: TransactionType.TRANSFER_RECEIVE,
          amount,
          recipientId: senderId,
        },
      ],
    });
  });
}

export async function deposit(userId: string, guildId: string, amount: number): Promise<User> {
  assertPositive(amount);
  return prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    assertBalance(user.coins, -amount);
    const room = user.bankLimit - user.bank;
    if (amount > room) {
      throw new UserError(
        room > 0
          ? `Ta banque ne peut plus accepter que **${formatCoins(room)}**. Dépose un montant plus petit.`
          : 'Ta banque est pleine. Retire des coins avec `/withdraw` pour faire de la place.',
      );
    }
    return tx.user.update({
      where: { id: user.id },
      data: { coins: { decrement: amount }, bank: { increment: amount } },
    });
  });
}

export async function withdraw(userId: string, guildId: string, amount: number): Promise<User> {
  assertPositive(amount);
  return prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    if (user.bank < amount) {
      throw new UserError(
        `Tu n'as que **${formatCoins(user.bank)}** en banque. Retire un montant plus petit.`,
      );
    }
    assertBalance(user.coins, amount);
    return tx.user.update({
      where: { id: user.id },
      data: { bank: { decrement: amount }, coins: { increment: amount } },
    });
  });
}

/** Mouvements du membre, du plus récent au plus ancien. */
export async function getTransactionHistory(
  userId: string,
  guildId: string,
  { page = 0, size = 10 } = {},
): Promise<{ total: number; pages: Pages; rows: (Transaction & { item: Item | null })[] }> {
  const user = await getOrCreateUser(userId, guildId);
  const where = { userId: user.id };
  const total = await prisma.transaction.count({ where });
  const pages = paginate(total, size, page);
  const rows = await prisma.transaction.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: pages.skip,
    take: size,
  });
  // Un objet retiré de la vente garde sa ligne : son nom se retrouve toujours.
  const ids = rows.flatMap(({ itemId }) => itemId ?? []);
  const items = ids.length > 0 ? await prisma.item.findMany({ where: { id: { in: ids } } }) : [];
  const byId = new Map(items.map((item) => [item.id, item]));
  return {
    total,
    pages,
    rows: rows.map((row) => ({ ...row, item: byId.get(row.itemId ?? '') ?? null })),
  };
}

/** Membres les plus riches, banque comprise. */
export function getRichest(guildId: string, limit = 10, skip = 0) {
  return prisma.$queryRaw<{ userId: string; total: bigint }[]>`
    SELECT "userId", "coins"::bigint + "bank" AS "total" FROM "User"
    WHERE "guildId" = ${guildId} AND "coins"::bigint + "bank" > 0
    ORDER BY "total" DESC, "userId"
    LIMIT ${limit} OFFSET ${skip}`;
}

export async function countRichest(guildId: string): Promise<number> {
  const [row] = await prisma.$queryRaw<{ total: bigint }[]>`
    SELECT COUNT(*) AS "total" FROM "User"
    WHERE "guildId" = ${guildId} AND "coins"::bigint + "bank" > 0`;
  return Number(row?.total ?? 0);
}

/** Place et fortune du membre, dans le même ordre que `getRichest`. `null` s'il n'a rien. */
export async function getWealthRank(
  userId: string,
  guildId: string,
): Promise<{ rank: number; total: number } | null> {
  const [row] = await prisma.$queryRaw<{ total: bigint; ahead: bigint }[]>`
    SELECT me."total", (
      SELECT COUNT(*) FROM "User" AS other
      WHERE other."guildId" = ${guildId} AND (
        other."coins"::bigint + other."bank" > me."total"
        OR (other."coins"::bigint + other."bank" = me."total" AND other."userId" < me."userId")
      )
    ) AS "ahead"
    FROM (
      SELECT "userId", "coins"::bigint + "bank" AS "total" FROM "User"
      WHERE "guildId" = ${guildId} AND "userId" = ${userId}
    ) AS me
    WHERE me."total" > 0`;
  return row ? { rank: Number(row.ahead) + 1, total: Number(row.total) } : null;
}

/** À appeler sur un solde verrouillé. */
export function assertBalance(coins: number, change: number): void {
  if (coins + change < 0) {
    throw new UserError(
      `Il te faut **${formatCoins(-change)}**, mais tu n'as que **${formatCoins(coins)}** dans ton portefeuille. Gagnes-en avec \`/daily\` et \`/work\`, ou regarde ta banque avec \`/balance\`.`,
    );
  }
  if (coins + change > MAX_AMOUNT) {
    throw new UserError(
      'Le portefeuille a atteint le solde maximum. Il faut dépenser ou déposer des coins avant.',
    );
  }
}

function assertPositive(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`Montant invalide : ${amount}`);
}
