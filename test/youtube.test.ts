import {
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
} from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { youtube } from '../src/modules/youtube/commands/youtube';
import { findChannel, parseFeed, readAccount, type Video } from '../src/modules/youtube/feed';
import { readTemplate, videoText } from '../src/modules/youtube/message';
import { YOUTUBE_MODULE, checkAll } from '../src/modules/youtube/publish';
import {
  MAX_FOLLOWS,
  addFollow,
  announceOnce,
  editFollow,
  getFollow,
  getFollows,
  newVideos,
  removeFollow,
} from '../src/modules/youtube/youtube.service';
import { realGuild } from './discord';
import { race, snowflake } from './helpers';

const { EmbedLinks, ManageGuild, MentionEveryone, SendMessages, ViewChannel } = PermissionFlagsBits;
const HOUR = 60 * 60_000;
const NOW = new Date('2027-01-04T17:00:00Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
const youtubeId = () => `UC${snowflake()}`.padEnd(24, 'x');

interface Entry {
  id: string;
  title?: string;
  hours?: number;
  short?: boolean;
}

/** Même forme que la réponse de YouTube. */
const xml = (title: string, entries: Entry[]) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
 <title>${title}</title>
 <link rel="alternate" href="https://www.youtube.com/channel/UCabc"/>
 <published>2007-08-23T00:34:43+00:00</published>
${entries
  .map(
    ({ id, title: text = `Vidéo ${id}`, hours = 1, short }) => ` <entry>
  <id>yt:video:${id}</id>
  <yt:videoId>${id}</yt:videoId>
  <title>${text}</title>
  <link rel="alternate" href="https://www.youtube.com/${short ? 'shorts/' : 'watch?v='}${id}"/>
  <published>${ago(hours).toISOString()}</published>
  <media:group><media:title>${text}</media:title></media:group>
 </entry>`,
  )
  .join('\n')}
</feed>`;

/** Remplace YouTube : une page par adresse, ou un code d'erreur. */
function fakeYoutube(pages: Record<string, string | number>) {
  const request = vi.fn((url: string) => {
    const page = Object.entries(pages).find(([end]) => url.endsWith(end))?.[1] ?? 404;
    return Promise.resolve(
      typeof page === 'number' ? new Response('erreur', { status: page }) : new Response(page),
    );
  });
  vi.stubGlobal('fetch', request);
  return request;
}

afterEach(() => vi.unstubAllGlobals());

const refused = (code: RESTJSONErrorCodes) =>
  new DiscordAPIError({ code, message: 'refus' }, code, 403, 'POST', '', {});

function setup() {
  const { client, guild, receive } = realGuild();
  const allow = (permissions: bigint[]) => {
    guild.roles.everyone.permissions = new PermissionsBitField(permissions).freeze();
  };
  allow([ViewChannel, SendMessages, EmbedLinks]);
  const members = guild.members as unknown as { _add(data: unknown): GuildMember };
  const addMember = (id = snowflake()) =>
    members._add({ user: { id, username: 'zoe', discriminator: '0' }, roles: [] });
  addMember(client.user?.id);
  const addChannel = (name = 'videos') => {
    const id = snowflake();
    receive('ChannelCreate', {
      ...{ id, guild_id: guild.id, name, type: ChannelType.GuildText },
      ...{ position: 1, permission_overwrites: [] },
    });
    return id;
  };
  const addRole = (mentionable: boolean) => {
    const id = snowflake();
    receive('GuildRoleCreate', {
      guild_id: guild.id,
      role: {
        id,
        name: 'Vidéos',
        permissions: '0',
        mentionable,
        position: 1,
        color: 0,
        colors: {},
      },
    });
    return id;
  };
  interface Sent {
    channelId?: string;
    content?: string;
    allowed_mentions?: unknown;
    embeds?: { title: string; description: string }[];
  }
  const sent: Sent[] = [];
  const post = vi.fn((route: string, options?: { body?: unknown }) => {
    const channelId = route.split('/')[2];
    sent.push({ channelId, ...(options?.body as Sent) });
    return Promise.resolve({
      ...{ id: snowflake(), channel_id: channelId, author: { id: client.user?.id }, content: '' },
    });
  });
  client.rest.post = post;
  let banned = '';
  client.rest.get = vi.fn((route: string) =>
    route.endsWith(`/bans/${banned}`)
      ? Promise.resolve({ user: { id: banned, username: 'zoe', discriminator: '0' } })
      : Promise.reject(refused(RESTJSONErrorCodes.UnknownBan)),
  );

  const channelId = addChannel();
  const author = addMember();
  const follow = (
    account = youtubeId(),
    data: Partial<Parameters<typeof addFollow>[0]> = {},
    videos: Video[] = [],
  ) =>
    addFollow(
      {
        ...{ guildId: guild.id, youtubeId: account, channelId, roleId: null, template: null },
        ...{ shorts: true, createdBy: author.id, ...data },
      },
      { title: 'Zogeek', videos },
    );
  const run = async (sub: string, values: Record<string, unknown> = {}) => {
    const editReply = vi.fn((_message: unknown) => Promise.resolve());
    const get = (name: string) => values[name] ?? null;
    await youtube.execute({
      ...{ guild, guildId: guild.id, member: author, user: author.user },
      options: {
        getSubcommand: () => sub,
        ...{ getString: get, getRole: get, getBoolean: get },
        getChannel: (name: string) => guild.channels.cache.get(String(values[name])) ?? null,
      },
      deferReply: () => Promise.resolve(),
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    return JSON.stringify(editReply.mock.calls[0]?.[0]);
  };
  return {
    ...{ guild, channelId, sent, post, allow, addChannel, addMember, addRole, author, follow, run },
    ban: (id: string) => {
      banned = id;
      guild.members.cache.delete(id);
    },
    check: (now = NOW) => checkAll(client as Client<true>, now),
  };
}

describe('YouTube : lecture', () => {
  it('lit les vidéos, les Shorts et les caractères spéciaux', () => {
    const feed = parseFeed(
      xml('Zoé &amp; Max', [
        { id: 'aaaaaaaaaaa', title: 'L&#39;été &amp;lt; &quot;hiver&quot; &#x1F600;' },
        { id: 'bbbbbbbbbbb', short: true },
        { id: 'pas valide !' },
      ]),
    );
    expect(feed.title).toBe('Zoé & Max');
    expect(feed.videos.map(({ title, url, short }) => [title, url, short])).toEqual([
      [`L'été &lt; "hiver" 😀`, 'https://www.youtube.com/watch?v=aaaaaaaaaaa', false],
      ['Vidéo bbbbbbbbbbb', 'https://www.youtube.com/shorts/bbbbbbbbbbb', true],
    ]);
    expect(parseFeed(xml('Vide', [])).videos).toEqual([]);
    expect(() => parseFeed('<html><title>Panne</title></html>')).toThrow();
  });

  it("n'accepte que l'adresse d'une chaîne sur youtube.com", () => {
    const id = youtubeId();
    const page = 'https://www.youtube.com/@zogeek';
    for (const text of [id, `https://www.youtube.com/channel/${id}/videos`]) {
      expect(readAccount(text)).toEqual({ youtubeId: id });
    }
    for (const text of ['@zogeek', ' m.youtube.com/@zogeek/shorts ', `${page}?si=abc`]) {
      expect(readAccount(text)).toEqual({ page });
    }
    expect(readAccount('https://youtube.com/c/Zo%C3%A9')).toEqual({
      page: 'https://www.youtube.com/c/Zo%C3%A9',
    });
    for (const text of [
      ...['zogeek', '@', '', 'https://youtu.be/aaaaaaaaaaa', 'https://localhost/@zogeek'],
      ...['https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://youtube.com.pirate.fr/@zogeek'],
      ...['https://youtube.com@127.0.0.1/@zogeek', 'file:///@zogeek'],
    ]) {
      expect(() => readAccount(text), text).toThrow(UserError);
    }
  });

  it('trouve une chaîne par sa page, et explique un échec', async () => {
    const id = youtubeId();
    fakeYoutube({
      '/@zogeek': `<link rel="canonical" href="https://www.youtube.com/channel/${id}">`,
      [`channel_id=${id}`]: xml('Zogeek', [{ id: 'aaaaaaaaaaa' }]),
      '/@panne': 500,
      '/@bizarre': '<html></html>',
    });
    expect(await findChannel('@zogeek')).toMatchObject({ youtubeId: id, title: 'Zogeek' });
    await expect(findChannel('@inconnue')).rejects.toThrow('ne trouve pas cette chaîne');
    await expect(findChannel('@panne')).rejects.toThrow('ne me répond pas');
    await expect(findChannel('@bizarre')).rejects.toThrow('ne me répond pas');
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    await expect(findChannel('@zogeek')).rejects.toThrow(UserError);
  });
});

describe('YouTube : message', () => {
  const video = { title: '**Top** [ici](https://x.fr)', url: 'https://youtu.be/a' };

  it('remplace les variables sans laisser le titre changer la mise en forme', () => {
    const text = videoText(null, 'Zo_geek_', video);
    expect(text).toContain('Zo\\_geek\\_');
    expect(text).not.toContain('](');
    expect(text.endsWith('\nhttps://youtu.be/a')).toBe(true);
    expect(videoText('{lien} : {titre}', 'Z', { ...video, title: '{lien}' })).toBe(
      'https://youtu.be/a : {lien}',
    );
  });

  it('refuse un texte qui dépasserait la limite avec un long titre', () => {
    expect(readTemplate(' Nouveau : {titre} ')).toBe('Nouveau : {titre}');
    expect(() => readTemplate('{titre}'.repeat(30))).toThrow('trop long');
  });
});

describe('YouTube : accès simultanés', () => {
  const add = (guildId: string, account: string) =>
    addFollow(
      {
        ...{ guildId, youtubeId: account, channelId: snowflake(), roleId: null, template: null },
        ...{ shorts: true, createdBy: snowflake() },
      },
      { title: 'Zogeek', videos: [] },
    );

  it("ne suit une chaîne qu'une fois, et respecte la limite", async () => {
    const [guildId, account] = [snowflake(), youtubeId()];
    expect(await race(5, () => add(guildId, account))).toBe(1);
    expect(await race(MAX_FOLLOWS + 3, () => add(guildId, youtubeId()))).toBe(MAX_FOLLOWS - 1);
    expect(await getFollows(guildId)).toHaveLength(MAX_FOLLOWS);
  });

  it("n'annonce une vidéo qu'une fois", async () => {
    const row = await add(snowflake(), youtubeId());
    const send = vi.fn(() => Promise.resolve());
    const results = await Promise.all(
      Array.from({ length: 6 }, () => announceOnce(row, 'aaaaaaaaaaa', send)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(send).toHaveBeenCalledOnce();
  });

  it('garde toutes les vidéos vues, même annoncées en même temps', async () => {
    const row = await add(snowflake(), youtubeId());
    const ids = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd'];
    await Promise.all(ids.map((id) => announceOnce(row, id, () => Promise.resolve())));
    expect((await getFollow(row.guildId, row.id)).seen.sort()).toEqual(ids);
  });

  it("n'annonce rien pour une chaîne retirée ou déplacée entre-temps", async () => {
    const row = await add(snowflake(), youtubeId());
    const send = vi.fn(() => Promise.resolve());
    await editFollow(row.guildId, row.id, { channelId: snowflake(), createdBy: 'x' });
    expect(await announceOnce(row, 'aaaaaaaaaaa', send)).toBe(false);
    expect(await race(4, () => removeFollow(row.guildId, row.id))).toBe(1);
    expect(await announceOnce(row, 'aaaaaaaaaaa', send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('ne touche pas à la chaîne suivie par un autre serveur', async () => {
    const row = await add(snowflake(), youtubeId());
    const other = snowflake();
    await expect(editFollow(other, row.id, { createdBy: 'x' })).rejects.toThrow(UserError);
    await expect(removeFollow(other, row.id)).rejects.toThrow(UserError);
    expect(await getFollow(row.guildId, row.id)).toEqual(row);
  });
});

describe('YouTube : annonces', () => {
  it('annonce les nouvelles vidéos, de la plus ancienne à la plus récente', async () => {
    const server = setup();
    const account = youtubeId();
    const old = parseFeed(xml('Zogeek', [{ id: 'dejaenligne' }])).videos;
    const row = await server.follow(account, {}, old);
    const videos = [
      { id: 'recente0000', hours: 1 },
      { id: 'dejaenligne', hours: 2 },
      { id: 'ancienne000', hours: 3 },
      { id: 'reapparue00', hours: 30 },
    ];
    fakeYoutube({ [account]: xml('Nouveau nom', videos) });
    await server.check();
    await server.check();
    expect(server.sent.map(({ content }) => content?.split('=')[1])).toEqual([
      'ancienne000',
      'recente0000',
    ]);
    expect(server.sent[0]).toMatchObject({
      channelId: server.channelId,
      allowed_mentions: { parse: [] },
    });
    expect(await getFollow(row.guildId, row.id)).toMatchObject({
      title: 'Nouveau nom',
      checkedAt: NOW,
    });
  });

  it('étale une longue série, et laisse les Shorts de côté si demandé', async () => {
    const server = setup();
    const account = youtubeId();
    await server.follow(account, { shorts: false });
    fakeYoutube({
      [account]: xml('Z', [
        ...[1, 2, 3, 4].map((hours) => ({ id: `video-0000${hours}`, hours })),
        { id: 'short-00001', short: true },
      ]),
    });
    await server.check();
    expect(server.sent).toHaveLength(3);
    await server.check();
    await server.check();
    expect(server.sent).toHaveLength(4);
    expect(server.sent.some(({ content }) => content?.includes('short'))).toBe(false);
  });

  it('ne notifie que le rôle choisi, même si le titre en cite un autre', async () => {
    const server = setup();
    const roleId = server.addRole(true);
    const account = youtubeId();
    await server.follow(account, { roleId });
    fakeYoutube({ [account]: xml('Z', [{ id: 'aaaaaaaaaaa', title: '@everyone' }]) });
    await server.check();
    expect(server.sent[0]).toMatchObject({ allowed_mentions: { roles: [roleId] } });
    expect(server.sent[0]?.content?.startsWith(`<@&${roleId}>\n`)).toBe(true);
  });

  it('lit une seule fois une chaîne suivie par deux serveurs, sans mélanger leurs pannes', async () => {
    const [first, second] = [setup(), setup()];
    const account = youtubeId();
    await first.follow(account);
    await second.follow(account);
    const request = fakeYoutube({ [account]: xml('Z', [{ id: 'aaaaaaaaaaa' }]) });
    first.post.mockRejectedValueOnce(new Error('panne'));
    const guilds = new Map([first.guild, second.guild].map((guild) => [guild.id, guild]));
    const client = { guilds: { cache: guilds } } as unknown as Client<true>;
    await checkAll(client, NOW);
    expect(request).toHaveBeenCalledOnce();
    expect([first.sent.length, second.sent.length]).toEqual([0, 1]);
    // Rien n'a été noté comme annoncé : le passage suivant recommence.
    await checkAll(client, NOW);
    expect([first.sent.length, second.sent.length]).toEqual([1, 1]);
  });

  it('dit une fois ce qui bloque, puis reprend', async () => {
    const server = setup();
    const journal = server.addChannel('journal');
    await updateGuildConfig(server.guild.id, { logsChannel: journal });
    const account = youtubeId();
    await server.follow(account);
    fakeYoutube({ [account]: xml('Z', [{ id: 'aaaaaaaaaaa' }]) });
    server.post.mockRejectedValueOnce(refused(RESTJSONErrorCodes.MissingPermissions));
    await server.check();
    expect(server.sent.map(({ embeds }) => embeds?.[0]?.title)).toEqual([
      '⚠️ Vidéo YouTube non annoncée',
    ]);
    server.post.mockRejectedValueOnce(refused(RESTJSONErrorCodes.MissingPermissions));
    await server.check();
    expect(server.sent).toHaveLength(1);
    await server.check();
    expect(server.sent[1]).toMatchObject({ channelId: server.channelId });
  });

  it("s'arrête si le membre qui l'a réglée est banni, jusqu'à une nouvelle modification", async () => {
    const server = setup();
    const banned = server.addMember();
    const account = youtubeId();
    const row = await server.follow(account, { createdBy: banned.id });
    fakeYoutube({ [account]: xml('Z', [{ id: 'aaaaaaaaaaa' }]) });
    server.ban(banned.id);
    await server.check();
    expect(server.sent).toEqual([]);
    await editFollow(server.guild.id, row.id, { createdBy: server.author.id });
    await server.check();
    expect(server.sent).toHaveLength(1);
  });

  it('ne fait rien pendant une panne de Discord ou si le module est désactivé', async () => {
    const server = setup();
    const account = youtubeId();
    await server.follow(account);
    const request = fakeYoutube({ [account]: xml('Z', [{ id: 'aaaaaaaaaaa' }]) });
    server.guild.available = false;
    await server.check();
    server.guild.available = true;
    await setModuleEnabled(server.guild.id, YOUTUBE_MODULE, false);
    request.mockClear();
    await server.check();
    expect(request).not.toHaveBeenCalled();
    expect(server.sent).toEqual([]);
    await setModuleEnabled(server.guild.id, YOUTUBE_MODULE, true);
    await server.check();
    expect(server.sent).toHaveLength(1);
  });

  it("ne signale une chaîne illisible qu'après 24 h et plusieurs échecs", async () => {
    const server = setup();
    await updateGuildConfig(server.guild.id, { logsChannel: server.addChannel('journal') });
    const account = youtubeId();
    const row = await server.follow(account);
    await prisma.youtubeFollow.update({ where: { id: row.id }, data: { checkedAt: ago(1) } });
    fakeYoutube({ [account]: 404 });
    for (let pass = 0; pass < 4; pass++) await server.check();
    expect(server.sent).toEqual([]);
    const later = new Date(NOW.getTime() + 24 * HOUR);
    await server.check(later);
    await server.check(later);
    expect(server.sent.map(({ embeds }) => embeds?.[0]?.title)).toEqual([
      '⚠️ Chaîne YouTube illisible',
    ]);
  });

  it('juge la nouveauté sur les vidéos vues et sur leur date', () => {
    const { videos } = parseFeed(
      xml('Z', [
        { id: 'limite00000', hours: 24 },
        { id: 'tropvieille', hours: 24.1 },
      ]),
    );
    expect(newVideos({ seen: [], shorts: true }, videos, NOW).map(({ id }) => id)).toEqual([
      'limite00000',
    ]);
    expect(newVideos({ seen: ['limite00000'], shorts: true }, videos, NOW)).toEqual([]);
  });
});

describe('/youtube', () => {
  it('ajoute, modifie, affiche et retire une chaîne', async () => {
    const server = setup();
    const { channelId, run, guild } = server;
    const roleId = server.addRole(true);
    const role = guild.roles.cache.get(roleId);
    const account = youtubeId();
    fakeYoutube({ [account]: xml('Zogeek', [{ id: 'aaaaaaaaaaa', hours: 0 }]) });
    expect(await run('list')).toContain('Aucune chaîne suivie');

    const added = await run('add', { account, channel: channelId, role, message: '{titre} {x}' });
    expect(added).toContain('Les prochaines vidéos de **Zogeek**');
    expect(added).toContain('variable inconnue');
    expect(added).toContain('Aperçu');
    const [row] = await getFollows(guild.id);
    expect(row).toMatchObject({ roleId, template: '{titre} {x}', seen: ['aaaaaaaaaaa'] });
    await expect(run('add', { account, channel: channelId })).rejects.toThrow('déjà annoncée');

    const target = { account: row?.id };
    await expect(run('edit', target)).rejects.toThrow('Il manque ce que tu veux changer');
    await expect(run('edit', { ...target, role, silent: true })).rejects.toThrow('pas les deux');
    // Ce qui n'est pas donné ne change pas.
    expect(await run('edit', { ...target, shorts: false })).toContain('Sans les Shorts');
    expect((await getFollows(guild.id))[0]).toMatchObject({ roleId, template: '{titre} {x}' });
    await run('edit', { ...target, silent: true });
    expect((await getFollows(guild.id))[0]).toMatchObject({ roleId: null, shorts: false });

    expect(await run('remove', target)).toContain('ne seront plus annoncées');
    expect(await getFollows(guild.id)).toEqual([]);
  });

  it('ne donne pas plus de droits que le membre en a', async () => {
    const server = setup();
    const role = server.guild.roles.cache.get(server.addRole(false));
    const request = fakeYoutube({});
    const values = { account: youtubeId(), channel: server.channelId };
    server.allow([ViewChannel, SendMessages, EmbedLinks, ManageGuild]);
    await expect(server.run('add', { ...values, role })).rejects.toThrow('pour notifier ce rôle');
    server.allow([ViewChannel, MentionEveryone, ManageGuild]);
    await expect(server.run('add', values)).rejects.toThrow('Tu ne peux pas écrire');
    server.allow([ViewChannel, SendMessages, ManageGuild]);
    await expect(server.run('add', values)).rejects.toThrow('Intégrer des liens');
    expect(request).not.toHaveBeenCalled();
  });

  it('reste dans la limite de Discord avec la liste la plus longue', async () => {
    const server = setup();
    for (let index = 0; index < MAX_FOLLOWS; index++) {
      const row = await server.follow(youtubeId(), { roleId: snowflake(), shorts: false });
      await prisma.youtubeFollow.update({
        where: { id: row.id },
        data: { title: '_'.repeat(100), checkedAt: ago(48) },
      });
    }
    server.allow([]);
    const { embeds } = JSON.parse(await server.run('list')) as {
      embeds: { description: string }[];
    };
    expect(embeds[0]?.description.length).toBeLessThanOrEqual(4096);
  });

  it('distingue deux chaînes du même nom dans la liste proposée', async () => {
    const server = setup();
    await server.follow();
    await server.follow();
    const respond = vi.fn((_choices: { name: string }[]) => Promise.resolve());
    await youtube.autocomplete?.({
      ...{ guild: server.guild, guildId: server.guild.id, respond },
      options: { getFocused: () => 'zogeek' },
    } as unknown as AutocompleteInteraction<'cached'>);
    const names = respond.mock.calls[0]?.[0].map(({ name }) => name) ?? [];
    expect(new Set(names).size).toBe(2);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(100);
  });
});
