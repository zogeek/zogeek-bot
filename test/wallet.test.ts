import type { ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import type { Command } from '../src/core/module';
import { prisma } from '../src/database/client';
import { formatCoins } from '../src/lib/format';
import { buy } from '../src/modules/economy/commands/buy';
import { crime } from '../src/modules/economy/commands/crime';
import { inventory } from '../src/modules/economy/commands/inventory';
import { rob } from '../src/modules/economy/commands/rob';
import { sell } from '../src/modules/economy/commands/sell';
import { shop } from '../src/modules/economy/commands/shop';
import { transfer } from '../src/modules/economy/commands/transfer';
import { createUser, findUser, snowflake } from './helpers';

type Reply = string | { embeds: EmbedBuilder[] };

/** Serveur avec un membre qui a 1000 coins, une autre cible, et un objet revendable qui donne un rôle. */
async function economy() {
  const guildId = snowflake();
  const roleId = snowflake();
  const roles = new Map<string, unknown>();
  const [me, other] = [
    await createUser(guildId, { coins: 1000 }),
    await createUser(guildId, { coins: 1000 }),
  ];
  const item = await prisma.item.create({
    data: { guildId, name: 'VIP', price: 30, sellPrice: 10, category: 'CONSUMABLE', roleId },
  });
  const run = async (command: Command, viewed = me.userId) => {
    const reply = vi.fn((_message: Reply) => Promise.resolve());
    await command.execute({
      guildId,
      guild: { id: guildId, roles: { cache: roles } },
      user: { id: me.userId, username: 'zoé' },
      options: {
        getString: () => item.id,
        getInteger: () => 2,
        getUser: () => ({ id: viewed, username: 'zoé' }),
        getMember: () => ({ id: other.userId, user: { bot: false }, toString: () => '@lou' }),
      },
      reply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    const message = reply.mock.calls[0]?.[0] ?? '';
    return typeof message === 'string' ? message : (message.embeds[0]?.data.description ?? '');
  };
  const addRole = (editable: boolean) =>
    roles.set(roleId, {
      id: roleId,
      guild: { id: guildId, members: { me: null } },
      managed: false,
      editable,
      permissions: { any: () => false },
      toString: () => `<@&${roleId}>`,
    });
  return { guildId, me, other, run, addRole, roleId };
}

describe('portefeuille après une opération', () => {
  it.each<[string, Command]>([
    ['/buy', buy],
    ['/transfer', transfer],
    ['/crime', crime],
    ['/rob', rob],
  ])('%s montre ce qu’il reste', async (_name, command) => {
    const { guildId, me, run } = await economy();
    const text = await run(command);
    const { coins } = await findUser(guildId, me.userId);
    expect(coins).not.toBe(1000);
    expect(text).toContain(`💵 Portefeuille : ${formatCoins(coins)}`);
  });

  it('/sell aussi', async () => {
    const { run } = await economy();
    await run(buy);
    expect(await run(sell)).toContain(`💵 Portefeuille : ${formatCoins(960)}`);
  });
});

describe('objets', () => {
  it('/inventory dit quoi faire de ses objets, pas de ceux des autres', async () => {
    const { run, other } = await economy();
    await run(buy);
    expect(await run(inventory)).toBe('📦 **VIP** × 2 · `/use` · se revend 10 coins');
    expect(await run(inventory, other.userId)).toContain('vide');
  });

  it('/shop avertit avant l’achat si le rôle ne peut plus être donné', async () => {
    const { run, addRole, roleId } = await economy();
    expect(await run(shop)).toContain("Son rôle n'est plus disponible");
    addRole(false);
    expect(await run(shop)).toContain("Son rôle n'est plus disponible");
    addRole(true);
    expect(await run(shop)).toContain(`🎭 Donne le rôle <@&${roleId}>`);
  });
});
