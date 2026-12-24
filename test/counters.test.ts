import {
  ChannelType,
  Collection,
  DiscordAPIError,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
} from 'discord.js';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import type { CounterType } from '../src/generated/prisma/client';
import { countersModule } from '../src/modules/counters';
import { counter } from '../src/modules/counters/commands/counter';
import { countAll, counterName, defaultTemplate } from '../src/modules/counters/count';
import {
  MAX_COUNTERS,
  createCounter,
  deleteCounter,
  getCounters,
} from '../src/modules/counters/counter.service';
import { COUNTERS_MODULE, refreshAll, refreshCounters } from '../src/modules/counters/refresh';
import { race, snowflake } from './helpers';

const { Connect, ManageChannels, ManageRoles, Speak, ViewChannel } = PermissionFlagsBits;
const ALL = new PermissionsBitField(PermissionsBitField.All);
const TYPES: CounterType[] = ['MEMBERS', 'HUMANS', 'BOTS', 'BOOSTS'];
const apiError = (code: RESTJSONErrorCodes) =>
  new DiscordAPIError({ code, message: 'refus' }, code, 400, 'PATCH', '', {});

interface Overwrite {
  id: string;
  type: OverwriteType;
  allow: bigint;
  deny: bigint;
}

interface FakeChannel {
  id: string;
  name: string;
  children: { cache: Map<unknown, unknown> };
  permissionsFor: Mock<() => Readonly<PermissionsBitField>>;
  setName: Mock<(name: string) => Promise<FakeChannel>>;
  delete: Mock<() => Promise<void>>;
}

/** Serveur de 5 membres : 4 humains, dont 2 VIP, et 1 bot. */
function fakeServer() {
  const [guildId, botId, vip] = [snowflake(), snowflake(), snowflake()];
  const channels = new Collection<string, FakeChannel>();
  const journal = { id: snowflake(), isSendable: () => true, send: vi.fn(() => Promise.resolve()) };
  const members = new Collection(
    [0, 1, 2, 3, 4].map((index) => [
      snowflake(),
      { user: { bot: index === 4 }, roles: { cache: new Set(index < 2 ? [vip] : []) } },
    ]),
  );
  const guild = {
    id: guildId,
    available: true,
    memberCount: 5,
    premiumSubscriptionCount: 7,
    client: { user: { id: botId } },
    members: {
      cache: members,
      me: { permissions: ALL },
      fetch: vi.fn(() => Promise.resolve(members)),
    },
    roles: { cache: new Collection([[vip, { id: vip, name: 'VIP' }]]) },
    channels: {
      cache: channels,
      create: vi.fn((options: { name: string; permissionOverwrites: Overwrite[] }) =>
        Promise.resolve(addChannel(options.name)),
      ),
    },
  };
  function addChannel(
    name: string,
    type: ChannelType = ChannelType.GuildVoice,
    overwrites: Overwrite[] = [],
  ): FakeChannel {
    const id = snowflake();
    const channel: FakeChannel & Record<string, unknown> = {
      id,
      name,
      type,
      guild,
      children: { cache: new Map() },
      permissionsFor: vi.fn(() => ALL),
      permissionOverwrites: {
        cache: new Collection(
          overwrites.map((overwrite) => [
            overwrite.id,
            {
              ...overwrite,
              allow: new PermissionsBitField(overwrite.allow),
              deny: new PermissionsBitField(overwrite.deny),
            },
          ]),
        ),
      },
      isThread: () => false,
      setName: vi.fn((wanted: string) => {
        channel.name = wanted;
        return Promise.resolve(channel);
      }),
      delete: vi.fn(() => Promise.resolve(void channels.delete(id))),
      toString: () => `<#${id}>`,
    };
    channels.set(id, channel);
    return channel;
  }
  /** Compteur déjà enregistré, dont le salon affiche `name`. */
  const addCounter = async (name = 'ancien', type: CounterType = 'MEMBERS', roleId?: string) => {
    const channel = addChannel(name);
    await prisma.counter.create({
      data: { guildId, channelId: channel.id, type, roleId, template: 'Total : {nombre}' },
    });
    return channel;
  };
  const run = async (sub: string, values: Record<string, unknown> = {}) => {
    const editReply = vi.fn(
      (_message: { content?: string; embeds: { data: { description?: string } }[] }) =>
        Promise.resolve(),
    );
    const get = (name: string) => values[name] ?? null;
    await counter.execute({
      guild,
      guildId,
      user: { id: snowflake(), tag: 'zoé' },
      options: { getSubcommand: () => sub, getString: get, getRole: get, getChannel: get },
      deferReply: () => Promise.resolve(),
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    const sent = editReply.mock.calls[0]?.[0];
    return `${sent?.content ?? ''}\n${sent?.embeds[0]?.data.description ?? ''}`;
  };
  return {
    guild,
    real: guild as unknown as Guild,
    client: { guilds: { cache: new Collection([[guildId, guild]]) } } as unknown as Client<true>,
    guildId,
    botId,
    vip,
    journal,
    channels,
    addChannel,
    addCounter,
    run,
  };
}

function service() {
  const guildId = snowflake();
  const deleted = vi.fn(() => Promise.resolve());
  const createChannel = vi.fn(() => Promise.resolve({ id: snowflake(), delete: deleted }));
  const create = (type: CounterType, roleId: string | null = null, channelExists = true) =>
    createCounter({
      guildId,
      type,
      roleId,
      template: '{nombre}',
      channelExists: () => channelExists,
      createChannel,
    });
  return { guildId, create, createChannel, deleted };
}

describe('compteurs : accès simultanés', () => {
  it('ne crée qu’un salon par nombre, même avec plusieurs commandes à la fois', async () => {
    const { guildId, create, createChannel } = service();
    expect(await race(6, () => create('MEMBERS'))).toBe(1);
    expect(createChannel).toHaveBeenCalledOnce();
    expect(await getCounters(guildId)).toHaveLength(1);
  });

  it('ne dépasse pas la limite du serveur', async () => {
    const { guildId, create, createChannel } = service();
    expect(await race(MAX_COUNTERS + 4, () => create('ROLE', snowflake()))).toBe(MAX_COUNTERS);
    expect(createChannel).toHaveBeenCalledTimes(MAX_COUNTERS);
    expect(await getCounters(guildId)).toHaveLength(MAX_COUNTERS);
  });

  it('ne supprime le salon qu’une fois', async () => {
    const { guildId, create } = service();
    const { channelId } = await create('BOTS');
    const remove = vi.fn(() => Promise.resolve());
    expect(await race(5, () => deleteCounter(guildId, channelId, remove))).toBe(1);
    expect(remove).toHaveBeenCalledOnce();
  });

  it('regroupe les mises à jour demandées en même temps', async () => {
    const { real, addCounter } = fakeServer();
    const channel = await addCounter();
    await Promise.all(Array.from({ length: 8 }, () => refreshCounters(real)));
    expect(channel.setName).toHaveBeenCalledOnce();
    expect(channel.name).toBe('Total : 5');
  });
});

describe('compteurs : enregistrement', () => {
  it('ne garde ni salon ni compteur quand un seul des deux a réussi', async () => {
    const { guildId, create, createChannel, deleted } = service();
    createChannel.mockRejectedValueOnce(new Error('refus'));
    await expect(create('MEMBERS')).rejects.toThrow('refus');
    expect(await getCounters(guildId)).toEqual([]);

    // Le salon est créé, mais son ID est déjà pris en base.
    const taken = await service().create('MEMBERS');
    createChannel.mockResolvedValueOnce({ id: taken.channelId, delete: deleted });
    await expect(create('MEMBERS')).rejects.toThrow();
    expect(deleted).toHaveBeenCalledOnce();
  });

  it('remplace un compteur dont le salon a disparu', async () => {
    const { guildId, create } = service();
    const lost = await create('MEMBERS');
    const created = await create('MEMBERS', null, false);
    expect((await getCounters(guildId)).map(({ channelId }) => channelId)).toEqual([
      created.channelId,
    ]);
    expect(created.channelId).not.toBe(lost.channelId);
  });

  it("garde le compteur si Discord refuse la suppression, et ignore celui d'un autre serveur", async () => {
    const { guildId, create } = service();
    const { channelId } = await create('MEMBERS');
    const refuse = () => Promise.reject(new Error('refus'));
    await expect(deleteCounter(guildId, channelId, refuse)).rejects.toThrow('refus');
    const remove = vi.fn(() => Promise.resolve());
    await expect(deleteCounter(snowflake(), channelId, remove)).rejects.toThrow('inconnu');
    expect(remove).not.toHaveBeenCalled();
    expect(await getCounters(guildId)).toHaveLength(1);
  });

  it('oublie un salon supprimé à la main, même si le module est désactivé', async () => {
    const { guildId, addCounter } = fakeServer();
    const channel = await addCounter();
    const listener = countersModule.events?.[0];
    expect(listener).toMatchObject({ event: 'channelDelete', evenIfDisabled: true });
    await (listener?.execute as (channel: unknown) => Promise<void>)(channel);
    expect(await getCounters(guildId)).toEqual([]);
  });
});

describe('compteurs : nombres', () => {
  it('compte les membres, les bots, les boosts et un rôle', async () => {
    const { guild, real, vip } = fakeServer();
    const rows = [...TYPES.map((type) => ({ type, roleId: null }))];
    const role = { type: 'ROLE' as const, roleId: vip };
    const count = await countAll(real, [...rows, role]);
    expect([...rows, role].map(count)).toEqual([5, 4, 1, 7, 2]);
    expect(count({ type: 'ROLE', roleId: snowflake() })).toBeNull();
    // Le cache est au complet : ne rien demander à Discord.
    expect(guild.members.fetch).not.toHaveBeenCalled();
  });

  it('charge la liste une seule fois, et préfère ne rien dire à un nombre faux', async () => {
    const { guild, real } = fakeServer();
    // Après un redémarrage, presque personne n'est en mémoire.
    const complete = guild.members.cache;
    guild.members.cache = new Collection([...complete].slice(0, 1));
    const rows = TYPES.map((type) => ({ type, roleId: null }));
    expect(rows.map(await countAll(real, rows))).toEqual([5, 4, 1, 7]);
    expect(guild.members.fetch).toHaveBeenCalledOnce();

    await countAll(real, [{ type: 'MEMBERS', roleId: null }]);
    expect(guild.members.fetch).toHaveBeenCalledOnce();

    guild.members.fetch.mockRejectedValue(new Error('opcode 8 was rate limited'));
    expect(rows.map(await countAll(real, rows))).toEqual([5, null, null, 7]);
  });

  it('écrit un nom accepté par Discord', () => {
    expect(counterName('👥 Membres : {nombre}', 12_345)).toBe('👥 Membres : 12 345');
    expect(counterName(`{nombre}${'x'.repeat(200)}`, 1)).toHaveLength(100);
    expect(defaultTemplate('ROLE', 'x'.repeat(100)).length).toBeLessThanOrEqual(80);
  });
});

describe('compteurs : mise à jour', () => {
  it('ne renomme que si le nombre a changé, et deux fois par 10 minutes au plus', async () => {
    const { guild, client, addCounter } = fakeServer();
    const channel = await addCounter();
    await refreshAll(client);
    await refreshAll(client);
    expect(channel.setName).toHaveBeenCalledOnce();
    for (const memberCount of [6, 7, 8]) {
      guild.memberCount = memberCount;
      await refreshAll(client);
    }
    // Un troisième appel resterait bloqué par Discord.
    expect(channel.setName).toHaveBeenCalledTimes(2);
    expect(channel.name).toBe('Total : 6');
  });

  it('ne redemande pas un nom que Discord a retouché', async () => {
    const { real, addCounter } = fakeServer();
    const channel = await addCounter();
    channel.setName.mockImplementation(() => {
      channel.name = 'Total: 5';
      return Promise.resolve(channel);
    });
    await refreshCounters(real);
    await refreshCounters(real);
    expect(channel.setName).toHaveBeenCalledOnce();
  });

  it('ne touche à rien pendant une panne ou si le module est désactivé', async () => {
    const { guild, guildId, real, channels, addCounter } = fakeServer();
    const channel = await addCounter();
    await setModuleEnabled(guildId, COUNTERS_MODULE, false);
    await refreshCounters(real);
    await setModuleEnabled(guildId, COUNTERS_MODULE, true);
    guild.available = false;
    await refreshCounters(real);
    channels.clear();
    await refreshCounters(real);
    expect(channel.setName).not.toHaveBeenCalled();
    expect(await getCounters(guildId)).toHaveLength(1);
    // Serveur revenu, salon toujours absent : il a vraiment été supprimé.
    guild.available = true;
    await refreshCounters(real);
    expect(await getCounters(guildId)).toEqual([]);
  });

  it('signale une seule fois un salon bloqué, sans arrêter les autres', async () => {
    const { guildId, real, journal, channels, addCounter } = fakeServer();
    await updateGuildConfig(guildId, { logsChannel: journal.id });
    const [closed, refused, broken, fine] = [
      await addCounter(),
      await addCounter(),
      await addCounter(),
      await addCounter(),
    ];
    channels.set(journal.id, journal as never);
    closed.permissionsFor.mockReturnValue(new PermissionsBitField(ViewChannel));
    refused.setName.mockRejectedValue(apiError(RESTJSONErrorCodes.MissingPermissions));
    broken.setName.mockRejectedValue(new Error('panne'));
    await refreshCounters(real);
    await refreshCounters(real);
    expect(closed.setName).not.toHaveBeenCalled();
    expect(fine.name).toBe('Total : 5');
    expect(journal.send).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(journal.send.mock.calls)).toContain('Gérer les salons');

    // Permission rendue, puis reprise : le dire de nouveau.
    closed.permissionsFor.mockReturnValue(ALL);
    await refreshCounters(real);
    expect(closed.name).toBe('Total : 5');
    closed.permissionsFor.mockReturnValue(new PermissionsBitField(ViewChannel));
    closed.name = 'autre';
    // Même nom demandé, mais changé à la main entre-temps.
    await refreshCounters(real);
    expect(journal.send).toHaveBeenCalledTimes(3);
  });

  it('oublie un salon supprimé au moment de le renommer', async () => {
    const { guildId, real, addCounter } = fakeServer();
    const channel = await addCounter();
    channel.setName.mockRejectedValue(apiError(RESTJSONErrorCodes.UnknownChannel));
    await refreshCounters(real);
    expect(await getCounters(guildId)).toEqual([]);
  });
});

describe('/counter', () => {
  it('crée un salon fermé, que le bot peut encore modifier', async () => {
    const { guild, guildId, botId, run } = fakeServer();
    const text = await run('create', { type: 'HUMANS' });
    expect(text).toContain('✅ Compteur créé');
    expect(text).toContain('Membres, sans les bots');
    const [options] = guild.channels.create.mock.calls[0] ?? [];
    expect(options).toMatchObject({ name: '👥 Humains : 4', type: ChannelType.GuildVoice });
    expect(options?.permissionOverwrites).toEqual([
      { id: guildId, type: OverwriteType.Role, allow: 0n, deny: Connect },
      {
        id: botId,
        type: OverwriteType.Member,
        allow: ViewChannel | Connect | ManageChannels,
        deny: 0n,
      },
    ]);
  });

  it('garde secret un compteur rangé dans une catégorie privée', async () => {
    const { guild, guildId, addChannel, run } = fakeServer();
    const staff = snowflake();
    const { me } = guild.members;
    // Le bot n'a pas « Parler » : Discord refuserait un salon qui règle cette permission.
    me.permissions = new PermissionsBitField(ViewChannel | Connect | ManageChannels | ManageRoles);
    const category = addChannel('Équipe', ChannelType.GuildCategory, [
      { id: guildId, type: OverwriteType.Role, allow: 0n, deny: ViewChannel | Speak },
      { id: staff, type: OverwriteType.Role, allow: ViewChannel | Connect, deny: 0n },
    ]);
    await run('create', { type: 'MEMBERS', category });
    const [options] = guild.channels.create.mock.calls[0] ?? [];
    expect(options).toMatchObject({ parent: category.id });
    expect(options?.permissionOverwrites).toEqual(
      expect.arrayContaining([
        { id: guildId, type: OverwriteType.Role, allow: 0n, deny: ViewChannel | Connect },
        { id: staff, type: OverwriteType.Role, allow: ViewChannel, deny: Connect },
      ]),
    );
  });

  it('refuse, sans créer de salon, ce qui ne marcherait pas', async () => {
    const { guild, guildId, vip, addChannel, run } = fakeServer();
    const role = { id: vip, name: 'VIP' };
    await expect(run('create', { type: 'ROLE' })).rejects.toThrow('option `role`');
    await expect(run('create', { type: 'BOTS', role })).rejects.toThrow("Membres d'un rôle");
    await expect(run('create', { type: 'ROLE', role: { id: guildId } })).rejects.toThrow(
      'Tous les membres',
    );
    await expect(run('create', { type: 'BOTS', name: 'Bots' })).rejects.toThrow('{nombre}');

    const full = addChannel('Pleine', ChannelType.GuildCategory);
    full.children.cache = new Map(Array.from({ length: 50 }, (_, i) => [i, i]));
    await expect(run('create', { type: 'BOTS', category: full })).rejects.toThrow('pleine');

    guild.memberCount = 9;
    guild.members.fetch.mockRejectedValueOnce(new Error('opcode 8 was rate limited'));
    await expect(run('create', { type: 'BOTS' })).rejects.toThrow('Réessaie dans une minute');

    guild.members.me.permissions = new PermissionsBitField(ViewChannel | Connect);
    await expect(run('create', { type: 'MEMBERS' })).rejects.toThrow('Gérer les salons');
    expect(guild.channels.create).not.toHaveBeenCalled();
  });

  it('compte un rôle, puis signale sa suppression sans changer le nombre', async () => {
    const { guild, real, vip, channels, run } = fakeServer();
    await run('create', { type: 'ROLE', role: { id: vip, name: 'VIP' } });
    const channel = channels.first();
    expect(channel?.name).toBe('🎭 VIP : 2');
    guild.roles.cache.clear();
    await refreshCounters(real);
    expect(channel?.setName).not.toHaveBeenCalled();
    expect(await run('list')).toContain("Ce rôle n'existe plus");
  });

  it('renomme tout de suite, et prévient d’une variable inconnue', async () => {
    const { addCounter, run } = fakeServer();
    const channel = await addCounter('Total : 5');
    const text = await run('rename', {
      counter: channel.id,
      name: 'Nous  sommes {nombre} {membre}',
    });
    expect(channel.name).toBe('Nous sommes 5 {membre}');
    expect(text).toContain('variable inconnue');
    await expect(run('rename', { counter: 'x', name: '{nombre}' })).rejects.toThrow('inconnu');
    await expect(run('rename', { counter: channel.id, name: 'Nous' })).rejects.toThrow('{nombre}');
  });

  it('supprime le salon avec le compteur, même s’il vient de disparaître', async () => {
    const { guildId, channels, addCounter, run } = fakeServer();
    const [first, second] = [await addCounter(), await addCounter('b', 'BOTS')];
    expect(await run('delete', { counter: first.id })).toContain('🗑️');
    expect(channels.has(first.id)).toBe(false);
    second.delete.mockRejectedValue(apiError(RESTJSONErrorCodes.UnknownChannel));
    expect(await run('delete', { counter: second.id })).toContain('Aucun compteur');
    expect(await getCounters(guildId)).toEqual([]);
  });

  it('propose les compteurs pendant la frappe, sans tenir compte des accents', async () => {
    const { guild, guildId, addCounter } = fakeServer();
    const channel = await addCounter('Équipe : 5');
    await addCounter('Bots : 1', 'BOTS');
    const respond = vi.fn();
    await counter.autocomplete?.({
      guild,
      guildId,
      options: { getFocused: () => 'equipe' },
      respond,
    } as unknown as AutocompleteInteraction<'cached'>);
    expect(respond).toHaveBeenCalledExactlyOnceWith([
      { name: 'Équipe : 5 · Tous les membres', value: channel.id },
    ]);
  });
});
