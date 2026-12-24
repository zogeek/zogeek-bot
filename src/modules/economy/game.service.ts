import { UserError } from '../../core/errors';
import { prisma } from '../../database/client';
import { lockUsers } from '../../database/users';
import { CooldownType, TransactionType, type User } from '../../generated/prisma/client';
import { formatCoins, formatDuration } from '../../lib/format';
import { acquireCooldown } from './cooldown.service';
import { assertBalance } from './economy.service';

export const MAX_BET = 100_000;
export const MIN_ROB_COINS = 100;
const HOUR_MS = 60 * 60 * 1000;

/** Règle un pari : `payout` est ce que le membre récupère, 0 s'il perd. */
export async function settleBet(
  userId: string,
  guildId: string,
  bet: number,
  payout: number,
  description: string,
): Promise<User> {
  if (!Number.isSafeInteger(bet) || bet <= 0) throw new Error(`Mise invalide : ${bet}`);
  if (!Number.isSafeInteger(payout) || payout < 0) throw new Error(`Gain invalide : ${payout}`);

  return prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    assertBalance(user.coins, -bet);
    const amount = payout - bet;
    if (amount === 0) return user;
    assertBalance(user.coins, amount);
    const type = amount > 0 ? TransactionType.GAMBLE_WIN : TransactionType.GAMBLE_LOSE;
    await tx.transaction.create({ data: { userId: user.id, type, amount, description } });
    return tx.user.update({ where: { id: user.id }, data: { coins: { increment: amount } } });
  });
}

/** Gain (ou perte, limitée au portefeuille) d'un crime. Renvoie le montant réel. */
export async function commitCrime(
  userId: string,
  guildId: string,
  amount: number,
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    assertReady(await acquireCooldown(tx, userId, guildId, CooldownType.CRIME, 2 * HOUR_MS));
    const change = Math.max(amount, -user.coins);
    if (change === 0) return 0;
    assertBalance(user.coins, change);
    await tx.transaction.create({
      data: { userId: user.id, type: TransactionType.CRIME, amount: change },
    });
    await tx.user.update({ where: { id: user.id }, data: { coins: { increment: change } } });
    return change;
  });
}

/**
 * Vol dans le portefeuille d'un membre (la banque est à l'abri).
 * Réussi : prend `share` du portefeuille de la victime. Raté : lui verse `share` du sien.
 */
export async function rob(
  thiefId: string,
  victimId: string,
  guildId: string,
  success: boolean,
  share: number,
): Promise<number> {
  if (thiefId === victimId)
    throw new UserError('Tu ne peux pas te voler toi-même. Choisis un autre membre.');

  return prisma.$transaction(async (tx) => {
    const [thief, victim] = await lockUsers(tx, guildId, [thiefId, victimId]);
    if (thief.coins < MIN_ROB_COINS) {
      throw new UserError(
        `Il te faut au moins **${formatCoins(MIN_ROB_COINS)}** dans ton portefeuille pour tenter un vol. Gagnes-en avec \`/work\`.`,
      );
    }
    if (victim.coins < MIN_ROB_COINS) {
      throw new UserError(
        "Ce membre n'a presque rien sur lui, ça n'en vaut pas la peine. Choisis-en un autre.",
      );
    }
    assertReady(await acquireCooldown(tx, thiefId, guildId, CooldownType.ROB, 4 * HOUR_MS));

    const [from, to] = success ? [victim, thief] : [thief, victim];
    const amount = Math.max(1, Math.floor(from.coins * share));
    assertBalance(from.coins, -amount);
    assertBalance(to.coins, amount);
    await tx.user.update({ where: { id: from.id }, data: { coins: { decrement: amount } } });
    await tx.user.update({ where: { id: to.id }, data: { coins: { increment: amount } } });
    await tx.transaction.createMany({
      data: [
        { userId: from.id, type: TransactionType.ROB, amount: -amount, recipientId: to.userId },
        { userId: to.id, type: TransactionType.ROB, amount, recipientId: from.userId },
      ],
    });
    return amount;
  });
}

function assertReady(availableAt: Date | null): void {
  if (availableAt) {
    const wait = formatDuration(availableAt.getTime() - Date.now());
    throw new UserError(`Fais-toi oublier, puis réessaie dans **${wait}**.`, '⏰');
  }
}
