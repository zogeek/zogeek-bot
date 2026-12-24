import { UserError } from '../../core/errors';
import { prisma } from '../../database/client';
import { getOrCreateUser, lockUsers } from '../../database/users';
import type { Prisma } from '../../generated/prisma/client';
import { formatNumber } from '../../lib/format';

export async function addItem(
  userId: string,
  guildId: string,
  itemId: string,
  quantity = 1,
): Promise<void> {
  assertQuantity(quantity);
  await prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    await give(tx, user.id, itemId, quantity);
  });
}

export async function removeItem(
  userId: string,
  guildId: string,
  itemId: string,
  quantity = 1,
): Promise<void> {
  assertQuantity(quantity);
  await prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    await take(tx, user.id, itemId, quantity);
  });
}

export async function transferItem(
  senderId: string,
  recipientId: string,
  guildId: string,
  itemId: string,
  quantity = 1,
): Promise<void> {
  assertQuantity(quantity);
  if (senderId === recipientId) {
    throw new UserError("Tu ne peux pas t'envoyer un objet à toi-même. Choisis un autre membre.");
  }
  await prisma.$transaction(async (tx) => {
    const [sender, recipient] = await lockUsers(tx, guildId, [senderId, recipientId]);
    await take(tx, sender.id, itemId, quantity);
    await give(tx, recipient.id, itemId, quantity);
  });
}

export async function getInventory(userId: string, guildId: string) {
  const user = await getOrCreateUser(userId, guildId);
  return prisma.inventoryItem.findMany({
    where: { userId: user.id },
    include: { item: true },
    orderBy: { acquiredAt: 'desc' },
  });
}

export async function getItemQuantity(
  userId: string,
  guildId: string,
  itemId: string,
): Promise<number> {
  const row = await prisma.inventoryItem.findFirst({
    where: { itemId, user: { userId, guildId } },
    select: { quantity: true },
  });
  return row?.quantity ?? 0;
}

// `ownerId` est le User.id interne, pas l'ID Discord. Le profil doit être verrouillé, sauf pour un
// `take` seul : il vérifie et retire en une fois.

export async function give(
  tx: Prisma.TransactionClient,
  ownerId: string,
  itemId: string,
  quantity: number,
): Promise<void> {
  await tx.inventoryItem.upsert({
    where: { userId_itemId: { userId: ownerId, itemId } },
    update: { quantity: { increment: quantity } },
    create: { userId: ownerId, itemId, quantity },
  });
}

export async function take(
  tx: Prisma.TransactionClient,
  ownerId: string,
  itemId: string,
  quantity: number,
): Promise<void> {
  const { count } = await tx.inventoryItem.updateMany({
    where: { userId: ownerId, itemId, quantity: { gte: quantity } },
    data: { quantity: { decrement: quantity } },
  });
  if (count === 0) {
    const row = await tx.inventoryItem.findUnique({
      where: { userId_itemId: { userId: ownerId, itemId } },
      select: { quantity: true },
    });
    throw new UserError(
      row
        ? `Tu n'as que **${formatNumber(row.quantity)}** exemplaire${row.quantity > 1 ? 's' : ''} de cet objet. Choisis une quantité plus petite.`
        : "Tu n'as pas cet objet. Regarde ce que tu possèdes avec `/inventory`.",
    );
  }
  await tx.inventoryItem.deleteMany({ where: { userId: ownerId, itemId, quantity: 0 } });
}

function assertQuantity(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new Error(`Quantité invalide : ${quantity}`);
  }
}
