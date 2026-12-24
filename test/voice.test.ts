import {
  ChannelType,
  Collection,
  DiscordAPIError,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type VoiceState,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { getGuildSettings, setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { voice } from '../src/modules/voice/commands/voice';
import { voicehub } from '../src/modules/voice/commands/voicehub';
import {
  VOICE_MODULE,
  cleanVoices,
  fillName,
  handleVoiceState,
} from '../src/modules/voice/voice.channel';
import {
  initialOverwrites,
  lockedOverwrites,
  unlockedOverwrites,
  type Overwrite,
} from '../src/modules/voice/voice.permissions';
import { claimVoice, openVoice, releaseVoice } from '../src/modules/voice/voice.service';
import { race, snowflake } from './helpers';

const { Administrator, Connect, ManageChannels, SendMessages, Speak, ViewChannel } =
  PermissionFlagsBits;
const OLD = new Date(Date.now() - 3_600_000);
const apiError = (code: RESTJSONErrorCodes) =>
  new DiscordAPIError({ code, message: 'refus' }, code, 400, 'PATCH', '', {});
const ok = () => Promise.resolve();

function service() {
  const guildId = snowflake();
  const deleted = vi.fn(ok);
  const createChannel = vi.fn(() => Promise.resolve({ id: snowflake(), delete: deleted }));
  const open = (ownerId: string, channelExists = true) =>
    openVoice({
      guildId,
      ownerId,
      hubId: 'hub',
      channelExists: () => channelExists,
      createChannel,
    });
  const claim = (channelId: string, userId: string, apply = ok) =>
    claimVoice({ guildId, channelId, userId, isPresent: () => false }, apply);
  return { guildId, open, claim, createChannel, deleted };
}

describe('salons vocaux : accès simultanés', () => {
  it('ne crée qu’un salon par membre, même avec plusieurs entrées à la fois', async () => {
    const { open, createChannel } = service();
    const ownerId = snowflake();
    const voices = await Promise.all(Array.from({ length: 8 }, () => open(ownerId)));
    expect(new Set(voices.map(({ channelId }) => channelId)).size).toBe(1);
    expect(createChannel).toHaveBeenCalledOnce();
  });

  it('crée en même temps les salons de membres différents', async () => {
    const { guildId, open } = service();
    await Promise.all(Array.from({ length: 6 }, () => open(snowflake())));
    expect(await prisma.tempVoice.count({ where: { guildId } })).toBe(6);
  });

  it('ne supprime le salon qu’une fois', async () => {
    const { open } = service();
    const { channelId } = await open(snowflake());
    const remove = vi.fn(ok);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => releaseVoice(channelId, () => true, remove)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(remove).toHaveBeenCalledOnce();
  });

  it('attend la fin d’une suppression avant de recréer le salon du membre', async () => {
    const { open, createChannel } = service();
    const ownerId = snowflake();
    const { channelId } = await open(ownerId);
    let finish: () => void = () => undefined;
    let started: () => void = () => undefined;
    const removing = new Promise<void>((resolve) => (started = resolve));
    const release = releaseVoice(
      channelId,
      () => true,
      () => {
        started();
        return new Promise<void>((resolve) => (finish = resolve));
      },
    );
    await removing;
    const reopened = open(ownerId);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(createChannel).toHaveBeenCalledOnce();
    finish();
    await release;
    expect((await reopened).channelId).not.toBe(channelId);
    expect(createChannel).toHaveBeenCalledTimes(2);
  });

  it('ne donne un salon abandonné qu’à un seul membre', async () => {
    const { guildId, open } = service();
    const { channelId } = await open(snowflake());
    // Comme avec la commande, celui qui reprend un salon s'y trouve.
    const present = new Set<string>();
    const claim = () => {
      const userId = snowflake();
      present.add(userId);
      const isPresent = (id: string) => present.has(id);
      return claimVoice({ guildId, channelId, userId, isPresent }, ok);
    };
    expect(await race(6, claim)).toBe(1);
  });

  it('ne laisse pas un membre reprendre deux salons à la fois', async () => {
    const { guildId, open, claim } = service();
    const userId = snowflake();
    const channels = await Promise.all([1, 2, 3].map(() => open(snowflake())));
    const results = await Promise.allSettled(
      channels.map(({ channelId }) => claim(channelId, userId)),
    );
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.tempVoice.count({ where: { guildId, ownerId: userId } })).toBe(1);
  });
});

describe('salons vocaux : enregistrement', () => {
  it('garde le salon occupé, et celui que Discord refuse de supprimer', async () => {
    const { open } = service();
    const { channelId } = await open(snowflake());
    const remove = vi.fn(ok);
    expect(await releaseVoice(channelId, () => false, remove)).toBe(false);
    // Quelqu'un entre pendant l'attente du verrou.
    const isEmpty = vi.fn(() => false).mockReturnValueOnce(true);
    expect(await releaseVoice(channelId, isEmpty, remove)).toBe(false);
    expect(remove).not.toHaveBeenCalled();

    const refused = releaseVoice(
      channelId,
      () => true,
      () => Promise.reject(new Error('Discord')),
    );
    await expect(refused).rejects.toThrow('Discord');
    expect(await prisma.tempVoice.count({ where: { channelId } })).toBe(1);
  });

  it('remplace un salon disparu et ne laisse pas de salon orphelin', async () => {
    const { open, createChannel, deleted } = service();
    const [a, b] = [snowflake(), snowflake()];
    const first = await open(a);
    expect((await open(a, false)).channelId).not.toBe(first.channelId);

    const { channelId } = await open(a);
    createChannel.mockResolvedValueOnce({ id: channelId, delete: deleted });
    await expect(open(b)).rejects.toThrow();
    expect(deleted).toHaveBeenCalledOnce();
  });

  it('refuse de reprendre un salon occupé par son propriétaire, inconnu ou déjà à soi', async () => {
    const { guildId, open, claim } = service();
    const ownerId = snowflake();
    const { channelId } = await open(ownerId);
    const options = { guildId, channelId, userId: snowflake(), isPresent: () => true };
    await expect(claimVoice(options, ok)).rejects.toThrow('encore dans le salon');
    await expect(claim(channelId, ownerId)).rejects.toThrow(UserError);
    await expect(claim(snowflake(), snowflake())).rejects.toThrow(UserError);
    const failing = claim(channelId, snowflake(), () => Promise.reject(new Error('Discord')));
    await expect(failing).rejects.toThrow('Discord');
    expect(await prisma.tempVoice.findUnique({ where: { channelId } })).toMatchObject({ ownerId });
  });
});

describe('salons vocaux : permissions', () => {
  const role = (id: string, allow: bigint, deny: bigint): Overwrite => ({
    id,
    type: OverwriteType.Role,
    allow,
    deny,
  });
  // Salon réservé au rôle « membre ».
  const hub = [
    role('everyone', 0n, ViewChannel | Connect),
    role('membre', ViewChannel | Connect, 0n),
  ];
  const allowed = ViewChannel | Connect | ManageChannels;
  const find = (list: Overwrite[], id: string) => list.find((overwrite) => overwrite.id === id);

  it('reprend celles du salon de création, sans celles que le bot n’a pas', () => {
    const created = initialOverwrites([...hub, role('muet', 0n, Speak | Connect)], {
      ownerId: 'proprio',
      botId: 'bot',
      allowed,
    });
    expect(find(created, 'everyone')?.deny).toBe(ViewChannel | Connect);
    expect(find(created, 'muet')?.deny).toBe(Connect);
    expect(find(created, 'proprio')).toMatchObject({
      type: OverwriteType.Member,
      allow: ViewChannel | Connect,
    });
    expect((find(created, 'bot')?.allow ?? 0n) & ManageChannels).toBe(ManageChannels);
  });

  it('verrouille pour tous les rôles sauf l’équipe, puis rouvre comme avant', () => {
    const created = initialOverwrites(hub, { ownerId: 'proprio', botId: 'bot', allowed });
    const locked = lockedOverwrites(created, 'everyone', ['modo']);
    expect(find(locked, 'membre')).toMatchObject({ allow: ViewChannel, deny: Connect });
    expect(find(locked, 'modo')).toMatchObject({ allow: Connect, deny: 0n });
    expect(find(locked, 'proprio')).toEqual(find(created, 'proprio'));
    expect(lockedOverwrites([], 'everyone', [])).toEqual([role('everyone', 0n, Connect)]);

    // Un salon privé ne doit pas devenir public en étant déverrouillé.
    const byId = (list: Overwrite[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(unlockedOverwrites(locked, hub, allowed))).toEqual(byId(created));
  });

  it('garde au déverrouillage ce que l’équipe a changé dans le salon', () => {
    const rights = allowed | Speak | SendMessages;
    const open = [role('everyone', SendMessages, 0n), role('membre', ViewChannel | Connect, 0n)];
    const created = initialOverwrites(open, { ownerId: 'proprio', botId: 'bot', allowed: rights });
    // `/lock` de l'équipe, et un rôle rendu muet à la main.
    const changed = [
      ...created.filter(({ id }) => id !== 'everyone'),
      role('everyone', 0n, SendMessages),
      role('muet', 0n, Speak),
    ];
    const locked = lockedOverwrites(changed, 'everyone', ['modo']);
    for (const before of [changed, locked]) {
      const unlocked = unlockedOverwrites(before, open, rights);
      expect(find(unlocked, 'everyone')).toEqual(role('everyone', 0n, SendMessages));
      expect(find(unlocked, 'muet')).toEqual(role('muet', 0n, Speak));
      expect(find(unlocked, 'membre')).toEqual(role('membre', ViewChannel | Connect, 0n));
      expect(find(unlocked, 'modo')).toBeUndefined();
    }
  });

  it('remplit le nom sans dépasser la limite de Discord', () => {
    const member = { displayName: 'Zoé $&' } as GuildMember;
    expect(fillName(null, member)).toBe('🔊 Salon de Zoé $&');
    expect(fillName('{pseudo}'.repeat(30), member)).toHaveLength(100);
  });
});

/** Imite un serveur avec un salon de création, un membre et ce que le bot appelle sur Discord. */
async function fakeServer() {
  const [guildId, hubId, botId] = [snowflake(), snowflake(), snowflake()];
  const calls: string[] = [];
  const all = new PermissionsBitField(PermissionsBitField.All);
  const channels = new Collection<string, unknown>();
  const voiceStates = new Collection<string, { channelId: string | null; member: unknown }>();
  const guild = {
    id: guildId,
    name: 'Serveur',
    available: true,
    client: { user: { id: botId } },
    members: { me: { permissions: all } },
    roles: { cache: new Collection() },
    voiceStates: { cache: voiceStates },
    channels: { cache: channels, create: vi.fn() },
  };
  const addChannel = (id: string) => {
    const channel = {
      id,
      name: 'Salon',
      type: ChannelType.GuildVoice,
      guild,
      parent: null,
      bitrate: 64_000,
      permissionsFor: vi.fn(() => all),
      permissionOverwrites: {
        cache: new Collection(),
        edit: vi.fn(() => Promise.resolve(void calls.push('discord'))),
        set: vi.fn(() => Promise.resolve(void calls.push('discord'))),
      },
      setName: vi.fn(() => Promise.resolve(void calls.push('discord'))),
      setUserLimit: vi.fn(() => Promise.resolve(void calls.push('discord'))),
      delete: vi.fn(() => Promise.resolve(void channels.delete(id))),
    };
    channels.set(id, channel);
    return channel;
  };
  const hub = addChannel(hubId);
  guild.channels.create.mockImplementation(() => Promise.resolve(addChannel(snowflake())));

  const addMember = (bot = false) => {
    const id = snowflake();
    const state = { channelId: null as string | null, member: undefined as unknown };
    const member = {
      id,
      displayName: 'Zoé',
      guild,
      send: vi.fn((_text: string) => Promise.resolve({})),
      user: { id, bot, username: 'zoe', tag: 'zoe' },
      permissions: new PermissionsBitField(),
      voice: {
        get channelId() {
          return state.channelId;
        },
        get channel() {
          return channels.get(state.channelId ?? '') ?? null;
        },
        setChannel: vi.fn((channelId: string) => move(channelId)),
        disconnect: vi.fn(() => move(null)),
      },
    };
    state.member = member;
    voiceStates.set(id, state);
    /** Change de salon et joue l'événement que Discord envoie. */
    const move = async (channelId: string | null) => {
      const before = state.channelId;
      state.channelId = channelId;
      await handleVoiceState(
        { channelId: before } as VoiceState,
        {
          guild,
          member,
          channelId,
          channel: channels.get(channelId ?? '') ?? null,
        } as unknown as VoiceState,
      );
    };
    return { member, move, state };
  };
  await updateGuildConfig(guildId, { voiceHub: hubId });
  const client = {
    guilds: { cache: new Collection([[guildId, guild]]) },
  } as unknown as Client<true>;
  return { guildId, hubId, guild, hub, calls, channels, addChannel, addMember, client };
}

describe('salons vocaux : parcours', () => {
  it('crée le salon, y déplace le membre, puis le supprime quand il se vide', async () => {
    const { guildId, hubId, addMember, channels } = await fakeServer();
    const [owner, friend, bot] = [addMember(), addMember(), addMember(true)];
    await owner.move(hubId);
    const created = await prisma.tempVoice.findFirstOrThrow({ where: { guildId } });
    expect(created).toMatchObject({ ownerId: owner.member.id, hubId });
    expect(owner.state.channelId).toBe(created.channelId);

    await friend.move(created.channelId);
    await bot.move(created.channelId);
    await owner.move(null);
    expect(channels.has(created.channelId)).toBe(true);
    // Il ne reste qu'un bot de musique.
    await friend.move(null);
    expect(channels.has(created.channelId)).toBe(false);
    expect(await prisma.tempVoice.count({ where: { guildId } })).toBe(0);
  });

  it('donne un nouveau salon à qui repasse par le salon de création, ou lui rend le sien', async () => {
    const { hubId, guild, addMember, channels } = await fakeServer();
    const [owner, friend] = [addMember(), addMember()];
    await owner.move(hubId);
    const first = owner.state.channelId ?? '';
    await owner.move(hubId);
    const second = owner.state.channelId ?? '';
    expect(channels.has(first)).toBe(false);
    expect([hubId, first]).not.toContain(second);

    await friend.move(second);
    await owner.move(hubId);
    expect(owner.state.channelId).toBe(second);
    expect(guild.channels.create).toHaveBeenCalledTimes(2);

    // Quatrième entrée en moins d'une minute.
    await owner.move(hubId);
    expect(owner.state.channelId).toBeNull();
    expect(owner.member.send).toHaveBeenCalledOnce();
    expect(owner.member.send.mock.lastCall?.[0]).toMatch(/Réessaie dans \*\*\d+/);
  });

  it('supprime le salon si le membre est parti avant d’y être déplacé', async () => {
    const { guildId, hubId, addMember, channels } = await fakeServer();
    const { member, move, state } = addMember();
    member.voice.setChannel.mockImplementationOnce(() => {
      state.channelId = null;
      return Promise.reject(apiError(RESTJSONErrorCodes.TargetUserIsNotConnectedToVoice));
    });
    await move(hubId);
    expect([...channels.keys()]).toEqual([hubId]);
    expect(await prisma.tempVoice.count({ where: { guildId } })).toBe(0);
  });

  it('module désactivé : ne crée plus rien, mais supprime les salons ouverts', async () => {
    const { guildId, hubId, guild, addMember, channels } = await fakeServer();
    const owner = addMember();
    await owner.move(hubId);
    const { channelId } = owner.state;
    await setModuleEnabled(guildId, VOICE_MODULE, false);
    await owner.move(hubId);
    expect(channels.has(channelId ?? '')).toBe(false);
    expect(guild.channels.create).toHaveBeenCalledOnce();
  });

  it('ne crée rien quand une permission manque au bot', async () => {
    const { hubId, hub, guild, addMember } = await fakeServer();
    guild.members.me.permissions = new PermissionsBitField([ViewChannel, Connect]);
    const member = addMember();
    await expect(member.move(hubId)).rejects.toThrow('Déplacer des membres');
    // Rien ne s'affiche dans un salon vocal : le membre est prévenu en privé, une seule fois.
    await member.move(null);
    await expect(member.move(hubId)).rejects.toThrow('Déplacer des membres');
    expect(member.member.send).toHaveBeenCalledOnce();
    expect(member.member.send.mock.lastCall?.[0]).toContain('/voicehub view');

    // Sinon un rôle muet pourrait parler dans le nouveau salon.
    guild.members.me.permissions = new PermissionsBitField(
      PermissionsBitField.All & ~(Speak | Administrator),
    );
    const deny = new PermissionsBitField(Speak);
    const muted = { id: 'muet', type: OverwriteType.Role, allow: new PermissionsBitField(), deny };
    hub.permissionOverwrites.cache.set('muet', muted);
    await expect(addMember().move(hubId)).rejects.toThrow('Parler');
    expect(guild.channels.create).not.toHaveBeenCalled();
  });

  it('nettoie après un redémarrage, sauf pendant une panne de Discord', async () => {
    const { guildId, guild, addChannel, addMember, channels, client } = await fakeServer();
    const [empty, busy, gone, recent] = [snowflake(), snowflake(), snowflake(), snowflake()];
    for (const id of [empty, busy, recent]) addChannel(id);
    addMember().state.channelId = busy;
    await prisma.tempVoice.createMany({
      data: [empty, busy, gone, recent].map((channelId) => ({
        channelId,
        guildId,
        ownerId: snowflake(),
        hubId: 'hub',
        createdAt: channelId === recent ? new Date() : OLD,
      })),
    });
    const left = async () =>
      (await prisma.tempVoice.findMany({ where: { guildId } })).map((row) => row.channelId).sort();

    guild.available = false;
    await cleanVoices(client);
    expect(await left()).toHaveLength(4);

    guild.available = true;
    await cleanVoices(client);
    expect(await left()).toEqual([busy, recent].sort());
    expect(channels.has(empty)).toBe(false);
  });
});

describe('/voice', () => {
  async function setup() {
    const server = await fakeServer();
    const owner = server.addMember();
    await owner.move(server.hubId);
    const channel = server.channels.get(owner.state.channelId ?? '') as ReturnType<
      typeof server.addChannel
    >;
    const target = server.addMember();
    const run = async (
      subcommand: string,
      as: { member: { id: string; user: unknown } } = owner,
      name = 'Chill',
    ) => {
      server.calls.length = 0;
      const editReply = vi.fn((_text: string) => Promise.resolve(void server.calls.push('edit')));
      await voice.execute({
        guild: server.guild,
        guildId: server.guildId,
        client: server.guild.client,
        user: as.member.user,
        member: as.member,
        options: {
          getSubcommand: () => subcommand,
          getString: () => name,
          getInteger: () => 5,
          getMember: () => target.member,
        },
        deferReply: () => Promise.resolve(void server.calls.push('defer')),
        editReply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return editReply.mock.calls[0]?.[0];
    };
    return { ...server, owner, target, channel, run };
  }

  it.each(['rename', 'limit', 'lock', 'unlock', 'allow', 'kick'])(
    '%s répond avant d’appeler Discord, et seulement au propriétaire',
    async (subcommand) => {
      const { run, calls, target } = await setup();
      await run(subcommand);
      expect(calls).toEqual(['defer', 'discord', 'edit']);
      await expect(run(subcommand, target)).rejects.toThrow("Tu n'as pas de salon");
    },
  );

  it('kick sort le membre du salon, mais pas quelqu’un de l’équipe', async () => {
    const { run, target, channel } = await setup();
    await target.move(channel.id);
    await run('kick');
    expect(target.state.channelId).toBeNull();
    expect(target.member.send.mock.lastCall?.[0]).toContain('/voice allow');
    expect(channel.permissionOverwrites.edit).toHaveBeenCalledWith(
      target.member.id,
      { Connect: false },
      { type: OverwriteType.Member },
    );
    target.member.permissions = new PermissionsBitField(PermissionFlagsBits.MoveMembers);
    await expect(run('kick')).rejects.toThrow('équipe');
  });

  it('kick ne déconnecte pas un membre qui est dans un autre salon', async () => {
    const { run, target, addChannel } = await setup();
    const other = addChannel(snowflake()).id;
    await target.move(other);
    await run('kick');
    expect(target.state.channelId).toBe(other);
    expect(target.member.send).not.toHaveBeenCalled();
  });

  it('allow refuse un membre qui n’a pas accès au salon de création', async () => {
    const { run, hub, channel } = await setup();
    hub.permissionsFor.mockReturnValue(new PermissionsBitField(ViewChannel));
    await expect(run('allow')).rejects.toThrow("n'a pas accès");
    expect(channel.permissionOverwrites.edit).not.toHaveBeenCalled();
  });

  it('unlock refuse si le salon de création a disparu', async () => {
    const { run, channels, hubId, channel } = await setup();
    channels.delete(hubId);
    await expect(run('unlock')).rejects.toThrow(UserError);
    expect(channel.permissionOverwrites.set).not.toHaveBeenCalled();
  });

  it('rename prévient au lieu d’attendre la limite de Discord', async () => {
    const { run, channel } = await setup();
    await run('rename');
    await run('rename');
    await expect(run('rename')).rejects.toThrow('Réessaie dans');
    expect(channel.setName).toHaveBeenCalledTimes(2);
  });

  it('claim donne le salon quand le propriétaire est parti', async () => {
    const { run, owner, target, channel, guildId } = await setup();
    await expect(run('claim', target)).rejects.toThrow('Rejoins');
    await target.move(channel.id);
    await expect(run('claim', target)).rejects.toThrow('encore dans le salon');
    await owner.move(null);
    expect(await run('claim', target)).toContain('à toi');
    expect(await prisma.tempVoice.findFirst({ where: { guildId } })).toMatchObject({
      ownerId: target.member.id,
    });
  });
});

describe('/voicehub', () => {
  it('enregistre le salon, prévient s’il est muet et refuse un salon temporaire', async () => {
    const server = await fakeServer();
    const { guildId, guild, addChannel, addMember, channels, hubId } = server;
    const run = async (subcommand: string, channel?: unknown, name: string | null = null) => {
      const reply = vi.fn((_options: unknown) => Promise.resolve());
      await voicehub.execute({
        guildId,
        guild,
        options: {
          getSubcommand: () => subcommand,
          getChannel: () => channel,
          getString: () => name,
        },
        reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return JSON.stringify(reply.mock.calls[0]?.[0]);
    };
    const owner = addMember();
    await owner.move(hubId);
    await expect(run('set', channels.get(owner.state.channelId ?? ''))).rejects.toThrow(
      'temporaire',
    );

    const hub = addChannel(snowflake());
    expect(await run('set', hub, 'Vocal de {pseudo}')).toContain('Vocal de {pseudo}');
    expect((await getGuildSettings(guildId)).config).toMatchObject({ voiceHub: hub.id });

    hub.permissionsFor
      .mockReturnValueOnce(new PermissionsBitField(PermissionsBitField.All))
      .mockReturnValueOnce(new PermissionsBitField(ViewChannel));
    // Sans nom, le précédent est gardé.
    expect(await run('set', hub)).toMatch(/ne peut pas parler.*Vocal de/);

    guild.members.me.permissions = new PermissionsBitField();
    await expect(run('set', hub)).rejects.toThrow('Il me manque');
    expect(await run('disable')).toContain('arrêtée');
  });
});
