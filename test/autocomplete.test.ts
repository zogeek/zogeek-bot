import type { AutocompleteInteraction } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { Registry } from '../src/core/registry';
import { prisma } from '../src/database/client';
import { formatDelay } from '../src/lib/format';
import { matches } from '../src/lib/search';
import { modules } from '../src/modules';
import { createReminder } from '../src/modules/utility/reminder.service';
import { createUser, snowflake } from './helpers';

const registry = new Registry(modules);

/** Ce que Discord propose quand `userId` tape `search`. */
async function choices(name: string, guildId: string, userId: string, search = '', sub = '') {
  let sent: { name: string; value: string }[] = [];
  await registry.commands.get(name)?.item.autocomplete?.({
    guildId,
    user: { id: userId },
    client: { registry },
    options: { getFocused: () => search, getSubcommand: () => sub },
    respond: (list: typeof sent) => Promise.resolve(void (sent = list)),
  } as unknown as AutocompleteInteraction<'cached'>);
  // Limites de Discord.
  expect(sent.length).toBeLessThanOrEqual(25);
  for (const choice of sent) expect(choice.name.length).toBeLessThanOrEqual(100);
  return sent.map((choice) => choice.name);
}

describe('listes proposées', () => {
  it('trouve un nom sans ses accents, ni ses majuscules', () => {
    expect(matches('Épée dorée', 'epee')).toBe(true);
    expect(matches('Cœur', 'coeur')).toBe(true);
    expect(matches('Epee', ' ÉPÉE ')).toBe(true);
    expect(matches('Épée', '')).toBe(true);
    expect(matches('Épée', 'arc')).toBe(false);
  });

  it('montre le prix à l’achat, puis la quantité possédée', async () => {
    const guildId = snowflake();
    const { id, userId } = await createUser(guildId);
    const item = await prisma.item.create({
      data: {
        guildId,
        name: 'Épée',
        price: 30,
        sellPrice: 10,
        category: 'CONSUMABLE',
        roleId: snowflake(),
      },
    });
    await prisma.inventoryItem.create({ data: { userId: id, itemId: item.id, quantity: 3 } });
    expect(await choices('buy', guildId, userId, 'epee')).toEqual(['Épée · 30 coins']);
    expect(await choices('sell', guildId, userId, 'epee')).toEqual([
      "Épée · tu en as 3, 10 coins l'unité",
    ]);
    expect(await choices('use', guildId, userId, 'epee')).toEqual(['Épée · tu en as 3']);
    expect(await choices('use', guildId, userId, 'arc')).toEqual([]);
  });

  it('distingue deux rappels au même texte', async () => {
    const [guildId, userId] = [snowflake(), snowflake()];
    for (const hours of [2, 5]) {
      const runAt = new Date(Date.now() + hours * 3_600_000);
      await createReminder({ guildId, userId, channelId: '1', text: 'é'.repeat(200), runAt });
    }
    const names = await choices('reminder', guildId, userId, 'eee');
    expect(names[0]).toMatch(/^dans 2h · é+…$/);
    expect(names[1]).toMatch(/^dans 5h · é+…$/);
  });

  it('distingue deux giveaways qui offrent la même chose', async () => {
    const guildId = snowflake();
    const create = (endsAt: Date, drawnAt: Date | null) =>
      prisma.giveaway.create({
        data: {
          guildId,
          channelId: '1',
          hostId: '1',
          prize: 'Nitro'.repeat(40),
          winnerCount: 1,
          endsAt,
          drawnAt,
        },
      });
    await create(new Date(Date.now() + 3_600_000), null);
    const past = new Date('2026-01-02T12:00:00Z');
    await create(past, past);
    expect((await choices('giveaway', guildId, '1', 'nitro', 'cancel'))[0]).toMatch(/fin dans 1h$/);
    expect((await choices('giveaway', guildId, '1', '', 'reroll'))[0]).toMatch(
      /terminé le 2 janv\. 2026.*13:00$/,
    );
  });

  it('arrondit un délai à la minute supérieure', () => {
    const now = new Date(0);
    expect(formatDelay(new Date(61_000), now)).toBe('dans 2m');
    expect(formatDelay(now, now)).toBe('maintenant');
  });
});
