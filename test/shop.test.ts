import type { ButtonInteraction, ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { prisma } from '../src/database/client';
import { CooldownType, ItemCategory, TransactionType } from '../src/generated/prisma/client';
import { item } from '../src/modules/economy/commands/item';
import { shop, shopPages } from '../src/modules/economy/commands/shop';
import { slotsPayout } from '../src/modules/economy/commands/slots';
import { acquireCooldown } from '../src/modules/economy/cooldown.service';
import { getRichest, moveCoins } from '../src/modules/economy/economy.service';
import { commitCrime, rob, settleBet } from '../src/modules/economy/game.service';
import { itemLabel } from '../src/modules/economy/item-choices';
import { getItemQuantity } from '../src/modules/economy/item.service';
import {
  MAX_SHOP_ITEMS,
  buyItem,
  getShop,
  saveItem,
  sellItem,
  useItem,
  withdrawItem,
} from '../src/modules/economy/shop.service';
import { createUser, findUser, race, snowflake } from './helpers';

const input = {
  name: 'Épée',
  description: null,
  emoji: null,
  price: 30,
  sellPrice: 10,
  category: ItemCategory.COLLECTIBLE,
  roleId: null as string | null,
};

describe('boutique', () => {
  it('accepte tout emoji du serveur, même animé avec le nom le plus long', () => {
    const emoji = `<a:${'e'.repeat(32)}:${snowflake()}>`;
    const { options = [] } = item.data.toJSON();
    const set = options.find(({ name }) => name === 'set');
    const fields = set && 'options' in set ? (set.options ?? []) : [];
    const field = fields.find(({ name }) => name === 'emoji');
    expect(field).toHaveProperty('max_length');
    const max = field && 'max_length' in field ? (field.max_length ?? 0) : 0;
    // Un ID Discord peut aller jusqu'à 20 chiffres.
    expect(max).toBeGreaterThanOrEqual(emoji.length + 2);
  });

  it('dit où regarder à un membre qui n’a rien à vendre ni à utiliser', async () => {
    const [userId, guildId] = [snowflake(), snowflake()];
    await expect(sellItem(userId, guildId, 'épée', 1)).rejects.toThrow('/inventory');
    const use = useItem(userId, guildId, 'épée', () => Promise.resolve());
    await expect(use).rejects.toThrow('/shop');
  });

  it("n'achète pas à crédit et ne vend pas deux fois le même objet", async () => {
    const guildId = snowflake();
    const { userId, id } = await createUser(guildId, { coins: 100 });
    const item = await saveItem(guildId, input);

    expect(await race(10, () => buyItem(userId, guildId, item.id, 1))).toBe(3);
    expect((await findUser(guildId, userId)).coins).toBe(10);
    expect(await race(10, () => sellItem(userId, guildId, item.id, 1))).toBe(3);
    expect((await findUser(guildId, userId)).coins).toBe(40);
    expect(await getItemQuantity(userId, guildId, item.id)).toBe(0);
    const sum = await prisma.transaction.aggregate({
      where: { userId: id },
      _sum: { amount: true },
    });
    expect(sum._sum.amount).toBe(-60);
  });

  it('dit le prix quand il manque des coins, et la quantité possédée', async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 100 });
    const item = await saveItem(guildId, input);
    await expect(buyItem(userId, guildId, item.id, 4)).rejects.toThrow(
      "Il te faut **120 coins**, mais tu n'as que **100 coins**",
    );
    await expect(sellItem(userId, guildId, item.id, 1)).rejects.toThrow("Tu n'as pas cet objet");
    await buyItem(userId, guildId, item.id, 2);
    await expect(sellItem(userId, guildId, item.id, 3)).rejects.toThrow('**2** exemplaires');
  });

  it("refuse l'objet d'un autre serveur ou retiré de la vente", async () => {
    const [guildId, other] = [snowflake(), snowflake()];
    const { userId } = await createUser(guildId, { coins: 100 });
    const foreign = await saveItem(other, input);
    await expect(buyItem(userId, guildId, foreign.id, 1)).rejects.toThrow(UserError);

    const item = await saveItem(guildId, input);
    await withdrawItem(guildId, item.id);
    await expect(buyItem(userId, guildId, item.id, 1)).rejects.toThrow(UserError);
    expect(await getShop(guildId)).toEqual([]);
    // Redéfinir le même nom remet le même objet en vente.
    expect((await saveItem(guildId, input)).id).toBe(item.id);
  });

  it("garde l'objet si le rôle ne peut pas être donné", async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 100 });
    const item = await saveItem(guildId, { ...input, roleId: snowflake() });
    await buyItem(userId, guildId, item.id, 1);

    await expect(
      useItem(userId, guildId, item.id, () => Promise.reject(new Error('refus'))),
    ).rejects.toThrow('refus');
    expect(await getItemQuantity(userId, guildId, item.id)).toBe(1);
    expect(await race(5, () => useItem(userId, guildId, item.id, () => Promise.resolve()))).toBe(1);
  });

  it("n'utilise et ne vend pas le même exemplaire en même temps", async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 100 });
    const item = await saveItem(guildId, { ...input, roleId: snowflake() });
    await buyItem(userId, guildId, item.id, 3);
    const apply = vi.fn(() => Promise.resolve());
    const [used, sold] = await Promise.all([
      race(5, () => useItem(userId, guildId, item.id, apply)),
      race(5, () => sellItem(userId, guildId, item.id, 1)),
    ]);
    expect(used + sold).toBe(3);
    expect(apply).toHaveBeenCalledTimes(used);
    expect((await findUser(guildId, userId)).coins).toBe(10 + sold * 10);
    expect(await getItemQuantity(userId, guildId, item.id)).toBe(0);
  });

  it('ne bloque pas les coins du membre pendant que Discord donne le rôle', async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 100 });
    const item = await saveItem(guildId, { ...input, roleId: snowflake() });
    await buyItem(userId, guildId, item.id, 1);

    let answer = () => {};
    const discord = new Promise<void>((resolve) => (answer = resolve));
    const asked = vi.fn(() => discord);
    const using = useItem(userId, guildId, item.id, asked);
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    const spent = moveCoins(userId, guildId, -10, TransactionType.ADMIN).then(() => 'fait');
    // Discord n'attend une réponse que 3 secondes : au-delà, l'achat semblerait raté.
    const late = new Promise((resolve) => setTimeout(resolve, 2000, 'bloqué'));
    const outcome = await Promise.race([spent, late]);
    answer();
    await Promise.all([using, spent]);
    expect(outcome).toBe('fait');
    expect((await findUser(guildId, userId)).coins).toBe(60);
    expect(await getItemQuantity(userId, guildId, item.id)).toBe(0);
  });
});

describe('jeux', () => {
  it('ne laisse pas parier plus que son solde, même en rafale', async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 100 });
    expect(await race(10, () => settleBet(userId, guildId, 40, 0, 'test'))).toBe(2);
    expect((await findUser(guildId, userId)).coins).toBe(20);
    await expect(settleBet(userId, guildId, 40, 80, 'test')).rejects.toThrow(UserError);
  });

  it('paie les machines à sous', () => {
    expect(slotsPayout(['a', 'a', 'a'], 10)).toBe(120);
    expect(slotsPayout(['a', 'b', 'a'], 10)).toBe(15);
    expect(slotsPayout(['a', 'b', 'c'], 10)).toBe(0);
  });

  it("limite l'amende d'un crime au portefeuille, une fois par délai", async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 50 });
    expect(await race(5, () => commitCrime(userId, guildId, -200))).toBe(1);
    expect((await findUser(guildId, userId)).coins).toBe(0);
  });

  it('vole sans créer ni perdre de coins', async () => {
    const guildId = snowflake();
    const [thief, victim] = await Promise.all([
      createUser(guildId, { coins: 1000 }),
      createUser(guildId, { coins: 1000, bank: 500 }),
    ]);
    const done = await Promise.all([
      race(5, () => rob(thief.userId, victim.userId, guildId, true, 0.2)),
      race(5, () => rob(victim.userId, thief.userId, guildId, false, 0.1)),
    ]);
    expect(done).toEqual([1, 1]);
    const [a, b] = await Promise.all([
      findUser(guildId, thief.userId),
      findUser(guildId, victim.userId),
    ]);
    expect(a.coins + b.coins).toBe(2000);
    expect(b.bank).toBe(500);
    expect(
      (await getRichest(guildId)).map((row) => Number(row.total)).reduce((x, y) => x + y),
    ).toBe(2500);
  });

  it('relance un délai terminé que le nettoyage efface au même moment', async () => {
    const [userId, guildId] = [snowflake(), snowflake()];
    const type = CooldownType.WORK;
    const expiresAt = new Date(Date.now() - 1000);
    await prisma.cooldown.create({ data: { userId, guildId, type, expiresAt } });
    const left = await prisma.$transaction((tx) => {
      const createMany: typeof tx.cooldown.createMany = tx.cooldown.createMany.bind(tx.cooldown);
      vi.spyOn(tx.cooldown, 'createMany').mockImplementationOnce((async (args) => {
        const result = await createMany(args);
        await prisma.cooldown.deleteMany({ where: { guildId } });
        return result;
      }) as typeof tx.cooldown.createMany);
      return acquireCooldown(tx, userId, guildId, type, 60_000);
    });
    expect(left).toBeNull();
    const row = await prisma.cooldown.findFirstOrThrow({ where: { guildId } });
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('refuse de voler un membre sans argent, sans consommer le délai', async () => {
    const guildId = snowflake();
    const [thief, victim] = await Promise.all([
      createUser(guildId, { coins: 500 }),
      createUser(guildId),
    ]);
    await expect(rob(thief.userId, victim.userId, guildId, true, 0.2)).rejects.toThrow(UserError);
    expect(await prisma.cooldown.count({ where: { guildId } })).toBe(0);
  });
});

describe('/shop', () => {
  it("garde les tirets bas du nom d'un objet", async () => {
    const saved = await saveItem(snowflake(), { ...input, name: '_VIP_' });
    expect(itemLabel(saved)).toContain('**\\_VIP\\_**');
  });

  it('affiche tous les objets, même avec les textes les plus longs', async () => {
    const guildId = snowflake();
    for (let i = 0; i < MAX_SHOP_ITEMS; i++) {
      await saveItem(guildId, {
        ...input,
        name: String(i).padStart(50, 'n'),
        emoji: 'e'.repeat(40),
        description: 'd'.repeat(90),
        price: 1_000_000,
        roleId: snowflake(),
      });
    }
    const user = { id: snowflake() };
    // Leurs rôles sont supprimés : l'avertissement allonge encore le texte.
    const guild = { id: guildId, roles: { cache: new Map() } };
    const [reply, deferUpdate, editReply] = [vi.fn(), vi.fn(), vi.fn()];
    await shop.execute({
      guild,
      user,
      reply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    if (shopPages.kind !== 'button') throw new Error('Bouton introuvable');
    for (const page of ['1', '2', '3']) {
      const click = { guild, user, deferUpdate, editReply };
      await shopPages.execute(click as unknown as ButtonInteraction<'cached'>, [user.id, page]);
    }
    const messages = [...reply.mock.calls, ...editReply.mock.calls].map(
      ([message]) => message as { embeds: { toJSON(): { description?: string } }[] },
    );
    const text = messages.map(({ embeds }) => embeds[0]?.toJSON().description).join('\n');
    for (let i = 0; i < MAX_SHOP_ITEMS; i++) expect(text).toContain(String(i).padStart(50, 'n'));
    expect(text.match(/> d{90}/g)).toHaveLength(MAX_SHOP_ITEMS);
  });
});
