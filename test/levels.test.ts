import type { Message } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import {
  addXp,
  getLeaderboard,
  getRank,
  levelForXp,
  xpForLevel,
} from '../src/modules/levels/level.service';
import { createXpListener } from '../src/modules/levels/message-xp';
import { createUser, findUser, race, snowflake } from './helpers';

/** Imite juste assez un message Discord pour le gain d'XP. */
function fakeMessage(overrides: Record<string, unknown> = {}) {
  const send = vi.fn(() => Promise.resolve());
  const channels = new Map<string, unknown>();
  const fake = {
    guildId: snowflake(),
    author: { id: snowflake(), bot: false },
    webhookId: null,
    system: false,
    inGuild: () => true,
    guild: { channels: { cache: channels } },
    channel: { id: snowflake(), send },
    ...overrides,
  };
  return { fake, send, channels, message: fake as unknown as Message };
}

describe("gain d'XP", () => {
  it("ne récompense qu'un message par délai, même envoyés en rafale", async () => {
    const { fake, message } = fakeMessage();
    const listener = createXpListener();
    await race(10, () => listener(message));

    const user = await findUser(fake.guildId, fake.author.id);
    expect(user.messages).toBe(1);
    expect(user.xp).toBeGreaterThanOrEqual(15);
    expect(user.xp).toBeLessThanOrEqual(25);
  });

  it('récompense de nouveau après le délai', async () => {
    const { fake, message } = fakeMessage();
    await updateGuildConfig(fake.guildId, { xpCooldown: 0, xpMin: 10, xpMax: 10 });
    const listener = createXpListener();
    await listener(message);
    await listener(message);
    expect((await findUser(fake.guildId, fake.author.id)).xp).toBe(20);
  });

  it('ignore les bots, les webhooks, les messages système et privés', async () => {
    const listener = createXpListener();
    for (const overrides of [
      { author: { id: snowflake(), bot: true } },
      { webhookId: snowflake() },
      { system: true },
      { inGuild: () => false },
    ]) {
      const { fake, message } = fakeMessage(overrides);
      await listener(message);
      expect(await prisma.user.count({ where: { guildId: fake.guildId } })).toBe(0);
    }
  });

  it("annonce un niveau dans le salon configuré, et garde l'XP si l'envoi échoue", async () => {
    const { fake, send, channels, message } = fakeMessage();
    const configured = {
      id: snowflake(),
      isSendable: () => true,
      send: vi.fn(() => Promise.reject(new Error('Missing Access'))),
    };
    channels.set(configured.id, configured);
    const settings = { xpCooldown: 0, xpMin: 100, xpMax: 100 };
    const listener = createXpListener();

    await updateGuildConfig(fake.guildId, settings);
    await listener(message); // 100 XP : niveau 1
    await listener(message); // 200 XP : toujours niveau 1
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(expect.stringContaining('niveau **1**'));

    await updateGuildConfig(fake.guildId, {
      xpMin: 200,
      xpMax: 200,
      levelUpChannel: configured.id,
    });
    await listener(message); // 400 XP : niveau 2
    expect(configured.send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect((await findUser(fake.guildId, fake.author.id)).xp).toBe(400);
  });
});

describe('classement', () => {
  it('trie par XP et laisse de côté les membres sans XP', async () => {
    const guildId = snowflake();
    const [first, second, inactive] = [snowflake(), snowflake(), snowflake()];
    await addXp(second, guildId, 50);
    await addXp(first, guildId, 500);
    await createUser(guildId);

    expect((await getLeaderboard(guildId)).map((row) => row.userId)).toEqual([first, second]);
    expect((await getRank(first, guildId)).rank).toBe(1);
    expect((await getRank(second, guildId)).rank).toBe(2);
    expect((await getRank(inactive, guildId)).rank).toBeNull();
  });

  it('change de niveau exactement au seuil', () => {
    for (let level = 1; level <= 200; level++) {
      expect(levelForXp(xpForLevel(level))).toBe(level);
      expect(levelForXp(xpForLevel(level) - 1)).toBe(level - 1);
    }
  });
});
