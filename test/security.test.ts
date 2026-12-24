import { Collection, type Guild, type GuildMember } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { updateGuildConfig } from '../src/core/guild-settings';
import { parseWords, setFilter } from '../src/modules/security/automod';
import { guardJoin } from '../src/modules/security/join-guard';
import { RAID_LOCK_MS, RaidDetector } from '../src/modules/security/raid-detector';
import { snowflake } from './helpers';

describe('RaidDetector', () => {
  const limit = { joins: 3, seconds: 10 };

  it('laisse passer des arrivées espacées', () => {
    const detector = new RaidDetector();
    for (let i = 0; i < 10; i++) {
      expect(detector.join('g', String(i), limit, i * 6000).kick).toEqual([]);
    }
  });

  it('expulse la vague, puis bloque les arrivées jusqu’au calme', () => {
    const detector = new RaidDetector();
    detector.join('g', 'a', limit, 0);
    detector.join('g', 'b', limit, 100);
    expect(detector.join('g', 'c', limit, 200)).toEqual({ started: true, kick: ['a', 'b', 'c'] });
    expect(detector.join('g', 'd', limit, 60_000)).toEqual({ started: false, kick: ['d'] });
    expect(detector.join('autre', 'e', limit, 60_000).kick).toEqual([]);
    expect(detector.join('g', 'f', limit, 60_001 + RAID_LOCK_MS).kick).toEqual([]);
  });

  it('ne compte qu’une fois un membre qui part et revient', () => {
    const detector = new RaidDetector();
    for (let i = 0; i < 5; i++) {
      expect(detector.join('g', 'a', limit, i * 100)).toEqual({ started: false, kick: [] });
    }
    expect(detector.join('g', 'b', limit, 600).kick).toEqual([]);
    expect(detector.join('g', 'c', limit, 700).kick).toEqual(['a', 'b', 'c']);
  });

  it('peut être remis à zéro', () => {
    const detector = new RaidDetector();
    for (const id of ['a', 'b', 'c']) detector.join('g', id, limit, 0);
    detector.reset('g');
    expect(detector.join('g', 'd', limit, 1).kick).toEqual([]);
  });
});

describe('arrivées', () => {
  function setup(ageDays: number, bot = false) {
    const kick = vi.fn(() => Promise.resolve());
    const guildId = snowflake();
    const member = {
      id: snowflake(),
      user: { bot, createdTimestamp: Date.now() - ageDays * 86_400_000 },
      guild: { id: guildId, members: { kick } },
    } as unknown as GuildMember;
    return { kick, guildId, member };
  }

  it("n'expulse personne par défaut", async () => {
    const { kick, member } = setup(0);
    await guardJoin(member);
    expect(kick).not.toHaveBeenCalled();
  });

  it('expulse le reste de la vague quand une expulsion échoue', async () => {
    const { kick, guildId, member } = setup(100);
    kick.mockRejectedValueOnce(new Error('réseau'));
    await updateGuildConfig(guildId, { raidJoins: 3, raidSeconds: 60 });
    for (let i = 0; i < 3; i++) await guardJoin({ ...member, id: snowflake() } as GuildMember);
    expect(kick).toHaveBeenCalledTimes(3);
  });

  it('expulse les comptes trop récents, mais pas les bots', async () => {
    for (const [ageDays, bot, calls] of [
      [2, false, 1],
      [8, false, 0],
      [2, true, 0],
    ] as const) {
      const { kick, guildId, member } = setup(ageDays, bot);
      await updateGuildConfig(guildId, { minAccountAgeDays: 7 });
      await guardJoin(member);
      expect(kick).toHaveBeenCalledTimes(calls);
    }
  });
});

describe('AutoMod', () => {
  function fakeGuild(rules: Record<string, unknown>[]) {
    const create = vi.fn(() => Promise.resolve());
    const guild = {
      client: { user: { id: 'bot' } },
      autoModerationRules: {
        fetch: () => Promise.resolve(new Collection(rules.map((rule, i) => [String(i), rule]))),
        create,
      },
    } as unknown as Guild;
    return { guild, create };
  }

  it('crée le filtre une fois et respecte une règle existante', async () => {
    const empty = fakeGuild([]);
    await setFilter(empty.guild, 'spam', true);
    expect(empty.create).toHaveBeenCalledOnce();

    const own = fakeGuild([
      { name: 'Zogeek · Spam', creatorId: 'bot', enabled: true, triggerType: 3 },
    ]);
    await setFilter(own.guild, 'spam', true);
    expect(own.create).not.toHaveBeenCalled();

    const foreign = fakeGuild([
      { name: 'Spam', creatorId: 'humain', enabled: true, triggerType: 3 },
    ]);
    await expect(setFilter(foreign.guild, 'spam', true)).rejects.toThrow(UserError);
  });

  it('nettoie la liste des mots', () => {
    expect(parseWords(' Un, deux ,,un')).toEqual(['un', 'deux']);
    expect(parseWords('')).toEqual([]);
    expect(() => parseWords('x'.repeat(61))).toThrow(UserError);
  });
});
