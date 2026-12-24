import { UserError } from '../../core/errors';
import { discordTransaction, prisma } from '../../database/client';
import { getOrCreateUser, lockUsers } from '../../database/users';
import { TransactionType, type Item, type ItemCategory } from '../../generated/prisma/client';
import { MAX_AMOUNT, assertBalance } from './economy.service';
import { give, take } from './item.service';

export const MAX_SHOP_ITEMS = 25;

export interface ItemInput {
  name: string;
  description: string | null;
  emoji: string | null;
  price: number;
  sellPrice: number;
  category: ItemCategory;
  roleId: string | null;
}

export function getShop(guildId: string): Promise<Item[]> {
  return prisma.item.findMany({
    where: { guildId, available: true },
    orderBy: [{ price: 'asc' }, { name: 'asc' }],
    take: MAX_SHOP_ITEMS,
  });
}

/** Crée un objet, ou remplace celui qui porte ce nom (les inventaires sont gardés). */
export async function saveItem(guildId: string, input: ItemInput): Promise<Item> {
  if (input.sellPrice > input.price) {
    throw new UserError(
      "Le prix de revente ne peut pas dépasser le prix d'achat. Baisse `sell-price`.",
    );
  }
  const { name, ...rest } = input;
  const data = { ...rest, usable: input.roleId !== null, available: true };
  const others = await prisma.item.count({
    where: { guildId, available: true, name: { not: name } },
  });
  if (others >= MAX_SHOP_ITEMS) {
    throw new UserError(
      `La boutique est limitée à ${MAX_SHOP_ITEMS} objets. Retires-en un avec \`/item remove\`.`,
    );
  }
  return prisma.item.upsert({
    where: { guildId_name: { guildId, name } },
    create: { guildId, name, ...data },
    update: data,
  });
}

/** Retire un objet de la vente. Les membres gardent ceux qu'ils possèdent. */
export async function withdrawItem(guildId: string, itemId: string): Promise<void> {
  const { count } = await prisma.item.updateMany({
    where: { id: itemId, guildId, available: true },
    data: { available: false },
  });
  if (count === 0)
    throw new UserError("Cet objet n'est pas en vente. Choisis-en un dans la liste proposée.");
}

export async function buyItem(
  userId: string,
  guildId: string,
  itemId: string,
  quantity: number,
): Promise<{ item: Item; total: number }> {
  return prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    const item = await tx.item.findFirst({ where: { id: itemId, guildId, available: true } });
    if (!item)
      throw new UserError(
        "Cet objet n'est pas en vente. Choisis-en un dans la liste proposée, ou regarde `/shop`.",
      );
    const total = item.price * quantity;
    assertBalance(user.coins, -total);

    await give(tx, user.id, itemId, quantity);
    if (total > 0) {
      await tx.user.update({ where: { id: user.id }, data: { coins: { decrement: total } } });
      await tx.transaction.create({
        data: { userId: user.id, type: TransactionType.SPEND_SHOP, amount: -total, itemId },
      });
    }
    return { item, total };
  });
}

export async function sellItem(
  userId: string,
  guildId: string,
  itemId: string,
  quantity: number,
): Promise<{ item: Item; total: number }> {
  return prisma.$transaction(async (tx) => {
    const [user] = await lockUsers(tx, guildId, [userId]);
    const item = await tx.item.findFirst({ where: { id: itemId, guildId } });
    if (!item)
      throw new UserError(
        "Cet objet est inconnu. Choisis-en un dans la liste proposée. Si elle est vide, tu n'as rien à revendre : regarde `/inventory`.",
      );
    if (item.sellPrice === 0)
      throw new UserError(
        'Cet objet ne peut pas être revendu. La liste proposée ne montre que ceux qui se revendent.',
      );
    const total = item.sellPrice * quantity;
    if (total > MAX_AMOUNT)
      throw new UserError('Cette quantité est trop élevée. Revends en plusieurs fois.');
    await take(tx, user.id, itemId, quantity);
    assertBalance(user.coins, total);

    await tx.user.update({ where: { id: user.id }, data: { coins: { increment: total } } });
    await tx.transaction.create({
      data: { userId: user.id, type: TransactionType.SELL_SHOP, amount: total, itemId },
    });
    return { item, total };
  });
}

/**
 * Consomme un objet. Si `apply` échoue, l'objet est gardé. Sans `lockUsers` : Discord peut être
 * lent, et les autres commandes du membre attendraient, coins dépensés, au-delà des 3 secondes
 * accordées pour répondre. La ligne de l'inventaire, modifiée d'un coup, suffit.
 */
export async function useItem(
  userId: string,
  guildId: string,
  itemId: string,
  apply: (roleId: string) => Promise<unknown>,
): Promise<Item> {
  const user = await getOrCreateUser(userId, guildId);
  return discordTransaction(async (tx) => {
    // Un à la fois par membre : deux objets différents peuvent donner le même rôle.
    const lock = `use:${guildId}:${userId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
    const item = await tx.item.findFirst({ where: { id: itemId, guildId } });
    if (!item?.roleId)
      throw new UserError(
        "Cet objet ne s'utilise pas. Choisis-en un dans la liste proposée. Si elle est vide, tu n'as aucun objet qui donne un rôle : regarde `/shop`.",
      );
    await take(tx, user.id, itemId, 1);
    await apply(item.roleId);
    return item;
  });
}
