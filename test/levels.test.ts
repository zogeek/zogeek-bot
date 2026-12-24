import {
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
  type GuildMember,
  type Message,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { getRichest, getWealthRank } from '../src/modules/economy/economy.service';
import { rank } from '../src/modules/levels/commands/rank';
import {
  addXp,
  getLeaderboard,
  getRank,
  levelForXp,
  xpForLevel,
} from '../src/modules/levels/level.service';
import { createXpListener } from '../src/modules/levels/message-xp';
import { giveRewards, setReward } from '../src/modules/levels/reward.service';
import { realGuild } from './discord';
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
    expect(send).toHaveBeenCalledWith({
      content: expect.stringContaining('niveau **1**') as string,
      allowedMentions: { users: [fake.author.id] },
    });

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

describe('récompenses de niveau', () => {
  /** Rôle que le bot peut donner, sauf si `editable` est faux. */
  const fakeRole = (guildId: string, editable = true) => {
    const id = snowflake();
    return {
      id,
      guild: { id: guildId, members: { me: null } },
      managed: false,
      editable,
      permissions: { any: () => false },
      toString: () => `<@&${id}>`,
    };
  };

  it('annonce les rôles reçus sans notifier ceux qui les ont déjà', async () => {
    const guildId = snowflake();
    const [given, blocked] = [fakeRole(guildId), fakeRole(guildId, false)];
    await setReward(guildId, 1, given.id);
    await setReward(guildId, 2, blocked.id);
    const roles = {
      cache: new Map([
        [given.id, given],
        [blocked.id, blocked],
      ]),
    };
    const guild = { id: guildId, channels: { cache: new Map() }, roles };
    const owned = new Map<string, unknown>();
    const add = (role: { id: string }) => {
      owned.set(role.id, role);
      return Promise.resolve();
    };
    const { fake, send, message } = fakeMessage({
      guildId,
      guild,
      member: { guild, roles: { cache: owned, add } },
    });
    await updateGuildConfig(guildId, { xpCooldown: 0, xpMin: 200, xpMax: 200 });
    const listener = createXpListener();
    await listener(message); // niveau 1
    await listener(message); // niveau 2, dont le rôle est trop haut
    const sent = (send.mock.calls as unknown as [{ content: string }][]).map(
      ([{ content }]) => content,
    );
    expect(sent[0]).toContain(`Tu reçois <@&${given.id}>`);
    expect(sent[1]).not.toContain('Tu reçois');
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ allowedMentions: { users: [fake.author.id] } }),
    );
  });

  // Envoyer toute la liste rendrait un rôle retiré au même moment, ou effacerait un rôle muet.
  it('ajoute chaque rôle sans réécrire la liste des rôles du membre', async () => {
    const { client, guild, put } = realGuild();
    const patch = vi.fn(() => Promise.resolve({}));
    client.rest.patch = patch;
    const add = (manager: unknown, data: unknown) =>
      (manager as { _add(data: unknown): unknown })._add(data);
    const [botRole, first, second] = [snowflake(), snowflake(), snowflake()];
    for (const [id, position, permissions] of [
      [botRole, 9, PermissionFlagsBits.ManageRoles],
      [first, 1, 0n],
      [second, 2, 0n],
    ] as const) {
      const permission = String(permissions);
      add(guild.roles, { id, name: id, position, permissions: permission, colors: {} });
    }
    add(guild.members, { user: { id: client.user?.id }, roles: [botRole] });
    const userId = snowflake();
    const member = add(guild.members, { user: { id: userId }, roles: [] }) as GuildMember;
    await setReward(guild.id, 1, first);
    await setReward(guild.id, 2, second);

    // Un refus ne doit pas priver le membre de l'autre rôle.
    put.mockRejectedValueOnce(new Error('Discord'));
    const given = await giveRewards(member, 2);
    expect(given).toHaveLength(1);
    expect(patch).not.toHaveBeenCalled();
    expect(put.mock.calls.map(([route]) => route).sort()).toEqual(
      [first, second].map((id) => `/guilds/${guild.id}/members/${userId}/roles/${id}`).sort(),
    );
  });

  it('/rank annonce la prochaine récompense que le bot peut vraiment donner', async () => {
    const guildId = snowflake();
    const [blocked, next] = [fakeRole(guildId, false), fakeRole(guildId)];
    await setReward(guildId, 3, snowflake());
    await setReward(guildId, 4, blocked.id);
    await setReward(guildId, 5, next.id);
    const show = async (xp: number) => {
      const userId = snowflake();
      await addXp(userId, guildId, xp);
      const reply = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
      await rank.execute({
        guildId,
        guild: {
          id: guildId,
          roles: {
            cache: new Map([
              [blocked.id, blocked],
              [next.id, next],
            ]),
          },
        },
        user: { id: userId, username: 'zoé', displayAvatarURL: () => 'https://example.com/a.png' },
        options: { getUser: () => null },
        reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return JSON.stringify(reply.mock.calls[0]?.[0].embeds[0]?.toJSON());
    };
    expect(await show(100)).toContain(`<@&${next.id}> au niveau **5**`);
    expect(await show(xpForLevel(5))).not.toContain('Prochaine récompense');
  });
});

describe('classement', () => {
  it('donne à chacun la place affichée dans la liste, même à égalité', async () => {
    const guildId = snowflake();
    const ids = Array.from({ length: 6 }, () => snowflake());
    await prisma.user.createMany({
      data: ids.map((userId, i) => ({
        guildId,
        userId,
        xp: i < 4 ? 100 : 50,
        coins: i < 4 ? 9 : 3,
      })),
    });
    const [byXp, byCoins] = [await getLeaderboard(guildId), await getRichest(guildId)];
    for (const userId of ids) {
      const place = (rows: { userId: string }[]) =>
        rows.findIndex((row) => row.userId === userId) + 1;
      expect((await getRank(userId, guildId)).rank).toBe(place(byXp));
      expect((await getWealthRank(userId, guildId))?.rank).toBe(place(byCoins));
    }
    expect(await getWealthRank(snowflake(), guildId)).toBeNull();
  });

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
