import { describe, expect, it } from 'vitest';

import { UserError } from '../src/core/errors';
import { prisma } from '../src/database/client';
import { CooldownType, ItemCategory, TransactionType } from '../src/generated/prisma/client';
import {
  MAX_AMOUNT,
  claimReward,
  deposit,
  moveCoins,
  transferCoins,
  withdraw,
} from '../src/modules/economy/economy.service';
import { addItem, getItemQuantity, transferItem } from '../src/modules/economy/item.service';
import { addXp } from '../src/modules/levels/level.service';
import { createUser, findUser, race, snowflake } from './helpers';

const daily = (userId: string, guildId: string) =>
  claimReward({
    userId,
    guildId,
    amount: 500,
    type: TransactionType.EARN_DAILY,
    cooldown: CooldownType.DAILY,
    cooldownMs: 60_000,
    waitMessage: (remaining) => `attends ${remaining}`,
  });

describe('économie sous accès concurrents', () => {
  it('ne dépense jamais deux fois les mêmes coins', async () => {
    const guildId = snowflake();
    const sender = await createUser(guildId, { coins: 100 });
    const recipient = await createUser(guildId);

    const done = await race(15, () => transferCoins(sender.userId, recipient.userId, guildId, 30));

    expect(done).toBe(3);
    expect((await findUser(guildId, sender.userId)).coins).toBe(10);
    expect((await findUser(guildId, recipient.userId)).coins).toBe(90);
    expect(await prisma.transaction.count({ where: { userId: sender.id } })).toBe(3);
  });

  it('supporte des transferts croisés sans interblocage', async () => {
    const guildId = snowflake();
    const a = await createUser(guildId, { coins: 1000 });
    const b = await createUser(guildId, { coins: 1000 });

    const done = await Promise.all([
      race(10, () => transferCoins(a.userId, b.userId, guildId, 7)),
      race(10, () => transferCoins(b.userId, a.userId, guildId, 7)),
    ]);

    expect(done).toEqual([10, 10]);
    expect((await findUser(guildId, a.userId)).coins).toBe(1000);
  });

  it("ne donne le daily qu'une fois, même à un nouveau membre", async () => {
    const guildId = snowflake();
    const userId = snowflake();

    expect(await race(15, () => daily(userId, guildId))).toBe(1);
    expect((await findUser(guildId, userId)).coins).toBe(500);
  });

  it('redonne le daily une fois le délai expiré, une seule fois', async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId);
    await prisma.cooldown.create({
      data: { userId, guildId, type: CooldownType.DAILY, expiresAt: new Date(Date.now() - 1000) },
    });

    expect(await race(10, () => daily(userId, guildId))).toBe(1);
    await expect(daily(userId, guildId)).rejects.toThrow(/attends (1m|59s)/);
  });

  it('respecte la limite de la banque', async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 5000 });

    expect(await race(10, () => deposit(userId, guildId, 300))).toBe(3);
    expect(await findUser(guildId, userId)).toMatchObject({ coins: 4100, bank: 900 });

    expect(await race(10, () => withdraw(userId, guildId, 400))).toBe(2);
    expect(await findUser(guildId, userId)).toMatchObject({ coins: 4900, bank: 100 });
  });

  it("ne duplique pas les objets et ne perd pas d'XP", async () => {
    const guildId = snowflake();
    const [a, b] = await Promise.all([createUser(guildId), createUser(guildId)]);
    const item = await prisma.item.create({
      data: { name: snowflake(), price: 1, sellPrice: 1, category: ItemCategory.TOOL },
    });
    await addItem(a.userId, guildId, item.id, 2);

    expect(await race(10, () => transferItem(a.userId, b.userId, guildId, item.id))).toBe(2);
    expect(await getItemQuantity(a.userId, guildId, item.id)).toBe(0);
    expect(await getItemQuantity(b.userId, guildId, item.id)).toBe(2);

    expect(await race(10, () => addXp(a.userId, guildId, 40))).toBe(10);
    expect(await findUser(guildId, a.userId)).toMatchObject({ xp: 400, level: 2, messages: 10 });
  });
});

describe('montants', () => {
  it('refuse un débit trop élevé avec un message pour le membre', async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 5 });
    const debit = moveCoins(userId, guildId, -6, TransactionType.SPEND_SHOP);
    await expect(debit).rejects.toThrow(UserError);
    expect((await findUser(guildId, userId)).coins).toBe(5);
  });

  it('refuse les montants négatifs, nuls ou décimaux', async () => {
    const guildId = snowflake();
    const [a, b] = await Promise.all([createUser(guildId), createUser(guildId, { coins: 100 })]);
    for (const amount of [-50, 0, 1.5]) {
      await expect(transferCoins(a.userId, b.userId, guildId, amount)).rejects.toThrow();
    }
    expect((await findUser(guildId, b.userId)).coins).toBe(100);
  });

  it('ne dépasse pas la capacité de la base', async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: MAX_AMOUNT });
    await expect(daily(userId, guildId)).rejects.toThrow('solde maximum');
    // La transaction annulée ne doit pas avoir consommé le délai.
    expect(await prisma.cooldown.count({ where: { userId, guildId } })).toBe(0);
  });
});
