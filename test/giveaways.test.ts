import { DiscordAPIError, type ChatInputCommandInteraction, type Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { prisma } from '../src/database/client';
import { giveaway as command } from '../src/modules/giveaways/commands/giveaway';
import { endTask } from '../src/modules/giveaways/end.task';
import {
  drawGiveaway,
  rerollGiveaway,
  toggleEntry,
} from '../src/modules/giveaways/giveaway.service';
import { snowflake } from './helpers';

const createGiveaway = (winnerCount = 1, requiredRole: string | null = null) =>
  prisma.giveaway.create({
    data: {
      guildId: snowflake(),
      channelId: snowflake(),
      messageId: snowflake(),
      hostId: snowflake(),
      prize: 'Nitro',
      winnerCount,
      requiredRole,
      endsAt: new Date(),
    },
  });
const everyone = () => Promise.resolve(true);

async function join(giveawayId: string, count: number): Promise<string[]> {
  const ids = Array.from({ length: count }, snowflake);
  for (const id of ids) await toggleEntry(giveawayId, id);
  return ids;
}

describe('giveaways', () => {
  it('inscrit puis désinscrit', async () => {
    const { id } = await createGiveaway();
    const userId = snowflake();
    expect(await toggleEntry(id, userId)).toEqual({ joined: true, count: 1 });
    expect(await toggleEntry(id, userId)).toEqual({ joined: false, count: 0 });
  });

  it('retient un seul tirage, sans doublon ni membre inéligible', async () => {
    const giveaway = await createGiveaway(3);
    const [gone, ...others] = await join(giveaway.id, 5);
    const eligible = (id: string) => Promise.resolve(id !== gone);
    const draws = await Promise.all(
      Array.from({ length: 5 }, () => drawGiveaway(giveaway, eligible)),
    );
    const winners = draws[0]?.winnerIds ?? [];
    expect(new Set(winners).size).toBe(3);
    expect(others).toEqual(expect.arrayContaining(winners));
    for (const draw of draws) expect(draw.winnerIds).toEqual(winners);
  });

  it('relance avec un autre gagnant, seulement après la fin', async () => {
    const giveaway = await createGiveaway();
    await join(giveaway.id, 2);
    await expect(rerollGiveaway(giveaway, everyone)).rejects.toThrow(UserError);
    const drawn = await drawGiveaway(giveaway, everyone);
    expect(await rerollGiveaway(drawn, everyone)).not.toEqual(drawn.winnerIds);

    const lonely = await createGiveaway();
    await join(lonely.id, 1);
    const result = await drawGiveaway(lonely, everyone);
    await expect(rerollGiveaway(result, everyone)).rejects.toThrow(UserError);
  });

  it('annonce une seule fois et garde le même gagnant après une panne', async () => {
    const giveaway = await createGiveaway(1, 'role');
    const [winner, ...others] = await join(giveaway.id, 4);
    const unknownMember = new DiscordAPIError(
      { code: 10007, message: 'Unknown Member' },
      10007,
      404,
      'GET',
      '',
      {},
    );
    const send = vi.fn((_message: { content: string }) => Promise.resolve());
    send.mockRejectedValueOnce(new Error('réseau'));
    const client = {
      guilds: {
        fetch: () =>
          Promise.resolve({
            members: {
              fetch: (id: string) =>
                id === others[0]
                  ? Promise.reject(unknownMember)
                  : Promise.resolve({ roles: { cache: { has: () => id === winner } } }),
            },
          }),
      },
      channels: {
        fetch: () =>
          Promise.resolve({
            isSendable: () => true,
            messages: { edit: () => Promise.resolve() },
            send,
          }),
      },
    } as unknown as Client<true>;
    const run = () =>
      endTask.run({ giveawayId: giveaway.id }, { client, guildId: giveaway.guildId, attempt: 1 });

    await expect(run()).rejects.toThrow('réseau');
    await run();
    await run();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0].content).toContain(`<@${winner}>`);
  });

  it('ignore un giveaway annulé', async () => {
    await expect(
      endTask.run(
        { giveawayId: 'absent' },
        { client: {} as Client<true>, guildId: null, attempt: 1 },
      ),
    ).resolves.toBeUndefined();
  });
});

describe('/giveaway sur un giveaway dont la fin a été abandonnée', () => {
  const execute = (subcommand: string, guildId: string, id: string) =>
    command.execute({
      guildId,
      guild: { channels: { cache: new Map() } },
      user: { id: snowflake() },
      options: { getSubcommand: () => subcommand, getString: () => id },
      deferReply: () => Promise.resolve(),
      editReply: () => Promise.resolve(),
    } as unknown as ChatInputCommandInteraction<'cached'>);
  const findEnd = (key: string) =>
    prisma.scheduledTask.findUnique({ where: { type_key: { type: endTask.type, key } } });

  it('relance le tirage avec end', async () => {
    const { id, guildId } = await createGiveaway();
    await execute('end', guildId, id);
    expect(await findEnd(id)).toMatchObject({ failedAt: null, attempts: 0 });

    await prisma.giveaway.update({
      where: { id },
      data: { drawnAt: new Date(), announcedAt: new Date() },
    });
    await expect(execute('end', guildId, id)).rejects.toThrow(UserError);
  });

  it('annule avec cancel, mais jamais après le tirage', async () => {
    const stuck = await createGiveaway();
    await execute('cancel', stuck.guildId, stuck.id);
    expect(await prisma.giveaway.findUnique({ where: { id: stuck.id } })).toBeNull();

    const drawn = await drawGiveaway(await createGiveaway(), everyone);
    await expect(execute('cancel', drawn.guildId, drawn.id)).rejects.toThrow(UserError);
  });
});
