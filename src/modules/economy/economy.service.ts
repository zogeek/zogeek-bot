import { UserError } from '../../core/errors';
import { prisma } from '../../database/client';
import { getOrCreateUser, lockUsers } from '../../database/users';
import {
  TransactionType,
  type CooldownType,
  type Transaction,
  type User,
} from '../../generated/prisma/client';
import { formatCoins, formatDuration } from '../../lib/format';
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
    throw new UserError("Tu ne peux pas t'envoyer des coins à toi-même !");
  }

  await prisma.$transaction(async (tx) => {
    const [sender, recipient] = await lockUsers(tx, guildId, [senderId, recipientId]);
    assertBalance(sender.coins, -amount);
    if (recipient.coins + amount > MAX_AMOUNT) {
      throw new UserError('Ce membre a atteint le solde maximum.');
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
          ? `Ta banque ne peut plus accepter que ${formatCoins(room)}.`
          : 'Ta banque est pleine.',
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
      throw new UserError(`Tu n'as que ${formatCoins(user.bank)} en banque.`);
    }
    assertBalance(user.coins, amount);
    return tx.user.update({
      where: { id: user.id },
      data: { bank: { decrement: amount }, coins: { increment: amount } },
    });
  });
}

export async function getTransactionHistory(
  userId: string,
  guildId: string,
  limit = 10,
): Promise<Transaction[]> {
  const user = await getOrCreateUser(userId, guildId);
  return prisma.transaction.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

/** Membres les plus riches, banque comprise. */
export function getRichest(guildId: string, limit = 10) {
  return prisma.$queryRaw<{ userId: string; total: bigint }[]>`
    SELECT "userId", "coins"::bigint + "bank" AS "total" FROM "User"
    WHERE "guildId" = ${guildId} AND "coins"::bigint + "bank" > 0
    ORDER BY "total" DESC, "userId"
    LIMIT ${limit}`;
}

/** À appeler sur un solde verrouillé. */
export function assertBalance(coins: number, change: number): void {
  if (coins + change < 0) throw new UserError(`Tu n'as que ${formatCoins(coins)}.`);
  if (coins + change > MAX_AMOUNT) throw new UserError('Tu as atteint le solde maximum.');
}

function assertPositive(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`Montant invalide : ${amount}`);
}
