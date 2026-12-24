import {
  AttachmentFlags,
  ChannelType,
  DiscordAPIError,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type ChatInputCommandInteraction,
  type Message,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { runListener } from '../src/core/events';
import { getGuildSettings, setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { Registry } from '../src/core/registry';
import { prisma } from '../src/database/client';
import { starboardModule } from '../src/modules/starboard';
import { starboard } from '../src/modules/starboard/commands/starboard';
import { forgetStarred, getStarred, publishCopy } from '../src/modules/starboard/starboard.service';
import { realGuild } from './discord';
import { race, snowflake } from './helpers';

const { ViewChannel, SendMessages, ReadMessageHistory } = PermissionFlagsBits;
const ok = () => Promise.resolve();

interface Sent {
  content: string;
  embeds: {
    description: string;
    image?: { url: string };
    author?: { name: string };
  }[];
}

function discordError(code: number, status = 404) {
  return new DiscordAPIError({ code, message: 'Erreur' }, code, status, 'GET', '', {});
}
const unknownMessage = () => discordError(RESTJSONErrorCodes.UnknownMessage);
const forbidden = () => discordError(RESTJSONErrorCodes.MissingPermissions, 403);

/** Serveur avec un salon public et un tableau d'honneur, et des messages tenus par un faux Discord. */
async function setup(stars = 2) {
  const { client, guild, receive } = realGuild(new Registry([starboardModule]).partials());
  guild.roles.everyone.permissions = new PermissionsBitField([
    ViewChannel,
    SendMessages,
    ReadMessageHistory,
  ]).freeze();
  const addChannel = (data: Record<string, unknown> = {}) => {
    const id = snowflake();
    receive('ChannelCreate', {
      id,
      guild_id: guild.id,
      name: 'salon',
      type: ChannelType.GuildText,
      position: 1,
      permission_overwrites: [],
      ...data,
    });
    return id;
  };
  const [source, board] = [addChannel(), addChannel()];
  await updateGuildConfig(guild.id, { starboardChannel: board, starboardMin: stars });

  /** Messages des membres : absents du cache de discord.js, comme après un redémarrage. */
  const messages = new Map<string, Record<string, unknown>>();
  const reactions = new Map<string, { id: string; bot?: boolean; burst?: boolean }[]>();
  /** Copies visibles sur le tableau. */
  const copies = new Map<string, Sent>();

  const author = { id: snowflake(), username: 'zoé', discriminator: '0', avatar: null };
  const get = vi.fn(async (route: string, options?: { query?: URLSearchParams }) => {
    await new Promise((resolve) => setTimeout(resolve, 2));
    const [, messageId = '', kind] =
      /^\/channels\/\d+\/messages\/(\d+)(\/reactions)?/.exec(route) ?? [];
    const message = messages.get(messageId);
    if (!message) throw unknownMessage();
    // Comme Discord : les super réactions sont dans une liste à part.
    const burst = options?.query?.get('type') === '1';
    return kind
      ? (reactions.get(messageId) ?? []).filter((user) => Boolean(user.burst) === burst)
      : message;
  });
  const post = vi.fn((route: string, options?: { body?: unknown }) => {
    const id = snowflake();
    copies.set(id, options?.body as Sent);
    return Promise.resolve({ id, channel_id: route.split('/')[2], author, content: '' });
  });
  const patch = vi.fn((route: string, options?: { body?: unknown }) => {
    const id = route.split('/').at(-1) ?? '';
    if (!copies.has(id)) return Promise.reject(unknownMessage());
    copies.set(id, options?.body as Sent);
    return Promise.resolve({ id, channel_id: route.split('/')[2], author, content: '' });
  });
  const remove = vi.fn((route: string) => {
    if (!copies.delete(route.split('/').at(-1) ?? '')) return Promise.reject(unknownMessage());
    return Promise.resolve();
  });
  Object.assign(client.rest, { get, post, patch, delete: remove });

  const pending: Promise<void>[] = [];
  for (const listener of starboardModule.events ?? []) {
    client.on(listener.event, (...args: unknown[]) => {
      pending.push(runListener(starboardModule, listener, args));
    });
  }
  /** Joue des événements reçus en même temps, puis attend la fin de leur traitement. */
  const play = async (...events: [action: string, data: Record<string, unknown>][]) => {
    for (const [action, data] of events) {
      const result = receive(action, { guild_id: guild.id, ...data });
      // discord.js émet celui-ci en dehors de son action.
      const { old, updated } = result as { old?: Message<true>; updated?: Message<true> };
      if (old && updated) client.emit('messageUpdate', old, updated);
    }
    await Promise.all(pending.splice(0));
  };

  const write = (data: Record<string, unknown> = {}, channelId = source) => {
    const id = snowflake();
    messages.set(id, {
      id,
      channel_id: channelId,
      guild_id: guild.id,
      author,
      type: 0,
      content: 'Bonne blague',
      timestamp: new Date().toISOString(),
      attachments: [],
      embeds: [],
      mentions: [],
      ...data,
    });
    reactions.set(id, []);
    return id;
  };
  type Event = [string, Record<string, unknown>];
  const reaction = (id: string, userId: string, name = '⭐'): Record<string, unknown> => ({
    channel_id: messages.get(id)?.channel_id,
    message_id: id,
    user_id: userId,
    emoji: { id: null, name },
  });
  const star = (
    id: string,
    user: { id: string; bot?: boolean; burst?: boolean } = { id: snowflake() },
  ): Event => {
    reactions.get(id)?.push(user);
    return ['MessageReactionAdd', reaction(id, user.id)];
  };
  const unstar = (id: string): Event => {
    const user = reactions.get(id)?.pop();
    return ['MessageReactionRemove', reaction(id, user?.id ?? '')];
  };
  const erase = (id: string): Event => {
    const channelId = messages.get(id)?.channel_id;
    messages.delete(id);
    return ['MessageDelete', { id, channel_id: channelId }];
  };
  return {
    ...{ guild, source, board, author, addChannel, messages, reactions, copies },
    ...{ get, post, patch, remove, play, write, star, unstar, erase, reaction },
    shown: () => [...copies.values()],
  };
}

describe("tableau d'honneur : accès simultanés", () => {
  it('publie une seule copie, avec le total exact, quand les étoiles arrivent ensemble', async () => {
    const { play, write, star, post, shown } = await setup();
    const id = write();
    await play(...Array.from({ length: 12 }, () => star(id)));
    expect(post).toHaveBeenCalledOnce();
    expect(shown()).toHaveLength(1);
    expect(shown()[0]?.content).toContain('**12**');
  });

  it('ne laisse pas de copie si le message est supprimé pendant sa publication', async () => {
    const { play, write, star, erase, copies } = await setup();
    const id = write();
    await play(star(id), star(id), star(id), erase(id));
    expect(copies.size).toBe(0);
    expect(await getStarred(id)).toBeNull();
  });

  it('ne publie et ne retire qu’une fois, même sans la file en mémoire', async () => {
    const data = { messageId: snowflake(), guildId: snowflake(), boardId: snowflake() };
    const send = vi.fn(() => Promise.resolve({ id: snowflake(), delete: ok }));
    expect(await race(5, () => publishCopy(data, send))).toBe(5);
    expect(send).toHaveBeenCalledOnce();
    const removePost = vi.fn(ok);
    expect(await race(5, () => forgetStarred(data.messageId, removePost))).toBe(5);
    expect(removePost).toHaveBeenCalledOnce();
  });

  it('ne garde rien si Discord refuse la copie, ni si la base refuse après lui', async () => {
    const data = { messageId: snowflake(), guildId: snowflake(), boardId: snowflake() };
    await expect(publishCopy(data, () => Promise.reject(new Error('Discord')))).rejects.toThrow();
    expect(await getStarred(data.messageId)).toBeNull();

    const postId = snowflake();
    await publishCopy(data, () => Promise.resolve({ id: postId, delete: ok }));
    const orphan = vi.fn(ok);
    // Même `postId` : la contrainte d'unicité fait échouer l'écriture qui suit l'envoi.
    await expect(
      publishCopy({ ...data, messageId: snowflake() }, () =>
        Promise.resolve({ id: postId, delete: orphan }),
      ),
    ).rejects.toThrow();
    expect(orphan).toHaveBeenCalledOnce();
  });
});

describe("tableau d'honneur : étoiles", () => {
  it('dit une fois dans le journal que le bot ne peut plus y écrire', async () => {
    const { guild, board, author, addChannel, post, play, write, star, shown } = await setup(1);
    await updateGuildConfig(guild.id, { logsChannel: addChannel() });
    const journal: string[] = [];
    const publish = post.getMockImplementation();
    if (!publish) throw new Error('Envoi simulé introuvable');
    post.mockImplementation((route, options) => {
      if (route.includes(board)) return Promise.reject(forbidden());
      journal.push(JSON.stringify(options?.body));
      return Promise.resolve({
        id: snowflake(),
        channel_id: route.split('/')[2],
        author,
        content: '',
      });
    });
    const id = write();
    await play(star(id));
    await play(star(id));
    expect(journal).toHaveLength(1);
    expect(journal[0]).toContain("Tableau d'honneur bloqué");
    post.mockImplementation(publish);
    await play(star(id));
    expect(shown()).toHaveLength(1);
  });

  it('ignore l’auteur, les bots et les autres emojis', async () => {
    const { play, write, star, author, copies, get, reaction } = await setup();
    const id = write();
    await play(star(id, author), star(id, { id: snowflake(), bot: true }), star(id));
    expect(copies.size).toBe(0);
    get.mockClear();
    await play(['MessageReactionAdd', reaction(id, snowflake(), '🔥')]);
    expect(get).not.toHaveBeenCalled();
    await play(star(id));
    expect(copies.size).toBe(1);
  });

  it('compte les super réactions, et une seule fois chaque membre', async () => {
    const { play, write, star, author, shown } = await setup(2);
    const id = write();
    const both = snowflake();
    await play(star(id, { id: both }), star(id, { id: both, burst: true }));
    await play(star(id, { ...author, burst: true }));
    expect(shown()).toEqual([]);
    await play(star(id, { id: snowflake(), burst: true }));
    expect(shown()[0]?.content).toContain('**2**');
  });

  it('garde la copie sous le seuil et la retire à zéro', async () => {
    const { play, write, star, unstar, shown, reactions, source } = await setup();
    const id = write();
    await play(star(id), star(id));
    await play(unstar(id));
    expect(shown()[0]?.content).toContain('**1**');
    await play(unstar(id));
    expect(shown()).toEqual([]);

    // Un modérateur efface toutes les réactions.
    await play(star(id), star(id));
    expect(shown()).toHaveLength(1);
    reactions.set(id, []);
    await play(['MessageReactionRemoveAll', { channel_id: source, message_id: id }]);
    expect(shown()).toEqual([]);
  });

  it('suit une modification, sans rien demander à Discord pour un message ordinaire', async () => {
    const { play, write, star, messages, shown, get } = await setup(1);
    const id = write();
    const edit = (messageId: string): [string, Record<string, unknown>] => {
      const data = { ...messages.get(messageId), content: 'Texte corrigé' };
      messages.set(messageId, data);
      return ['MessageUpdate', data];
    };
    await play(edit(write()));
    expect(get).not.toHaveBeenCalled();
    await play(star(id));
    await play(edit(id));
    expect(shown()[0]?.embeds[0]?.description).toContain('Texte corrigé');
  });

  it('retire les copies des messages supprimés, même module désactivé', async () => {
    const { guild, play, write, star, erase, messages, shown, source } = await setup(1);
    const ids = [write(), write(), write()] as const;
    for (const id of ids) await play(star(id));
    expect(shown()).toHaveLength(3);
    await setModuleEnabled(guild.id, starboardModule.name, false);
    await play(erase(ids[0]));
    expect(shown()).toHaveLength(2);
    for (const id of ids) messages.delete(id);
    await play(['MessageDeleteBulk', { channel_id: source, ids: [...ids, snowflake()] }]);
    expect(shown()).toEqual([]);
    expect(await prisma.starredMessage.count({ where: { guildId: guild.id } })).toBe(0);
  });

  it('ne republie pas une copie supprimée par l’équipe', async () => {
    const { play, write, star, copies, board, post } = await setup(1);
    const [online, offline] = [write(), write()];
    await play(star(online));
    const [copyId = ''] = copies.keys();
    copies.delete(copyId);
    await play(['MessageDelete', { id: copyId, channel_id: board }]);
    await play(star(online));
    // Supprimée pendant que le bot était arrêté : découvert à l'étoile suivante.
    await play(star(offline));
    copies.clear();
    await play(star(offline));
    await play(star(offline));
    expect(post).toHaveBeenCalledTimes(2);
    expect(copies.size).toBe(0);
  });

  it('garde la ligne si Discord ne peut pas supprimer la copie, puis réessaie', async () => {
    const { play, write, star, unstar, remove, copies } = await setup(1);
    const id = write();
    await play(star(id));
    remove.mockRejectedValueOnce(discordError(0, 500));
    await play(unstar(id));
    expect(await getStarred(id)).not.toBeNull();
    await play(star(id));
    await play(unstar(id));
    expect(copies.size).toBe(0);
  });
});

describe("tableau d'honneur : salons protégés", () => {
  const deny = (id: string, permission: bigint) => ({
    permission_overwrites: [{ id, type: OverwriteType.Role, allow: '0', deny: String(permission) }],
  });

  it('ne copie rien d’un salon privé, adulte ou du tableau lui-même', async () => {
    const { guild, play, write, star, addChannel, copies, board } = await setup(1);
    const closed = addChannel(deny(guild.id, ViewChannel));
    const adult = addChannel({ nsfw: true });
    const voice = addChannel({
      type: ChannelType.GuildVoice,
      ...deny(guild.id, PermissionFlagsBits.Connect),
    });
    for (const channelId of [closed, adult, voice, board]) await play(star(write({}, channelId)));
    expect(copies.size).toBe(0);
  });

  it('ne copie rien d’un salon privé, même si le tableau est lui aussi privé', async () => {
    const { guild, play, write, star, addChannel, copies } = await setup(1);
    const [vip, staff] = [
      addChannel(deny(guild.id, ViewChannel)),
      addChannel(deny(guild.id, ViewChannel)),
    ];
    await updateGuildConfig(guild.id, { starboardChannel: vip });
    await play(star(write({}, staff)));
    expect(copies.size).toBe(0);
  });

  it('ne recopie plus les modifications d’un salon devenu privé', async () => {
    const { guild, play, write, star, source, messages, patch } = await setup(1);
    const id = write();
    await play(star(id));
    await play([
      'ChannelUpdate',
      {
        id: source,
        name: 'salon',
        type: ChannelType.GuildText,
        position: 1,
        ...deny(guild.id, ViewChannel),
      },
    ]);
    await play(['MessageUpdate', { ...messages.get(id), content: 'Secret' }]);
    expect(patch).not.toHaveBeenCalled();
  });
});

describe('copie affichée', () => {
  const file = (data: Record<string, unknown>) => ({
    id: snowflake(),
    size: 1,
    url: `https://cdn.exemple.fr/${data.filename as string}`,
    proxy_url: '',
    content_type: 'image/png',
    ...data,
  });

  it('montre l’image, mais pas celle que son auteur a cachée', async () => {
    const { play, write, star, shown, source, guild } = await setup(1);
    const id = write({
      content: '[Discord](https://exemple.fr)',
      attachments: [
        file({ filename: 'SPOILER_fin.png' }),
        file({ filename: 'secret.png', flags: AttachmentFlags.IsSpoiler }),
        file({ filename: 'chat.png' }),
      ],
    });
    await play(star(id));
    const [copy] = shown();
    const embed = copy?.embeds[0];
    expect(copy?.content).toBe(`⭐ **1** · <#${source}>`);
    expect(embed?.image?.url).toContain('chat.png');
    expect(embed?.description).toContain('📎 SPOILER_fin.png\n📎 secret.png');
    expect(embed?.description).not.toContain('[Discord](');
    expect(embed?.description).toContain(
      `[Voir le message](https://discord.com/channels/${guild.id}/${source}/${id})`,
    );
  });

  it('tient dans les limites de Discord avec un long texte et beaucoup d’étoiles', async () => {
    const { play, write, star, shown, reactions } = await setup(1);
    const id = write({
      content: '](é'.repeat(1333),
      attachments: Array.from({ length: 10 }, () =>
        file({ filename: `${'x'.repeat(200)}.zip`, content_type: 'application/zip' }),
      ),
    });
    reactions.set(
      id,
      Array.from({ length: 99 }, () => ({ id: snowflake() })),
    );
    await play(star(id));
    expect(shown()[0]?.content).toContain('**100 et plus**');
    expect(shown()[0]?.embeds[0]?.description.length).toBeLessThanOrEqual(4096);
  });
});

describe('/starboard', () => {
  it('règle le salon et le seuil, garde le seuil absent, puis désactive', async () => {
    const { guild, board } = await setup();
    const run = async (subcommand: string, stars: number | null = null) => {
      const reply = vi.fn((_message: { content?: string }) => Promise.resolve());
      await starboard.execute({
        guild,
        guildId: guild.id,
        options: {
          getSubcommand: () => subcommand,
          getChannel: () => guild.channels.cache.get(board),
          getInteger: () => stars,
        },
        reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return JSON.stringify(reply.mock.calls[0]?.[0]);
    };
    expect(await run('settings', 5)).toContain('5 étoiles');
    expect(await run('settings')).toContain('5 étoiles');
    expect(await run('disable')).toContain('Plus aucun message');
    expect(await run('view')).toContain('/starboard settings');
    expect((await getGuildSettings(guild.id)).config).toMatchObject({
      starboardChannel: null,
      starboardMin: 5,
    });
  });
});
