import {
  Collection,
  type GuildMember,
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type EmbedBuilder,
  type Guild,
  type Invite,
  type PermissionsString,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { runListener } from '../src/core/events';
import { getGuildSettings, setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { DAY_MS } from '../src/lib/duration';
import { invitesModule } from '../src/modules/invites';
import {
  KEEP_DAYS,
  countInvited,
  getInviterRank,
  forgetOldArrivals,
  getTopInviters,
  recordArrivals,
} from '../src/modules/invites/arrival.service';
import { invites } from '../src/modules/invites/commands/invites';
import { invitedPages, invitetracker } from '../src/modules/invites/commands/invitetracker';
import {
  LATE_MS,
  refreshSnapshot,
  resolveArrivals,
  type Link,
  type Snapshot,
} from '../src/modules/invites/resolve';
import { InviteTracker, inviteTracker } from '../src/modules/invites/tracker';
import { snowflake } from './helpers';

const T0 = 1_800_000_000_000;
const link = (uses: number, extra: Partial<Link> = {}): Link => ({
  uses,
  maxUses: 0,
  inviterId: 'zoe',
  expiresAt: null,
  vanity: false,
  ...extra,
});
const links = (entries: Record<string, Link>) => new Map(Object.entries(entries));
/** Invitations connues depuis longtemps quand un membre arrive à T0. */
const known = (entries: Record<string, Link>): Snapshot =>
  refreshSnapshot(undefined, links(entries), T0 - DAY_MS);
const resolve = (snapshot: Snapshot, after: Record<string, Link>, count = 1, at = T0) =>
  resolveArrivals(snapshot, links(after), { count, at, now: at + 1000 });

describe("recherche de l'invitation utilisée", () => {
  it('reconnaît la seule invitation qui a servi, même toute neuve', () => {
    const before = known({ a: link(3), b: link(5) });
    expect(resolve(before, { a: link(3), b: link(6) }).code).toBe('b');
    expect(resolve(before, { a: link(3), b: link(5), neuve: link(1) }).code).toBe('neuve');
    expect(resolve(before, { a: link(5), b: link(5) }, 2).code).toBe('a');
  });

  it('ne choisit pas en cas de doute', () => {
    const before = known({ a: link(3), b: link(5) });
    // Rien n'a servi : arrivée par la découverte de serveurs, par exemple.
    expect(resolve(before, { a: link(3), b: link(5) }).code).toBeNull();
    expect(resolve(before, { a: link(4), b: link(6) }, 2).code).toBeNull();
    // Deux arrivées, une seule expliquée : impossible de dire laquelle.
    expect(resolve(before, { a: link(4), b: link(5) }, 2).code).toBeNull();
  });

  it('reconnaît une invitation à usage unique, disparue en servant', () => {
    const before = known({ a: link(3), unique: link(0, { maxUses: 1 }) });
    expect(resolve(before, { a: link(3) }).code).toBe('unique');
    // Une autre invitation explique déjà l'arrivée : celle-ci a été supprimée à la main.
    expect(resolve(before, { a: link(4) }).code).toBe('a');
  });

  it("n'accuse pas une invitation expirée, supprimée plus tôt ou loin de sa limite", () => {
    const gone = (extra: Partial<Link>) =>
      resolve(known({ x: link(0, { maxUses: 1, ...extra }) }), {}).code;
    expect(gone({})).toBe('x');
    expect(gone({ expiresAt: T0 - 1 })).toBeNull();
    expect(gone({ deletedAt: T0 - LATE_MS - 1 })).toBeNull();
    // Discord annonce souvent la disparition juste avant l'arrivée.
    expect(gone({ deletedAt: T0 - 50 })).toBe('x');
    expect(gone({ maxUses: 10 })).toBeNull();
    expect(gone({ maxUses: 0 })).toBeNull();
  });

  it("garde l'utilisation d'un membre dont l'arrivée n'est pas encore annoncée", () => {
    const first = resolve(known({ a: link(3) }), { a: link(5) });
    expect(first.code).toBe('a');
    expect(resolve(first.next, { a: link(5) }, 1, T0 + 1500).code).toBe('a');
    // Bien plus tard, cette utilisation appartient à une arrivée manquée.
    expect(resolve(first.next, { a: link(5) }, 1, T0 + 1000 + LATE_MS + 1).code).toBeNull();
  });

  it("n'attribue pas au suivant une arrivée manquée, mais garde celle vue par une relecture", () => {
    const refreshed = refreshSnapshot(known({ a: link(3) }), links({ a: link(4) }), T0);
    expect(resolve(refreshed, { a: link(4) }, 1, T0 + 100).code).toBe('a');
    expect(resolve(refreshed, { a: link(4) }, 1, T0 + DAY_MS).code).toBeNull();
  });

  it('ne compte pas les anciennes utilisations du lien personnalisé', () => {
    const vanity = (uses: number) => link(uses, { vanity: true, inviterId: null });
    expect(resolve(known({}), { zogeek: vanity(900) }).code).toBeNull();
    expect(resolve(known({ zogeek: vanity(900) }), { zogeek: vanity(901) }).code).toBe('zogeek');
  });
});

interface Sent {
  embeds: EmbedBuilder[];
  content?: string;
}
const textOf = (message?: Sent) => message?.embeds[0]?.data.description ?? '';

/** Serveur suivi, avec un journal et des invitations que l'on fait servir. */
async function server({ publicLog = false } = {}) {
  const [id, logId, zoe, max] = [snowflake(), snowflake(), snowflake(), snowflake()];
  const uses = new Map<string, { uses: number; inviterId: string }>([
    ['zoe', { uses: 3, inviterId: zoe }],
    ['max', { uses: 0, inviterId: max }],
  ]);
  const fetchInvites = vi.fn(() =>
    Promise.resolve(
      new Collection(
        [...uses].map(([code, data]) => [
          code,
          { code, maxUses: 0, expiresTimestamp: null, ...data } as unknown as Invite,
        ]),
      ),
    ),
  );
  const present = new Map<string, GuildMember>();
  /** Membres présents chez Discord, mais absents de la mémoire du bot. */
  const uncached = new Map<string, GuildMember>();
  const fetchMembers = vi.fn(({ user }: { user: string[] }) => {
    for (const userId of user) {
      const member = uncached.get(userId);
      if (member) present.set(userId, member);
    }
    return Promise.resolve(new Collection([...present].filter(([id]) => user.includes(id))));
  });
  const log = vi.fn((_message: Sent) => Promise.resolve({}));
  const channel = {
    id: logId,
    isSendable: () => true,
    send: log,
    permissionsFor: () => new PermissionsBitField(publicLog ? ['ViewChannel'] : []),
  } as Record<string, unknown>;
  const guild = {
    id,
    available: true,
    memberCount: 10,
    vanityURLCode: null,
    invites: { fetch: fetchInvites },
    members: {
      cache: present,
      fetch: fetchMembers,
      me: { permissions: new PermissionsBitField(['ManageGuild', 'ManageChannels']) },
    },
    roles: { cache: new Map(), everyone: { id } },
    channels: { cache: new Map([[logId, channel]]) },
  } as unknown as Guild;
  channel.guild = guild;
  await updateGuildConfig(id, { logsChannel: logId, inviteTracking: true });

  const tracker = new InviteTracker(5);
  const newMember = (userId = snowflake(), age = 100 * DAY_MS, bot = false) => {
    const now = Date.now();
    return {
      id: userId,
      guild,
      joinedAt: new Date(now),
      user: { bot, createdAt: new Date(now - age) },
    } as unknown as GuildMember;
  };
  const enter = (member: GuildMember, code?: string) => {
    const used = uses.get(code ?? '');
    if (used) used.uses++;
    present.set(member.id, member);
    return tracker.join(member);
  };
  const leave = async (member: GuildMember) => {
    present.delete(member.id);
    for (const listener of invitesModule.events ?? []) {
      if (listener.event === 'guildMemberRemove') {
        await runListener(invitesModule, listener, [member]);
      }
    }
  };
  const arrival = (userId: string) =>
    prisma.arrival.findUnique({ where: { guildId_userId: { guildId: id, userId } } });
  return {
    id,
    zoe,
    max,
    guild,
    uses,
    present,
    uncached,
    fetchInvites,
    fetchMembers,
    log,
    tracker,
    newMember,
    enter,
    leave,
    arrival,
  };
}

describe('suivi des arrivées', () => {
  it("enregistre l'inviteur et l'écrit dans le journal", async () => {
    const { id, zoe, guild, tracker, newMember, enter, arrival, log } = await server();
    await tracker.refresh(guild);
    const member = newMember();
    await enter(member, 'zoe');
    expect(await arrival(member.id)).toMatchObject({
      inviterId: zoe,
      code: 'zoe',
      recent: false,
      leftAt: null,
    });
    expect(textOf(log.mock.calls[0]?.[0])).toContain(`Lien \`zoe\` de <@${zoe}>`);
    expect(await countInvited(id, zoe)).toEqual({ present: 1, recent: 0, left: 0 });
  });

  it("ne montre pas le code d'invitation dans un journal lisible par tous", async () => {
    const { zoe, guild, tracker, newMember, enter, log } = await server({ publicLog: true });
    await tracker.refresh(guild);
    await enter(newMember(), 'zoe');
    const text = textOf(log.mock.calls[0]?.[0]);
    expect(text).toContain(`Lien de <@${zoe}>`);
    expect(text).not.toContain('`zoe`');
  });

  it("explique une vague d'arrivées simultanées en une seule lecture", async () => {
    const { id, zoe, guild, tracker, newMember, enter, fetchInvites, log } = await server();
    await tracker.refresh(guild);
    fetchInvites.mockClear();
    await Promise.all(Array.from({ length: 40 }, () => enter(newMember(), 'zoe')));
    expect(fetchInvites).toHaveBeenCalledTimes(1);
    expect((await countInvited(id, zoe)).present).toBe(40);
    expect(log).toHaveBeenCalledTimes(1);
    expect(textOf(log.mock.calls[0]?.[0])).toContain('et 25 autres');
  });

  it("explique aussi les arrivées reçues pendant la lecture d'une autre", async () => {
    const { id, zoe, max, guild, tracker, newMember, enter, fetchInvites } = await server();
    await tracker.refresh(guild);
    fetchInvites.mockClear();
    const answer = fetchInvites.getMockImplementation();
    let second: Promise<void> | undefined;
    fetchInvites.mockImplementationOnce(async () => {
      const result = await answer?.();
      second = enter(newMember(), 'max');
      await new Promise((done) => setTimeout(done, 30));
      return result ?? new Collection();
    });
    await enter(newMember(), 'zoe');
    await second;
    expect(fetchInvites).toHaveBeenCalledTimes(2);
    expect((await countInvited(id, zoe)).present).toBe(1);
    expect((await countInvited(id, max)).present).toBe(1);
  });

  it('reconnaît une invitation à usage unique créée puis utilisée entre deux lectures', async () => {
    const { max, guild, id, tracker, newMember, enter, arrival } = await server();
    await tracker.refresh(guild);
    tracker.created(id, { code: 'unique', uses: 0, maxUses: 1, inviterId: max } as Invite);
    tracker.deleted(id, 'unique');
    const member = newMember();
    await enter(member);
    expect(await arrival(member.id)).toMatchObject({ code: 'unique', inviterId: max });
  });

  it("note l'arrivée sans origine si Discord refuse, et n'accuse pas le suivant", async () => {
    const { zoe, guild, tracker, newMember, enter, arrival, fetchInvites } = await server();
    await tracker.refresh(guild);
    fetchInvites.mockRejectedValueOnce(new Error('panne'));
    const [lost, next, last] = [newMember(), newMember(), newMember()];
    await enter(lost, 'zoe');
    expect(await arrival(lost.id)).toMatchObject({ code: null, inviterId: null });
    // Venu sans invitation : celle du précédent ne doit pas lui être attribuée.
    await enter(next);
    expect(await arrival(next.id)).toMatchObject({ code: null, inviterId: null });
    await enter(last, 'zoe');
    expect(await arrival(last.id)).toMatchObject({ code: 'zoe', inviterId: zoe });
  });

  it('marque parti un membre reparti pendant la recherche', async () => {
    const { id, zoe, guild, tracker, newMember, enter, leave } = await server();
    await tracker.refresh(guild);
    const member = newMember();
    const joining = enter(member, 'zoe');
    await leave(member);
    await joining;
    expect(await countInvited(id, zoe)).toEqual({ present: 0, recent: 0, left: 1 });
  });

  it('ne compte ni les départs, ni les retours, ni les comptes récents, ni soi-même', async () => {
    const { id, zoe, guild, tracker, newMember, enter, leave } = await server();
    await tracker.refresh(guild);
    const member = newMember();
    for (let turn = 0; turn < 3; turn++) {
      await enter(member, 'zoe');
      await leave(member);
    }
    expect(await countInvited(id, zoe)).toEqual({ present: 0, recent: 0, left: 1 });
    await enter(member, 'zoe');
    await enter(newMember(snowflake(), DAY_MS), 'zoe');
    await enter(newMember(zoe), 'zoe');
    expect(await countInvited(id, zoe)).toEqual({ present: 1, recent: 1, left: 0 });
    expect((await getTopInviters(id, 10, 0)).inviters).toEqual([{ inviterId: zoe, count: 1 }]);
  });

  it('ignore les bots, et tout le monde une fois arrêté', async () => {
    const { id, guild, tracker, newMember, enter } = await server();
    await tracker.refresh(guild);
    await enter(newMember(snowflake(), 0, true));
    await updateGuildConfig(id, { inviteTracking: false });
    await enter(newMember(), 'zoe');
    await updateGuildConfig(id, { inviteTracking: true });
    await setModuleEnabled(id, 'invites', false);
    await enter(newMember(), 'zoe');
    expect(await prisma.arrival.count({ where: { guildId: id } })).toBe(0);
  });

  it("n'accuse pas l'inviteur d'une arrivée manquée pendant que le module était désactivé", async () => {
    const { id, guild, uses, newMember, arrival } = await server();
    const listener = invitesModule.events?.find(({ event }) => event === 'guildMemberAdd');
    if (!listener) throw new Error('Événement introuvable');
    const join = (member: GuildMember) => runListener(invitesModule, listener, [member]);
    await inviteTracker.refresh(guild);
    await setModuleEnabled(id, 'invites', false);
    const link = uses.get('zoe');
    if (link) link.uses++;
    const missed = newMember();
    await join(missed);
    await setModuleEnabled(id, 'invites', true);
    // Venu sans invitation, avant la relecture régulière.
    const next = newMember();
    await join(next);
    expect(await arrival(missed.id)).toBeNull();
    expect(await arrival(next.id)).toMatchObject({ code: null, inviterId: null });
  });

  it('note un départ même quand le module est désactivé', async () => {
    const { id, zoe, guild, tracker, newMember, enter, leave } = await server();
    await tracker.refresh(guild);
    const member = newMember();
    await enter(member, 'zoe');
    await setModuleEnabled(id, 'invites', false);
    await leave(member);
    expect((await countInvited(id, zoe)).left).toBe(1);
  });

  describe('départs pendant un arrêt du bot', () => {
    /** Le bot redémarre : sa mémoire est vide, et `gone` est parti sans qu'il le sache. */
    const restart = async () => {
      const context = await server();
      const { id, guild, tracker, newMember, enter, present, uncached } = context;
      await tracker.refresh(guild);
      const [stayed, gone] = [newMember(), newMember()];
      await enter(stayed, 'zoe');
      await enter(gone, 'zoe');
      present.clear();
      uncached.set(stayed.id, stayed);
      const client = { guilds: { cache: new Map([[id, guild]]) } } as unknown as Client<true>;
      const runJobs = async () => {
        for (const job of invitesModule.jobs ?? []) await job.run(client);
      };
      return { ...context, stayed, gone, runJobs };
    };

    it('ne compte plus un membre parti, et garde ceux qui sont restés', async () => {
      const { id, zoe, runJobs, fetchMembers } = await restart();
      await runJobs();
      expect(await countInvited(id, zoe)).toEqual({ present: 1, recent: 0, left: 1 });
      // Tout le monde est connu : rien à redemander à Discord.
      fetchMembers.mockClear();
      await runJobs();
      expect(fetchMembers).not.toHaveBeenCalled();
    });

    it('ne marque personne pendant une panne de Discord', async () => {
      const { id, zoe, guild, runJobs, fetchMembers } = await restart();
      fetchMembers.mockRejectedValueOnce(new Error('panne'));
      await runJobs();
      expect((await countInvited(id, zoe)).present).toBe(2);
      Object.assign(guild, { available: false });
      await runJobs();
      expect((await countInvited(id, zoe)).present).toBe(2);
    });

    it('garde un membre revenu pendant la vérification', async () => {
      const { id, zoe, gone, present, runJobs, fetchMembers } = await restart();
      const answer = fetchMembers.getMockImplementation();
      fetchMembers.mockImplementationOnce(async (options) => {
        const found = await answer?.(options);
        present.set(gone.id, gone);
        return found ?? new Collection();
      });
      await runJobs();
      expect((await countInvited(id, zoe)).present).toBe(2);
    });
  });

  it('oublie les invitations des serveurs non suivis, et relit celles des autres', async () => {
    const { id, guild, tracker, newMember, enter, arrival, fetchInvites } = await server();
    const client = { guilds: { cache: new Map([[id, guild]]) } } as unknown as Client<true>;
    await tracker.refreshAll(client);
    expect(fetchInvites).toHaveBeenCalledTimes(1);
    await setModuleEnabled(id, 'invites', false);
    await tracker.refreshAll(client);
    expect(fetchInvites).toHaveBeenCalledTimes(1);
    await setModuleEnabled(id, 'invites', true);
    // Rien à comparer : ne pas deviner.
    const member = newMember();
    await enter(member, 'zoe');
    expect(await arrival(member.id)).toMatchObject({ code: null });
  });
});

describe('arrivées enregistrées', () => {
  it('supporte des arrivées et des départs simultanés sans doublon', async () => {
    const [guildId, inviterId] = [snowflake(), snowflake()];
    const users = Array.from({ length: 20 }, () => snowflake());
    const record = (userId: string, here: boolean) =>
      recordArrivals(
        guildId,
        [{ userId, inviterId, code: 'x', createdAt: new Date(0), joinedAt: new Date() }],
        () => here,
      );
    await Promise.all(users.map((userId, index) => record(userId, index % 2 === 0)));
    expect(await countInvited(guildId, inviterId)).toEqual({ present: 10, recent: 0, left: 10 });
  });

  it('efface les membres partis depuis longtemps, pas les autres', async () => {
    const guildId = snowflake();
    const old = new Date(Date.now() - (KEEP_DAYS + 1) * DAY_MS);
    const row = (leftAt: Date | null) => ({ guildId, userId: snowflake(), joinedAt: old, leftAt });
    await prisma.arrival.createMany({ data: [row(old), row(new Date()), row(null)] });
    await forgetOldArrivals();
    expect(await prisma.arrival.count({ where: { guildId } })).toBe(2);
  });
});

describe('commandes', () => {
  const run = async (
    command: typeof invites,
    guild: Guild,
    subcommand: string,
    userId = snowflake(),
    viewerId = userId,
  ) => {
    const answer = vi.fn((_message: Sent) => Promise.resolve());
    const user = { id: userId, username: '_zoe_' };
    await command.execute({
      guild,
      guildId: guild.id,
      user: { id: viewerId },
      options: { getSubcommand: () => subcommand, getUser: () => user },
      deferReply: () => Promise.resolve(),
      reply: answer,
      editReply: answer,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    return answer.mock.calls[0]?.[0];
  };

  it('/invitetracker enable demande la permission, puis lit les invitations', async () => {
    const { id, guild, fetchInvites } = await server();
    await updateGuildConfig(id, { inviteTracking: false });
    const me = guild.members.me as unknown as { permissions: PermissionsBitField };
    const allow = (...names: PermissionsString[]) => {
      me.permissions = new PermissionsBitField(names);
    };
    allow();
    await expect(run(invitetracker, guild, 'enable')).rejects.toThrow('Gérer le serveur');
    allow('ManageGuild');
    fetchInvites.mockRejectedValueOnce(new Error('panne'));
    await expect(run(invitetracker, guild, 'enable')).rejects.toThrow('panne');
    expect((await getGuildSettings(id)).config.inviteTracking).toBe(false);

    const message = await run(invitetracker, guild, 'enable');
    expect(message?.content).toContain('✅ Suivi activé');
    expect(message?.embeds[0]?.data.fields?.[0]?.value).toContain('Gérer les salons');
    expect((await getGuildSettings(id)).config.inviteTracking).toBe(true);
    await run(invitetracker, guild, 'disable');
    await expect(run(invites, guild, 'view')).rejects.toThrow('/invitetracker enable');
  });

  it("affiche le total, le classement, l'origine et la liste", async () => {
    const { zoe, guild, tracker, newMember, enter } = await server();
    await expect(run(invites, guild, 'top')).rejects.toThrow(UserError);
    await expect(run(invitetracker, guild, 'origin')).rejects.toThrow('avant le suivi');
    await tracker.refresh(guild);
    const member = newMember();
    await enter(member, 'zoe');
    await enter(newMember(snowflake(), DAY_MS), 'zoe');

    const view = await run(invites, guild, 'view', zoe);
    expect(view?.embeds[0]?.data.title).toContain('\\_zoe\\_');
    expect(textOf(view)).toContain('**1** présent');
    expect(textOf(view)).toContain('1 compte trop récent');
    expect(textOf(await run(invites, guild, 'top'))).toBe(`🥇 <@${zoe}> · **1** invité`);
    expect(textOf(await run(invitetracker, guild, 'origin', member.id))).toContain(`<@${zoe}>`);
    expect(textOf(await run(invitetracker, guild, 'list', zoe))).toContain(`✅ <@${member.id}>`);
  });

  it('situe un membre dans le classement, égalités comprises', async () => {
    const guildId = snowflake();
    const [first, second, third] = [snowflake(), snowflake(), snowflake()].sort();
    const invited = (inviterId = '', count = 1) =>
      Array.from({ length: count }, () => ({
        guildId,
        inviterId,
        userId: snowflake(),
        joinedAt: new Date(),
      }));
    await prisma.arrival.createMany({
      data: [...invited(first), ...invited(second), ...invited(third, 2)],
    });
    const { inviters } = await getTopInviters(guildId, 10, 0);
    for (const [index, { inviterId, count }] of inviters.entries()) {
      expect(await getInviterRank(guildId, inviterId)).toEqual({ rank: index + 1, count });
    }
    expect(inviters.map(({ inviterId }) => inviterId)).toEqual([third, first, second]);
    expect(await getInviterRank(guildId, snowflake())).toBeNull();
  });

  it("montre sa place au lecteur, et ne lui conseille pas d'inviter à la place d'un autre", async () => {
    const { id, guild } = await server();
    const viewer = snowflake();
    // Dix membres devant lui : il est sur la page suivante.
    const inviters = Array.from({ length: 10 }, () => snowflake());
    await prisma.arrival.createMany({
      data: [...inviters, ...inviters, viewer].map((inviterId) => ({
        guildId: id,
        inviterId,
        userId: snowflake(),
        joinedAt: new Date(),
      })),
    });
    expect(textOf(await run(invites, guild, 'top', viewer))).toContain(
      '📍 Ta place : **11** · **1** invité',
    );
    expect(textOf(await run(invites, guild, 'top', inviters[0]))).not.toContain('📍');
    expect(textOf(await run(invites, guild, 'view'))).toContain('Clique sur « Inviter »');
    const other = textOf(await run(invites, guild, 'view', snowflake(), snowflake()));
    expect(other).toContain('/invites top');
    expect(other).not.toContain('Inviter');
  });

  it("ne laisse pas tourner la liste de l'équipe sans la permission", async () => {
    if (invitedPages.kind !== 'button') throw new Error('bouton attendu');
    const viewer = snowflake();
    const press = invitedPages.execute(
      {
        guildId: snowflake(),
        user: { id: viewer },
        member: {
          id: viewer,
          permissions: new PermissionsBitField(),
          isCommunicationDisabled: () => false,
        },
        deferUpdate: () => Promise.resolve(),
        editReply: () => Promise.resolve(),
      } as unknown as ButtonInteraction<'cached'>,
      [viewer, '0', snowflake()],
    );
    await expect(press).rejects.toThrow('Gérer le serveur');
  });
});
