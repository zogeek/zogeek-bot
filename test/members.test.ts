import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  Guild,
  GuildMember,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { prisma } from '../src/database/client';
import { memberLabels } from '../src/lib/members';
import { leaderboard } from '../src/modules/levels/commands/leaderboard';
import { sanctions } from '../src/modules/moderation/commands/sanctions';
import { noticeLifted } from '../src/modules/moderation/notice';
import { snowflake } from './helpers';

/** `cached` et `present` sont sur le serveur, tous les autres sont partis. */
function fakeGuild({ cached = [], present = [] }: { cached?: string[]; present?: string[] } = {}) {
  const fetchMembers = vi.fn((_options: { user: string[]; time: number }) =>
    Promise.resolve(new Map(present.map((id) => [id, {}]))),
  );
  const fetchUser = vi.fn((id: string) => Promise.resolve({ id, username: `_${id}_` }));
  const guild = {
    id: snowflake(),
    members: { cache: new Map(cached.map((id) => [id, {}])), fetch: fetchMembers },
    client: { users: { fetch: fetchUser } },
  } as unknown as Guild;
  return { guild, fetchMembers, fetchUser };
}

describe('membres partis dans une liste', () => {
  it('nomme ceux qui sont partis, et mentionne les autres', async () => {
    const { guild, fetchMembers, fetchUser } = fakeGuild({ cached: ['a'], present: ['b'] });
    const label = await memberLabels(guild, ['a', 'b', 'c', 'c']);
    expect(['a', 'b', 'c'].map(label)).toEqual(['<@a>', '<@b>', '**\\_c\\_** (parti)']);
    // Une seule demande, sans les membres déjà connus ni les doublons.
    expect(fetchMembers.mock.calls.map(([{ user }]) => user)).toEqual([['b', 'c']]);
    expect(fetchUser).toHaveBeenCalledExactlyOnceWith('c');
  });

  it('ne demande rien à Discord si tous sont connus', async () => {
    const { guild, fetchMembers } = fakeGuild({ cached: ['a'] });
    expect((await memberLabels(guild, ['a']))('a')).toBe('<@a>');
    expect(fetchMembers).not.toHaveBeenCalled();
  });

  it("n'annonce personne comme parti si Discord refuse ou tarde", async () => {
    const { guild, fetchMembers, fetchUser } = fakeGuild();
    fetchMembers.mockRejectedValueOnce(new Error('panne'));
    expect((await memberLabels(guild, ['a']))('a')).toBe('<@a>');
    // Un compte introuvable ne prive pas les autres de leur nom.
    fetchUser.mockRejectedValueOnce(new Error('Unknown User'));
    const label = await memberLabels(guild, ['a', 'b']);
    expect([label('a'), label('b')]).toEqual(['<@a>', '**\\_b\\_** (parti)']);

    const start = Date.now();
    fetchMembers.mockReturnValueOnce(new Promise(() => undefined));
    expect((await memberLabels(guild, ['a']))('a')).toBe('<@a>');
    // Discord n'attend la réponse d'une commande que 3 secondes.
    expect(Date.now() - start).toBeLessThan(2500);
  });

  it('apparaissent par leur nom dans le classement et les sanctions', async () => {
    const [here, gone, viewer] = [snowflake(), snowflake(), snowflake()];
    const { guild } = fakeGuild({ cached: [here] });
    const guildId = guild.id;
    await prisma.user.createMany({
      data: [here, gone].map((userId) => ({ userId, guildId, xp: 100, level: 1 })),
    });
    await prisma.sanction.create({
      data: { guildId, userId: here, moderatorId: gone, type: 'WARN', reason: 'spam' },
    });
    const read = async (command: typeof leaderboard) => {
      const reply = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
      await command.execute({
        guild,
        guildId,
        user: { id: viewer },
        options: { getUser: () => ({ id: here, username: 'zoe' }) },
        deferReply: () => Promise.resolve(),
        reply,
        editReply: reply,
      } as unknown as ChatInputCommandInteraction<'cached'> & ButtonInteraction<'cached'>);
      return reply.mock.calls[0]?.[0].embeds[0]?.data.description;
    };
    const name = `**\\_${gone}\\_** (parti)`;
    const ranking = await read(leaderboard);
    expect(ranking).toContain(name);
    expect(ranking).toContain(`<@${here}>`);
    expect(await read(sanctions)).toContain(`👮 Par ${name}`);
  });
});

describe('sanction levée', () => {
  it("prévient le membre, sans échouer s'il a fermé ses messages, et jamais un bot", async () => {
    const send = vi.fn((_text: string) => Promise.reject(new Error('Messages privés fermés')));
    const member = (bot: boolean) =>
      ({ id: 'a', user: { bot }, guild: { name: 'Serveur' }, send }) as unknown as GuildMember;
    await noticeLifted(member(false), 'Ton exclusion est levée.');
    expect(send).toHaveBeenCalledExactlyOnceWith('Ton exclusion est levée.\n**Serveur :** Serveur');
    await noticeLifted(member(true), 'Ton exclusion est levée.');
    expect(send).toHaveBeenCalledOnce();
  });
});
