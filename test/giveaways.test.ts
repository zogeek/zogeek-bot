import {
  DiscordAPIError,
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type EmbedBuilder,
  type Guild,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { giveaway as command } from '../src/modules/giveaways/commands/giveaway';
import { giveawaysModule } from '../src/modules/giveaways';
import { eligibility, endTask } from '../src/modules/giveaways/end.task';
import {
  countEntries,
  drawGiveaway,
  getGiveaway,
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
      endsAt: new Date(Date.now() + 60_000),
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
    expect(await toggleEntry(id, userId)).toBe(true);
    expect(await countEntries(id)).toBe(1);
    expect(await toggleEntry(id, userId)).toBe(false);
    expect(await countEntries(id)).toBe(0);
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
            available: true,
            roles: { cache: new Map([['role', {}]]) },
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
            isThread: () => false,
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

  it('attend le retour du serveur pour tirer, au lieu de conclure que personne ne gagne', async () => {
    const giveaway = await createGiveaway(1, 'role');
    const [winner] = await join(giveaway.id, 1);
    // Bot démarré pendant une panne : Discord ne donne que l'ID du serveur, sans ses rôles.
    const guild = {
      available: false,
      roles: { cache: new Map<string, unknown>() },
      members: {
        fetch: () => Promise.resolve({ roles: { cache: { has: () => true } } }),
      },
    };
    const client = {
      guilds: { fetch: () => Promise.resolve(guild) },
      channels: { fetch: () => Promise.resolve(null) },
    } as unknown as Client<true>;
    const run = () =>
      endTask.run({ giveawayId: giveaway.id }, { client, guildId: giveaway.guildId, attempt: 1 });
    const saved = () => prisma.giveaway.findUniqueOrThrow({ where: { id: giveaway.id } });

    await expect(run()).rejects.toThrow('indisponible');
    expect(await saved()).toMatchObject({ drawnAt: null, announcedAt: null });
    guild.available = true;
    guild.roles.cache.set('role', {});
    await run();
    expect((await saved()).winnerIds).toEqual([winner]);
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
      guild: { channels: { fetch: () => Promise.resolve(null) } },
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

const apiError = (code: number, message: string) =>
  new DiscordAPIError({ code, message }, code, 400, 'PATCH', '', {});

/** Salon qui refuse de modifier un message tant que le fil est archivé, comme Discord. */
function fakeChannel(thread = false) {
  const shown: { embeds: { data: { description?: string } }[] }[] = [];
  const channel = {
    archived: thread,
    guild: { members: { me: null as unknown } },
    permissionsFor: () => new PermissionsBitField(),
    isThread: () => thread,
    isSendable: () => true,
    isTextBased: () => true,
    setArchived: (archived: boolean) => {
      channel.archived = archived;
      return Promise.resolve();
    },
    send: vi.fn((_message: { content: string }) => {
      channel.archived = false;
      return Promise.resolve();
    }),
    messages: {
      edit: (_id: string, message: (typeof shown)[number]) => {
        if (channel.archived) return Promise.reject(apiError(50083, 'Thread is archived'));
        shown.push(message);
        return Promise.resolve();
      },
    },
  };
  return { channel, lastText: () => shown.at(-1)?.embeds[0]?.data.description ?? '' };
}

describe('clic au moment de la fin', () => {
  const button = giveawaysModule.components?.find(({ id }) => id === 'join');
  const click = (
    giveaway: { id: string; guildId: string },
    show: (message: { embeds: { data: { description?: string } }[] }) => Promise<unknown>,
  ) => {
    if (button?.kind !== 'button') throw new Error('Bouton introuvable');
    return button.execute(
      {
        guildId: giveaway.guildId,
        user: { id: snowflake() },
        member: { roles: { cache: new Map() } },
        update: show,
        editReply: show,
        deferUpdate: () => Promise.resolve(),
        followUp: () => Promise.resolve(),
      } as unknown as ButtonInteraction<'cached'>,
      [giveaway.id],
    );
  };

  it('ne parle pas de liste à un membre qui clique sur un giveaway annulé', async () => {
    const gone = { id: snowflake(), guildId: snowflake() };
    await expect(click(gone, () => Promise.resolve())).rejects.toThrow('annulé');
    // La commande, elle, a une liste : si elle est vide, la suite est de lancer un giveaway.
    await expect(getGiveaway(gone.guildId, gone.id)).rejects.toThrow('/giveaway create');
  });

  it("n'inscrit et ne retire plus personne après la fin ou le tirage", async () => {
    const ended = await createGiveaway();
    const [userId = ''] = await join(ended.id, 1);
    await prisma.giveaway.update({ where: { id: ended.id }, data: { endsAt: new Date() } });
    await expect(toggleEntry(ended.id, userId)).rejects.toThrow(UserError);
    await expect(toggleEntry(ended.id, snowflake())).rejects.toThrow(UserError);
    expect(await countEntries(ended.id)).toBe(1);

    const drawn = await drawGiveaway(await createGiveaway(), everyone);
    await expect(toggleEntry(drawn.id, snowflake())).rejects.toThrow(UserError);
  });

  it('affiche le bon total quand une mise à jour arrive en retard', async () => {
    const giveaway = await createGiveaway();
    let text = '';
    let release = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    const show = async (message: { embeds: { data: { description?: string } }[] }) => {
      const late = first;
      first = false;
      if (late) await slow;
      text = message.embeds[0]?.data.description ?? '';
    };
    const clicks = [click(giveaway, show)];
    await vi.waitFor(() => expect(first).toBe(false));
    clicks.push(click(giveaway, show));
    await vi.waitFor(async () => expect(await countEntries(giveaway.id)).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await Promise.all(clicks);
    await vi.waitFor(() => expect(text).toContain('Participants : **2**'));
  });
});

describe('giveaway dans un fil archivé', () => {
  it('annonce quand même le résultat', async () => {
    const giveaway = await createGiveaway();
    const [winner] = await join(giveaway.id, 1);
    const { channel, lastText } = fakeChannel(true);
    const client = {
      guilds: {
        fetch: () =>
          Promise.resolve({ available: true, members: { fetch: () => Promise.resolve({}) } }),
      },
      channels: { fetch: () => Promise.resolve(channel) },
    } as unknown as Client<true>;
    await endTask.run(
      { giveawayId: giveaway.id },
      { client, guildId: giveaway.guildId, attempt: 1 },
    );
    expect(channel.send).toHaveBeenCalledOnce();
    expect(lastText()).toContain(`<@${winner}>`);
  });
});

describe('résultat impossible à annoncer', () => {
  /** `open` : le salon est lu par tous, donc le journal peut nommer le lot et les gagnants. */
  async function end(refusal: { code: number } | null, { open = true, gone = false } = {}) {
    const giveaway = await createGiveaway();
    const { guildId, channelId } = giveaway;
    const [winner = ''] = await join(giveaway.id, 1);
    const logs = snowflake();
    await updateGuildConfig(guildId, { logsChannel: logs });
    const permissions = (visible: boolean) => () =>
      new PermissionsBitField(visible ? PermissionsBitField.All : undefined);
    const everyoneRole = { id: guildId };
    const { channel } = fakeChannel();
    if (refusal) channel.send.mockRejectedValue(apiError(refusal.code, 'refus'));
    const log = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
    const cache = new Map<string, unknown>();
    const guild = {
      id: guildId,
      available: true,
      roles: { cache: new Map(), everyone: everyoneRole },
      members: { fetch: () => Promise.resolve({}) },
      channels: { cache },
    };
    const target = { ...channel, id: channelId, guild, permissionsFor: permissions(open) };
    if (!gone) cache.set(channelId, target);
    cache.set(logs, {
      ...{ id: logs, guild, isSendable: () => true, send: log },
      permissionsFor: permissions(true),
    });
    const client = {
      guilds: { fetch: () => Promise.resolve(guild) },
      channels: {
        fetch: () =>
          gone ? Promise.reject(apiError(10003, 'Unknown Channel')) : Promise.resolve(target),
      },
    } as unknown as Client<true>;
    const run = () => endTask.run({ giveawayId: giveaway.id }, { client, guildId, attempt: 1 });
    await run();
    await run();
    const texts = log.mock.calls.map(([{ embeds }]) => embeds[0]?.data.description ?? '');
    return { texts, winner };
  }

  it('donne les gagnants au journal, une seule fois', async () => {
    const { texts, winner } = await end({ code: 50013 });
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain(winner);
    expect(texts[0]).toContain('Nitro');
  });

  it('ne montre rien à ceux qui ne voyaient pas le giveaway', async () => {
    for (const options of [{ open: false }, { gone: true }]) {
      const { texts, winner } = await end({ code: 50013 }, options);
      expect(texts).toHaveLength(1);
      expect(texts[0]).not.toContain(winner);
      expect(texts[0]).not.toContain('Nitro');
    }
  });

  it("n'écrit rien au journal quand l'annonce est passée", async () => {
    expect((await end(null)).texts).toEqual([]);
  });
});

describe('/giveaway reroll', () => {
  async function reroll(channel: unknown) {
    const giveaway = await createGiveaway();
    await join(giveaway.id, 2);
    await drawGiveaway(giveaway, everyone);
    const editReply = vi.fn((_text: string) => Promise.resolve());
    await command.execute({
      guildId: giveaway.guildId,
      guild: {
        // Un fil archivé n'est plus dans le cache après un redémarrage.
        channels: { cache: new Map(), fetch: () => Promise.resolve(channel) },
        members: { fetch: () => Promise.resolve({}) },
      },
      user: { id: snowflake() },
      options: { getSubcommand: () => 'reroll', getString: () => giveaway.id },
      deferReply: () => Promise.resolve(),
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    const { winnerIds } = await prisma.giveaway.findUniqueOrThrow({ where: { id: giveaway.id } });
    return { winner: winnerIds[0] ?? '', reply: editReply.mock.calls[0]?.[0] };
  }

  it('annonce et affiche le nouveau gagnant dans le message du giveaway', async () => {
    const { channel, lastText } = fakeChannel(true);
    const { winner } = await reroll(channel);
    expect(channel.send.mock.calls[0]?.[0].content).toContain(winner);
    expect(lastText()).toContain(winner);
  });

  it("ne prétend pas avoir annoncé le tirage si le salon n'existe plus", async () => {
    const { winner, reply } = await reroll(null);
    expect(reply).toContain(winner);
    expect(reply).not.toContain('annoncé :');
  });

  it('donne les gagnants si le bot ne peut plus écrire dans le salon', async () => {
    const { channel } = fakeChannel();
    channel.guild.members.me = {};
    channel.send.mockRejectedValue(apiError(50013, 'Missing Permissions'));
    const { winner, reply } = await reroll(channel);
    expect(reply).toContain(winner);
    expect(reply).toContain('préviens-les toi-même');
  });
});

describe('/giveaway create', () => {
  it("retire le message si l'enregistrement échoue : son bouton ne marcherait pas", async () => {
    const guildId = snowflake();
    const remove = vi.fn(() => Promise.resolve());
    const { channel } = fakeChannel();
    await expect(
      command.execute({
        guildId,
        channel: {
          ...channel,
          id: snowflake(),
          // Un ID refusé par la base imite une transaction expirée pendant l'envoi.
          send: () => Promise.resolve({ id: 1, delete: remove }),
        },
        user: { id: snowflake() },
        options: {
          getSubcommand: () => 'create',
          getString: (name: string) => (name === 'duration' ? '1h' : 'Nitro'),
          getInteger: () => null,
          getRole: () => null,
        },
        deferReply: () => Promise.resolve(),
      } as unknown as ChatInputCommandInteraction<'cached'>),
    ).rejects.toThrow();
    expect(remove).toHaveBeenCalledOnce();
    expect(await prisma.giveaway.count({ where: { guildId } })).toBe(0);
  });
});

describe('rôle requis supprimé', () => {
  it('ne demande pas chaque participant à Discord pour rien', async () => {
    const giveaway = await createGiveaway(1, snowflake());
    await join(giveaway.id, 5);
    const fetch = vi.fn(() => Promise.resolve({ roles: { cache: new Map() } }));
    const guild = { roles: { cache: new Map() }, members: { fetch } } as unknown as Guild;
    const { winnerIds } = await drawGiveaway(giveaway, eligibility(guild, giveaway));
    expect(winnerIds).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
