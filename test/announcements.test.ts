import {
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type ModalSubmitInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { parseCustomId } from '../src/core/custom-id';
import { setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { Registry } from '../src/core/registry';
import { Scheduler } from '../src/core/scheduler';
import { prisma } from '../src/database/client';
import type { AnnouncementRepeat } from '../src/generated/prisma/client';
import { sendProblem } from '../src/lib/channels';
import { announcementsModule } from '../src/modules/announcements';
import {
  MAX_ANNOUNCEMENTS,
  createAnnouncement,
  deleteAnnouncement,
  reschedule,
  updateContent,
} from '../src/modules/announcements/announcement.service';
import { announce } from '../src/modules/announcements/commands/announce';
import { publish, publishTask } from '../src/modules/announcements/publish';
import { firstRun, nextRun, readDate, readTime } from '../src/modules/announcements/schedule';
import { realGuild } from './discord';
import { race, snowflake } from './helpers';

const { ViewChannel, SendMessages, ManageGuild, MentionEveryone } = PermissionFlagsBits;
const MINUTE = 60_000;
const at = (text: string) => new Date(text);
/** Lundi 4 janvier 2027, 18 h à Paris. */
const MONDAY = at('2027-01-04T17:00:00Z');
const BEFORE = at('2027-01-01T00:00:00Z');
const after = (date: Date, ms: number) => new Date(date.getTime() + ms);

const find = (id: string) => prisma.announcement.findUnique({ where: { id } });
const task = (id: string) =>
  prisma.scheduledTask.findUnique({ where: { type_key: { type: publishTask.type, key: id } } });

/** Serveur avec un salon où le bot peut écrire. `sent` : messages reçus par Discord. */
function setup() {
  const { client, guild, receive } = realGuild();
  const everyone = [ViewChannel, SendMessages];
  guild.roles.everyone.permissions = new PermissionsBitField(everyone).freeze();
  const members = guild.members as unknown as { _add(data: unknown): GuildMember };
  const addMember = (id = snowflake()) =>
    members._add({ user: { id, username: 'zoe', discriminator: '0' }, roles: [] });
  addMember(client.user?.id);

  const addChannel = () => {
    const id = snowflake();
    receive('ChannelCreate', {
      ...{ id, guild_id: guild.id, name: 'annonces', type: ChannelType.GuildText },
      ...{ position: 1, permission_overwrites: [] },
    });
    return id;
  };
  const addRole = (permissions: bigint, mentionable = false) => {
    const id = snowflake();
    receive('GuildRoleCreate', {
      guild_id: guild.id,
      role: {
        ...{ id, name: 'rôle', permissions: String(permissions), mentionable },
        ...{ position: 1, color: 0, colors: {} },
      },
    });
    return id;
  };
  const sent: { channelId?: string; content: string; allowed_mentions: unknown }[] = [];
  const post = vi.fn(async (route: string, options?: { body?: unknown }) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    const channelId = route.split('/')[2];
    sent.push({ channelId, ...(options?.body as { content: string; allowed_mentions: unknown }) });
    return { id: snowflake(), channel_id: channelId, author: { id: client.user?.id }, content: '' };
  });
  client.rest.post = post;
  client.rest.get = vi.fn(() =>
    Promise.reject(
      new DiscordAPIError(
        { code: RESTJSONErrorCodes.UnknownChannel, message: 'Unknown Channel' },
        ...([RESTJSONErrorCodes.UnknownChannel, 404, 'GET', '', {}] as const),
      ),
    ),
  );
  /** Ce que Discord répond quand le bot cherche un bannissement. */
  const ban = (userId: string, error?: Error) => {
    const get = client.rest.get.bind(client.rest);
    client.rest.get = vi.fn((route: `/${string}`) =>
      !route.endsWith(`/bans/${userId}`)
        ? get(route)
        : error
          ? Promise.reject(error)
          : Promise.resolve({ user: { id: userId, username: 'zoe', discriminator: '0' } }),
    );
  };
  const channelId = addChannel();
  const create = (
    repeat: AnnouncementRepeat = 'ONCE',
    {
      runAt = MONDAY,
      roleId = null as string | null,
      content = 'Live ce soir !',
      createdBy = snowflake(),
    } = {},
  ) =>
    createAnnouncement(
      { guildId: guild.id, channelId, roleId, content, repeat, createdBy },
      runAt,
      BEFORE,
    );
  const run = (id: string, now: Date) => publish(client as Client<true>, id, now);
  return {
    client,
    guild,
    receive,
    addMember,
    addChannel,
    addRole,
    ban,
    sent,
    post,
    channelId,
    create,
    run,
  };
}

describe('dates des annonces', () => {
  it('lit les heures et les dates écrites à la française', () => {
    expect(['18:30', '18h30', '18 h 30', '18h', '18', '0:05'].map(readTime)).toEqual([
      1110, 1110, 1110, 1080, 1080, 5,
    ]);
    for (const text of ['24h', '18:60', '18:3', 'midi', '']) expect(() => readTime(text)).toThrow();
    expect(readDate('25/12')).toEqual({ day: 25, month: 12, year: undefined });
    expect(readDate('1-2-2027')).toEqual({ day: 1, month: 2, year: 2027 });
    expect(readDate('29/02').day).toBe(29);
    for (const text of ['31/04', '29/02/2027', '0/1', '12/25', '25/12/27'])
      expect(() => readDate(text)).toThrow('existe pas');
  });

  it('choisit le premier jour possible, à l’heure de Paris', () => {
    const now = at('2026-12-31T17:30:00Z'); // 18 h 30 à Paris
    const first = (time: string, date?: string) =>
      firstRun(readTime(time), date ? readDate(date) : null, now).toISOString();
    expect(first('19h')).toBe('2026-12-31T18:00:00.000Z');
    expect(first('18h')).toBe('2027-01-01T17:00:00.000Z');
    // Sans année : celle d'après si la date est passée. En juillet, Paris a 2 h d'avance.
    expect(first('18h', '14/07')).toBe('2027-07-14T16:00:00.000Z');
    expect(() => first('18h', '30/12/2026')).toThrow('déjà passée');
    expect(() => first('18h', '14/07/2028')).toThrow('trop loin');
    expect(() => first('18h', '29/02')).toThrow('trop loin');
  });

  it('garde l’heure de Paris quand l’heure change, même pour une heure sautée', () => {
    const daily = (minute: number, from: string) =>
      nextRun(at(from), { repeat: 'DAILY', minute, day: 1 }, at(from))?.toISOString();
    expect(daily(1080, '2027-03-27T17:00:00Z')).toBe('2027-03-28T16:00:00.000Z');
    expect(daily(1080, '2027-10-30T16:00:00Z')).toBe('2027-10-31T17:00:00.000Z');
    // 2 h 30 n'existe pas le 28 mars : 3 h 30 ce jour-là, puis de nouveau 2 h 30.
    expect(daily(150, '2027-03-27T01:30:00Z')).toBe('2027-03-28T01:30:00.000Z');
    expect(daily(150, '2027-03-28T01:30:00Z')).toBe('2027-03-29T00:30:00.000Z');
  });

  it('garde le jour du mois et le rythme', () => {
    const months = { repeat: 'MONTHLY', minute: 1080, day: 31 } as const;
    const february = nextRun(at('2027-01-31T17:00:00Z'), months, at('2027-01-31T17:00:00Z'));
    expect(february?.toISOString()).toBe('2027-02-28T17:00:00.000Z');
    const march = nextRun(february ?? MONDAY, months, february ?? MONDAY);
    expect(march?.toISOString()).toBe('2027-03-31T16:00:00.000Z');
    // Bot arrêté 20 jours : toujours un lundi sur deux.
    const pair = { repeat: 'BIWEEKLY', minute: 1080, day: 4 } as const;
    const next = nextRun(MONDAY, pair, at('2027-01-24T00:00:00Z'));
    expect(next?.toISOString()).toBe('2027-02-01T17:00:00.000Z');
    expect(nextRun(MONDAY, { ...pair, repeat: 'ONCE' }, MONDAY)).toBeNull();
  });
});

describe('annonces : accès simultanés', () => {
  it('ne dépasse pas la limite', async () => {
    const { guild, create } = setup();
    for (let i = 0; i < MAX_ANNOUNCEMENTS - 2; i++) await create();
    expect(await race(6, () => create())).toBe(2);
    expect(await prisma.announcement.count({ where: { guildId: guild.id } })).toBe(
      MAX_ANNOUNCEMENTS,
    );
  });

  it('ne publie qu’une fois si la tâche est jouée plusieurs fois', async () => {
    const { create, run, sent } = setup();
    const [once, weekly] = [await create(), await create('WEEKLY')];
    await Promise.all([once, weekly, once, weekly, once].map(({ id }) => run(id, MONDAY)));
    expect(sent).toHaveLength(2);
    expect(await find(once.id)).toBeNull();
    expect((await find(weekly.id))?.nextRunAt).toEqual(at('2027-01-11T17:00:00Z'));
  });

  it('ne garde qu’une modification faite à partir du même texte', async () => {
    const { guild, create } = setup();
    const { id, version } = await create();
    expect(
      await race(5, () => updateContent(guild.id, id, version, snowflake(), snowflake())),
    ).toBe(1);
  });

  it('ne laisse pas de tâche pour une annonce supprimée pendant un changement de date', async () => {
    const { guild, create } = setup();
    for (let i = 0; i < 5; i++) {
      const { id } = await create('DAILY');
      await Promise.allSettled([
        reschedule(guild.id, id, { minute: 600 }, BEFORE),
        deleteAnnouncement(guild.id, id),
      ]);
      expect([await find(id), await task(id)]).toEqual([null, null]);
    }
  });

  it('ne republie pas une annonce supprimée ou déplacée pendant sa publication', async () => {
    const { guild, create, run, sent } = setup();
    const { id } = await create('WEEKLY');
    await Promise.all([run(id, MONDAY), deleteAnnouncement(guild.id, id)]);
    expect([await find(id), await task(id)]).toEqual([null, null]);
    expect(sent.length).toBeLessThanOrEqual(1);

    const moved = await create('WEEKLY');
    await reschedule(guild.id, moved.id, { date: readDate('10/01/2027') }, BEFORE);
    const before = sent.length;
    await run(moved.id, MONDAY);
    expect(sent).toHaveLength(before);
  });
});

describe('publication des annonces', () => {
  it('passe par le planificateur, puis prévoit la suivante', async () => {
    const { client, create, sent, channelId } = setup();
    const { id } = await create('DAILY');
    const past = after(new Date(), -MINUTE);
    await prisma.announcement.update({ where: { id }, data: { nextRunAt: past } });
    await prisma.scheduledTask.updateMany({ where: { key: id }, data: { runAt: past } });
    const tasks = new Map([[publishTask.type, publishTask]]);
    await new Scheduler(client as Client<true>, tasks, []).runDueTasks();

    expect(sent).toMatchObject([{ channelId, content: 'Live ce soir !' }]);
    const row = await find(id);
    expect(row?.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    // La tâche suivante n'est pas effacée avec celle qui vient de finir.
    expect((await task(id))?.runAt).toEqual(row?.nextRunAt);
  });

  it('ne notifie que le rôle choisi', async () => {
    const { guild, addRole, create, run, sent } = setup();
    const role = addRole(0n);
    const content = '@everyone regardez';
    for (const roleId of [null, role, guild.id, snowflake()]) {
      await run((await create('ONCE', { roleId, content })).id, MONDAY);
    }
    expect(sent.map((message) => [message.content, message.allowed_mentions])).toEqual([
      [content, { parse: [] }],
      [`<@&${role}>\n${content}`, { roles: [role] }],
      [`@everyone\n${content}`, { parse: ['everyone'] }],
      // Rôle supprimé depuis.
      [content, { parse: [] }],
    ]);
  });

  it('réessaie après une panne, sans rien perdre', async () => {
    const { guild, create, run, sent, post } = setup();
    const { id } = await create('WEEKLY');
    post.mockRejectedValueOnce(new Error('Discord en panne'));
    await expect(run(id, MONDAY)).rejects.toThrow('en panne');
    guild.available = false;
    await expect(run(id, after(MONDAY, MINUTE))).rejects.toThrow('indisponible');
    guild.available = true;
    expect((await find(id))?.nextRunAt).toEqual(MONDAY);
    await run(id, after(MONDAY, 5 * MINUTE));
    expect(sent).toHaveLength(1);
    expect(await find(id)).toMatchObject({
      nextRunAt: at('2027-01-11T17:00:00Z'),
      problem: null,
    });
  });

  it('ne publie pas avec plus d’une heure de retard, même pendant une panne', async () => {
    const { guild, create, run, sent } = setup();
    const [once, weekly] = [await create(), await create('WEEKLY')];
    guild.available = false;
    const late = after(MONDAY, 61 * MINUTE);
    await run(once.id, late);
    await run(weekly.id, late);
    expect(sent).toHaveLength(0);
    // Le texte d'une annonce unique n'est pas perdu : elle attend une nouvelle date.
    expect(await find(once.id)).toMatchObject({ nextRunAt: null, content: 'Live ce soir !' });
    expect((await find(weekly.id))?.nextRunAt).toEqual(at('2027-01-11T17:00:00Z'));

    const again = await reschedule(guild.id, once.id, { minute: 600 }, late);
    expect(again).toMatchObject({ nextRunAt: at('2027-01-05T09:00:00Z'), problem: null });
    expect((await task(once.id))?.runAt).toEqual(again.nextRunAt);
  });

  it('signale au journal un salon fermé ou supprimé, sans recopier le texte', async () => {
    const { guild, receive, addChannel, channelId, create, run, sent } = setup();
    const journal = addChannel();
    await updateGuildConfig(guild.id, { logsChannel: journal });
    const { id } = await create('WEEKLY');
    const channel = { id: channelId, guild_id: guild.id, type: ChannelType.GuildText };
    const closed = [{ id: guild.id, type: 0, allow: '0', deny: String(SendMessages) }];
    receive('ChannelUpdate', { ...channel, permission_overwrites: closed });
    await run(id, MONDAY);
    expect((await find(id))?.problem).toContain('Envoyer des messages');

    receive('ChannelDelete', channel);
    await run(id, at('2027-01-11T17:00:00Z'));
    expect((await find(id))?.problem).toContain("n'existe plus");
    expect(sent.map((message) => message.channelId)).toEqual([journal, journal]);
    expect(JSON.stringify(sent)).not.toContain('Live ce soir');
  });

  it('arrête les annonces d’un membre banni, jusqu’à ce que l’équipe les reprenne', async () => {
    const { guild, addChannel, ban, create, run, sent } = setup();
    const journal = addChannel();
    await updateGuildConfig(guild.id, { logsChannel: journal });
    const [createdBy, admin] = [snowflake(), snowflake()];
    const { id } = await create('DAILY', { createdBy, roleId: guild.id });
    ban(createdBy);
    await run(id, MONDAY);
    expect(sent.map((message) => message.channelId)).toEqual([journal]);
    expect(JSON.stringify(sent)).toContain('/announce schedule');
    expect(await find(id)).toMatchObject({
      nextRunAt: null,
      problem: expect.stringContaining('banni') as string,
    });

    const change = { minute: 1080, changedBy: admin };
    const { nextRunAt } = await reschedule(guild.id, id, change, MONDAY);
    await run(id, nextRunAt ?? MONDAY);
    expect(sent.at(-1)?.content).toContain('Live ce soir !');
  });

  it('arrête aussi une annonce dont un membre banni a changé le texte', async () => {
    const { guild, ban, create, run, sent } = setup();
    const editor = snowflake();
    const { id, version } = await create('WEEKLY');
    await updateContent(guild.id, id, version, 'Piège', editor);
    ban(editor);
    await run(id, MONDAY);
    expect(sent).toHaveLength(0);
    expect((await find(id))?.nextRunAt).toBeNull();
  });

  it('publie si l’auteur est seulement parti, ou si le bot ne peut pas lire les bannissements', async () => {
    const { ban, create, run, sent } = setup();
    const refusal = (code: RESTJSONErrorCodes, status: number) =>
      new DiscordAPIError({ code, message: 'Refus' }, code, status, 'GET', '', {});
    for (const error of [
      refusal(RESTJSONErrorCodes.UnknownBan, 404),
      refusal(RESTJSONErrorCodes.MissingPermissions, 403),
    ]) {
      const createdBy = snowflake();
      ban(createdBy, error);
      await run((await create('ONCE', { createdBy })).id, MONDAY);
    }
    expect(sent).toHaveLength(2);

    // Panne : ne rien décider, le planificateur réessaiera.
    const createdBy = snowflake();
    ban(createdBy, refusal(0, 503));
    const { id } = await create('ONCE', { createdBy });
    await expect(run(id, MONDAY)).rejects.toThrow('Refus');
    expect((await find(id))?.nextRunAt).toEqual(MONDAY);
  });

  it('ne publie rien quand le module est désactivé', async () => {
    const { guild, create, run, sent } = setup();
    const { id } = await create('DAILY');
    await setModuleEnabled(guild.id, announcementsModule.name, false);
    await run(id, MONDAY);
    expect(sent).toHaveLength(0);
    expect((await find(id))?.nextRunAt).toEqual(at('2027-01-05T17:00:00Z'));
  });
});

describe('changement de date', () => {
  it('garde ce qui n’est pas donné', async () => {
    const { guild, create } = setup();
    const { id } = await create('MONTHLY', { runAt: at('2027-01-31T17:00:00Z') });
    const change = (data: Parameters<typeof reschedule>[2], now = BEFORE) =>
      reschedule(guild.id, id, data, now);
    expect(await change({ minute: 600 })).toMatchObject({
      ...{ nextRunAt: at('2027-01-31T09:00:00Z'), repeat: 'MONTHLY', day: 31 },
    });
    // L'heure est passée aujourd'hui : le mois suivant.
    expect((await change({ minute: 540 }, at('2027-01-31T08:30:00Z'))).nextRunAt).toEqual(
      at('2027-02-28T08:00:00Z'),
    );
    expect(await change({ date: readDate('15/02'), repeat: 'WEEKLY' })).toMatchObject({
      ...{ nextRunAt: at('2027-02-15T08:00:00Z'), repeat: 'WEEKLY', day: 15 },
    });
  });

  it('ne touche pas aux annonces d’un autre serveur', async () => {
    const { create } = setup();
    const { id } = await create();
    const other = snowflake();
    await expect(reschedule(other, id, { minute: 1 })).rejects.toThrow("n'existe plus");
    await expect(updateContent(other, id, 1, 'X', other)).rejects.toThrow("n'existe plus");
    await expect(deleteAnnouncement(other, id)).rejects.toThrow("n'existe plus");
    expect(await find(id)).toMatchObject({ content: 'Live ce soir !', version: 1 });
  });
});

describe('/announce', () => {
  interface Reply {
    content?: string;
    embeds?: { data: { description?: string; footer?: { text: string }; fields?: unknown } }[];
    components?: { toJSON(): { components: { custom_id: string }[] } }[];
  }
  const registry = new Registry([announcementsModule]);

  function commands(permissions: bigint = ManageGuild) {
    const server = setup();
    const { guild, addMember, addRole, channelId } = server;
    const member = addMember();
    const roleId = addRole(permissions);
    server.receive('GuildMemberUpdate', {
      ...{ guild_id: guild.id, user: { id: member.id }, roles: [roleId] },
    });
    const base = { guild, guildId: guild.id, member, user: member.user };
    const run = async (subcommand: string, values: Record<string, string> = {}) => {
      const showModal = vi.fn((_modal: { toJSON(): { custom_id: string } }) => Promise.resolve());
      const reply = vi.fn((_message: Reply) => Promise.resolve());
      const channel = guild.channels.cache.get(
        values.channel ?? (subcommand === 'create' ? channelId : ''),
      );
      await announce.execute({
        ...base,
        options: {
          getSubcommand: () => subcommand,
          getString: (name: string) => values[name] ?? null,
          getChannel: () => channel ?? null,
          getRole: () => guild.roles.cache.get(values.role ?? '') ?? null,
        },
        ...{ showModal, reply },
      } as unknown as ChatInputCommandInteraction<'cached'>);
      const modal = showModal.mock.calls[0]?.[0].toJSON().custom_id ?? '';
      return { modal, reply: reply.mock.calls[0]?.[0] };
    };
    const submit = async (id: string, content: string) => {
      const editReply = vi.fn((_message: Reply) => Promise.resolve());
      const { module, id: component, args } = parseCustomId(id);
      await registry.getComponent(module, 'modal', component)?.item.execute(
        {
          ...base,
          fields: { getTextInputValue: () => content },
          deferReply: () => Promise.resolve(),
          editReply,
        } as unknown as ModalSubmitInteraction<'cached'>,
        args,
      );
      return editReply.mock.calls[0]?.[0];
    };
    const rows = () => prisma.announcement.findMany({ where: { guildId: guild.id } });
    return { ...server, base, member, roleId, run, submit, rows };
  }

  it('va de la création à la suppression', async () => {
    const { run, submit, rows, base, channelId, addChannel } = commands();
    const { modal } = await run('create', { time: '18h30', repeat: 'WEEKLY' });
    expect((await submit(modal, 'Live !\nVenez.'))?.content).toContain('toutes les semaines');
    const [row] = await rows();
    const announcement = row?.id ?? '';
    expect(row).toMatchObject({ channelId, repeat: 'WEEKLY', minute: 1110, roleId: null });
    expect((await task(announcement))?.runAt).toEqual(row?.nextRunAt);

    const respond = vi.fn((_choices: { name: string; value: string }[]) => Promise.resolve());
    await announce.autocomplete?.({
      ...{ ...base, options: { getFocused: () => 'live' }, respond },
    } as unknown as AutocompleteInteraction<'cached'>);
    expect(respond.mock.calls[0]?.[0]).toMatchObject([{ value: announcement }]);

    await submit((await run('edit', { announcement })).modal, 'Live annulé');
    await expect(run('schedule', { announcement })).rejects.toThrow('Il manque');
    const channel = addChannel();
    await run('schedule', { announcement, time: '20h', channel });
    expect(await rows()).toMatchObject([
      { content: 'Live annulé', minute: 1200, channelId: channel, createdBy: base.user.id },
    ]);
    const list = (await run('list')).reply?.embeds?.[0]?.data;
    expect(list?.description).toContain('> Live annulé');

    await run('delete', { announcement });
    expect(await rows()).toEqual([]);
    expect((await run('list')).reply?.embeds?.[0]?.data.description).toContain('/announce create');
  });

  it('retient l’heure choisie, même si elle est sautée le premier jour', async () => {
    const { run, submit, rows } = commands();
    // Prochain passage à l'heure d'été : dernier dimanche de mars, 2 h 30 n'existe pas.
    const change = [0, 1]
      .map((years) => new Date(Date.UTC(new Date().getUTCFullYear() + years, 2, 31, 1)))
      .map((date) => after(date, -date.getUTCDay() * 24 * 60 * MINUTE))
      .find((date) => date > new Date());
    const date = `${change?.getUTCDate()}/03/${change?.getUTCFullYear()}`;
    const { modal } = await run('create', { time: '2h30', date, repeat: 'DAILY' });
    await submit(modal, 'Coucou');
    // Publiée à 3 h 30 ce jour-là, puis de nouveau à 2 h 30.
    expect(await rows()).toMatchObject([
      { minute: 150, nextRunAt: after(change ?? new Date(0), 30 * MINUTE) },
    ]);
  });

  it('rend son texte au membre si l’heure est passée pendant qu’il écrivait', async () => {
    const { submit, rows, channelId } = commands();
    const past = Math.floor(Date.now() / 1000) - 60;
    const answer = await submit(`announcements:create:${channelId}:ONCE:${past}:`, 'Long texte');
    expect(answer?.content).toContain('est passée');
    expect(answer?.embeds?.[0]?.data.description).toBe('Long texte');
    expect(await rows()).toEqual([]);
  });

  it('ne donne pas au membre un droit qu’il n’a pas', async () => {
    const { guild, receive, run, submit, rows, create, channelId, addRole, roleId } = commands();
    const time = '18h';
    await expect(run('create', { time, role: guild.id })).rejects.toThrow('@everyone, @here');
    await expect(run('create', { time, role: addRole(0n) })).rejects.toThrow('@everyone, @here');
    await run('create', { time, role: addRole(0n, true) });
    // Changer le texte d'une annonce qui notifie tout le monde revient au même.
    const row = await create('ONCE', { roleId: guild.id });
    await expect(run('edit', { announcement: row.id })).rejects.toThrow('@everyone, @here');
    await submit(`announcements:edit:${row.id}:1`, 'Coucou');
    expect((await find(row.id))?.content).toBe('Live ce soir !');
    await deleteAnnouncement(guild.id, row.id);

    const { modal } = await run('create', { time });
    const closed = [{ id: roleId, type: 0, allow: '0', deny: String(SendMessages) }];
    receive('ChannelUpdate', {
      ...{ id: channelId, guild_id: guild.id, type: ChannelType.GuildText },
      permission_overwrites: closed,
    });
    await expect(run('create', { time })).rejects.toThrow('Tu ne peux pas écrire');
    expect((await submit(modal, 'Coucou'))?.content).toContain('Tu ne peux pas écrire');
    expect(await rows()).toEqual([]);
  });

  it('montre un aperçu, et signale une mention qui ne notifiera personne', async () => {
    const { guild, run, submit, addRole, rows } = commands();
    const role = addRole(0n, true);
    const send = async (text: string, values: Record<string, string> = {}) =>
      submit((await run('create', { time: '18h', ...values })).modal, text);

    const plain = await send('# Live\nce soir');
    expect(plain?.embeds?.[0]?.data.description).toBe('# Live\nce soir');
    expect(plain?.content).not.toContain('⚠️');
    for (const text of ['Salut @everyone', 'Salut @rôle', `Salut <@&${role}>`, 'Salut <@12>'])
      expect((await send(text))?.content).toContain('ne notifie personne');
    // Le rôle choisi est notifié : le citer aussi dans le texte n'est pas une erreur.
    const chosen = await send(`Salut <@&${role}> et @rôle`, { role });
    expect(chosen?.content).not.toContain('⚠️');
    expect(chosen?.embeds?.[0]?.data.description).toMatch(new RegExp(`^<@&${role}>\nSalut`));

    const [row] = await rows();
    await prisma.announcement.update({ where: { id: row?.id }, data: { nextRunAt: null } });
    const stopped = await submit(`announcements:edit:${row?.id}:1`, 'Corrigé');
    expect(stopped?.content).toContain('/announce schedule');
    expect(guild.id).toBe(row?.guildId);
  });

  it('affiche la liste même quand toutes les publications échouent', async () => {
    const { guild, receive, run, create, channelId, addRole } = commands();
    const role = addRole(0n);
    for (let i = 0; i < 5; i++)
      await create('MONTHLY', { roleId: role, content: 'é'.repeat(1900) });
    const everyone = {
      id: guild.id,
      type: 0,
      allow: '0',
      deny: String(ViewChannel | SendMessages),
    };
    receive('ChannelUpdate', {
      ...{ id: channelId, guild_id: guild.id, type: ChannelType.GuildText },
      permission_overwrites: [everyone],
    });
    const channel = guild.channels.cache.get(channelId);
    const problem = channel ? sendProblem(channel) : null;
    expect(problem).toContain('Voir les salons');
    const where = { guildId: guild.id };
    const list = async () => (await run('list')).reply?.embeds?.[0]?.data;

    // La même raison que maintenant n'est expliquée qu'une fois.
    await prisma.announcement.updateMany({ where, data: { problem } });
    const same = await list();
    expect(same?.fields).toMatchObject([{ name: '⚠️ Salons fermés', value: problem }]);
    expect(same?.description).not.toContain('Un administrateur');
    // Une ancienne raison, différente, reste affichée.
    await prisma.announcement.updateMany({ where, data: { problem: `${problem} Avant.` } });
    const other = await list();
    expect(other?.description).toContain('Un administrateur');
    expect(other?.description?.length).toBeLessThanOrEqual(4096);
  });

  it('prévient si le bot lui-même ne peut pas notifier le rôle', async () => {
    const { guild, run } = commands(ManageGuild | MentionEveryone);
    await expect(run('create', { time: '18h', role: guild.id })).rejects.toThrow(
      'Je ne peux pas notifier @everyone',
    );
  });

  it('refuse le formulaire et les pages si la permission a été retirée', async () => {
    const { base, channelId, submit, rows } = commands(0n);
    const seconds = Math.floor(Date.now() / 1000) + 3600;
    const answer = await submit(`announcements:create:${channelId}:ONCE:${seconds}:`, 'Texte');
    expect(answer?.content).toContain('Gérer le serveur');
    expect(await rows()).toEqual([]);
    const page = registry.getComponent('announcements', 'button', 'list')?.item;
    const click = {
      ...base,
      deferUpdate: () => Promise.resolve(),
    } as unknown as ButtonInteraction<'cached'>;
    await expect(page?.execute(click, [base.user.id, '1'])).rejects.toThrow('Gérer le serveur');
  });

  it('reste dans les limites de Discord avec les textes les plus longs', async () => {
    const { client, guild, run, submit, addRole, create, sent } = commands();
    const role = addRole(0n, true);
    const { modal } = await run('create', { time: '18h', repeat: 'BIWEEKLY', role });
    expect(modal.length).toBeLessThanOrEqual(100);
    await submit(modal, 'é'.repeat(1900));
    const row = await prisma.announcement.findFirstOrThrow({ where: { guildId: guild.id } });
    await publish(client as Client<true>, row.id, row.nextRunAt ?? MONDAY);
    expect(sent[0]?.content.length).toBeLessThanOrEqual(2000);
    for (let i = 0; i < 6; i++)
      await create('MONTHLY', { roleId: role, content: 'é'.repeat(1900) });
    await prisma.announcement.updateMany({
      where: { guildId: guild.id },
      data: { problem: 'x'.repeat(400) },
    });
    const { reply } = await run('list');
    expect(reply?.embeds?.[0]?.data.description?.length).toBeLessThanOrEqual(4096);
    expect(reply?.embeds?.[0]?.data.footer?.text).toBe('Page 1/2 · 7 sur 25');
    expect(reply?.components).toHaveLength(1);
  });
});
