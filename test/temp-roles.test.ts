import {
  DiscordAPIError,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type EmbedBuilder,
  type Guild,
  type GuildMember,
  type Role,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { runListener } from '../src/core/events';
import { setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { DAY_MS } from '../src/lib/duration';
import { rolesModule } from '../src/modules/roles';
import { tempRolePages, temprole } from '../src/modules/roles/commands/temprole';
import {
  endTempRole,
  giveTempRole,
  removeTempRole,
  tempRoleEndTask,
} from '../src/modules/roles/temp-role.service';
import { realGuild } from './discord';
import { race, snowflake } from './helpers';

const apiError = (code: RESTJSONErrorCodes) =>
  new DiscordAPIError({ message: 'refus', code }, code, 403, 'PUT', '/', {});
const inOneDay = () => new Date(Date.now() + DAY_MS);
const later = () => new Date(Date.now() + 2 * DAY_MS);

/** Serveur avec un journal, un rôle et un membre. `owned` : rôles du membre selon Discord. */
async function server() {
  const [id, roleId, userId, logId] = [snowflake(), snowflake(), snowflake(), snowflake()];
  const owned = new Set<string>();
  const add = vi.fn((given: Role, _reason: string) => {
    owned.add(given.id);
    return Promise.resolve();
  });
  const remove = vi.fn((taken: Role | string, _reason: string) => {
    owned.delete(typeof taken === 'string' ? taken : taken.id);
    return Promise.resolve();
  });
  const dm = vi.fn((_message: string) => Promise.resolve({}));
  const log = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve({}));
  const role = {
    id: roleId,
    name: 'VIP',
    guild: { id, ownerId: 'proprio' },
    managed: false,
    editable: true,
    permissions: new PermissionsBitField(),
    toString: () => `<@&${roleId}>`,
  };
  let present = true;
  const guild = {
    id,
    name: 'Serveur',
    available: true,
    roles: { cache: new Map([[roleId, role]]) },
    channels: { cache: new Map([[logId, { isSendable: () => true, send: log }]]) },
    members: {
      cache: { has: () => true },
      fetch: () =>
        present
          ? Promise.resolve(member)
          : Promise.reject(apiError(RESTJSONErrorCodes.UnknownMember)),
    },
  };
  /** Le membre vu à un moment donné, avec ces rôles : le cache de discord.js peut être en retard. */
  const seen = (cache: ReadonlySet<string> = owned, extra: object = {}) =>
    ({
      id: userId,
      guild,
      pending: false,
      partial: false,
      user: { username: '_zoe_' },
      send: dm,
      roles: { cache, add, remove },
      toString: () => `<@${userId}>`,
      ...extra,
    }) as unknown as GuildMember;
  const member = seen();
  await updateGuildConfig(id, { logsChannel: logId });

  const emit = async (event: string, ...args: unknown[]) => {
    for (const listener of rolesModule.events ?? []) {
      if (listener.event === event) await runListener(rolesModule, listener, args);
    }
  };
  return {
    id,
    userId,
    guild: guild as unknown as Guild,
    role: role as unknown as Role,
    settings: role,
    owned,
    add,
    remove,
    dm,
    log,
    member,
    seen,
    emit,
    leave: () => {
      present = false;
      owned.clear();
    },
    comeBack: () => {
      present = true;
    },
    give: (expiresAt = inOneDay()) =>
      giveTempRole(member, role as unknown as Role, { expiresAt, givenBy: 'modo', reason: 'test' }),
    rows: () => prisma.tempRole.findMany({ where: { guildId: id } }),
    tasks: () => prisma.scheduledTask.findMany({ where: { guildId: id } }),
    titles: () => log.mock.calls.map(([{ embeds }]) => embeds[0]?.data.title),
  };
}

describe('rôle temporaire', () => {
  it('est donné, puis retiré à la fin par le planificateur', async () => {
    const { id, guild, role, owned, give, rows, tasks, dm, titles } = await server();
    const expiresAt = new Date(Date.now() - 1000);
    expect(await give(expiresAt)).toEqual({ moved: null });
    expect(owned.has(role.id)).toBe(true);
    expect((await tasks()).map(({ runAt }) => runAt)).toEqual([expiresAt]);

    const client = { guilds: { cache: new Map([[id, guild]]) } } as unknown as Client<true>;
    const [task] = await tasks();
    await tempRoleEndTask.run(tempRoleEndTask.schema.parse(task?.payload), {
      client,
      guildId: id,
      attempt: 1,
    });
    expect(owned.size).toBe(0);
    expect(await rows()).toEqual([]);
    expect(titles()).toEqual(['⌛ Rôle temporaire terminé']);
    expect(dm).toHaveBeenCalledWith('⌛ Ton rôle **VIP** sur **Serveur** est terminé.');
  });

  it('garde une seule fin quand plusieurs modérateurs le donnent en même temps', async () => {
    const { give, rows, tasks, owned } = await server();
    const dates = [1, 2, 3, 4, 5].map((days) => new Date(Date.now() + days * DAY_MS));
    const results = await Promise.all(dates.map((date) => give(date)));
    // Un seul l'a donné, les autres ont déplacé la fin.
    expect(results.filter(({ moved }) => moved === null)).toHaveLength(1);
    const [row, ...others] = await rows();
    expect(others).toEqual([]);
    expect((await tasks()).map(({ runAt }) => runAt)).toEqual([row?.expiresAt]);
    expect(owned.size).toBe(1);
  });

  it('ne retire rien si la fin vient d’être déplacée', async () => {
    const { guild, userId, role, owned, give, rows, remove } = await server();
    await give();
    await give(new Date(Date.now() + 5 * DAY_MS));
    await endTempRole(guild, userId, role.id, { now: later() });
    expect(remove).not.toHaveBeenCalled();
    expect(owned.size).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it('laisse un état cohérent quand la fin et une prolongation arrivent ensemble', async () => {
    for (let i = 0; i < 5; i++) {
      const { guild, userId, role, owned, give, rows, tasks } = await server();
      await give(new Date(Date.now() - 1000));
      await Promise.allSettled([endTempRole(guild, userId, role.id), give()]);
      // Prolongé, ou retiré puis redonné : jamais un rôle sans date de fin.
      expect(owned.size).toBe((await rows()).length);
      expect(await rows()).toHaveLength((await tasks()).length);
    }
  });

  it('refuse de rendre temporaire un rôle déjà possédé', async () => {
    const { role, owned, add, give, rows, tasks } = await server();
    owned.add(role.id);
    await expect(give()).rejects.toThrow('sans date de fin');
    expect(add).not.toHaveBeenCalled();
    expect([...(await rows()), ...(await tasks())]).toEqual([]);
  });

  it("n'enregistre rien si Discord refuse", async () => {
    const { add, give, rows, tasks } = await server();
    add.mockRejectedValueOnce(apiError(RESTJSONErrorCodes.MissingPermissions));
    await expect(give()).rejects.toThrow('refus');
    expect([...(await rows()), ...(await tasks())]).toEqual([]);
  });

  it('se retire une seule fois avant la fin, même si le membre est parti', async () => {
    const { guild, userId, role, owned, remove, give, rows, tasks, leave } = await server();
    await give();
    expect(await race(4, () => removeTempRole(guild, userId, role, 'test'))).toBe(1);
    expect(remove).toHaveBeenCalledOnce();
    expect(owned.size).toBe(0);
    await give();
    leave();
    await removeTempRole(guild, userId, role, 'test');
    expect([...(await rows()), ...(await tasks())]).toEqual([]);
  });

  it('explique un rôle que le bot ne peut plus retirer, et le garde dans la liste', async () => {
    const { guild, userId, role, settings, remove, give, rows, titles, dm } = await server();
    await give();
    settings.editable = false;
    await expect(removeTempRole(guild, userId, role, 'test')).rejects.toThrow('trop bas');

    remove.mockRejectedValue(apiError(RESTJSONErrorCodes.MissingPermissions));
    const now = later();
    for (const attempt of [1, 2]) {
      await expect(endTempRole(guild, userId, role.id, { attempt, now })).rejects.toThrow('refus');
    }
    expect(titles()).toEqual(['⚠️ Rôle temporaire non retiré']);
    expect(dm).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(1);
  });

  it('signale un refus même si le premier essai est tombé pendant une panne', async () => {
    const { guild, userId, role, remove, give, titles } = await server();
    await give();
    const now = later();
    const down = { ...guild, available: false } as unknown as Guild;
    await expect(endTempRole(down, userId, role.id, { attempt: 1, now })).rejects.toThrow();
    remove.mockRejectedValue(apiError(RESTJSONErrorCodes.MissingPermissions));
    for (const attempt of [2, 3]) {
      await expect(endTempRole(guild, userId, role.id, { attempt, now })).rejects.toThrow('refus');
    }
    expect(titles()).toEqual(['⚠️ Rôle temporaire non retiré']);
  });

  it('attend la fin d’une panne de Discord', async () => {
    const { guild, userId, role, give, rows } = await server();
    await give();
    const down = { ...guild, available: false } as unknown as Guild;
    await expect(endTempRole(down, userId, role.id, { now: later() })).rejects.toThrow(
      'indisponible',
    );
    expect(await rows()).toHaveLength(1);
  });

  it('reste acquis si le membre a atteint le niveau qui le donne', async () => {
    for (const [level, kept] of [
      [4, false],
      [5, true],
    ] as const) {
      const { id, guild, userId, role, owned, give, rows } = await server();
      await prisma.levelReward.create({ data: { guildId: id, level: 5, roleId: role.id } });
      await prisma.user.create({ data: { guildId: id, userId, level } });
      await give();
      await endTempRole(guild, userId, role.id, { now: later() });
      expect(owned.has(role.id)).toBe(kept);
      expect(await rows()).toEqual([]);
    }
  });
});

describe('événements', () => {
  it('rend le rôle à un membre revenu, après les règles, sauf s’il est terminé', async () => {
    const { id, member, seen, owned, give, emit, leave, comeBack } = await server();
    await give();
    leave();
    comeBack();
    await emit('guildMemberAdd', seen(owned, { pending: true }));
    expect(owned.size).toBe(0);
    await emit('guildMemberUpdate', seen(new Set(), { pending: true }), member);
    expect(owned.size).toBe(1);

    owned.clear();
    await setModuleEnabled(id, rolesModule.name, false);
    await emit('guildMemberAdd', member);
    await setModuleEnabled(id, rolesModule.name, true);
    await prisma.tempRole.updateMany({ where: { guildId: id }, data: { expiresAt: new Date(0) } });
    await emit('guildMemberAdd', member);
    expect(owned.size).toBe(0);
  });

  it('ne rend pas un rôle devenu sensible', async () => {
    const { member, owned, settings, give, emit, leave, comeBack } = await server();
    await give();
    leave();
    comeBack();
    settings.permissions = new PermissionsBitField(PermissionFlagsBits.BanMembers);
    await emit('guildMemberAdd', member);
    expect(owned.size).toBe(0);
  });

  it('oublie la date d’un rôle retiré à la main : redonné, il reste', async () => {
    const { id, guild, userId, role, member, seen, owned, give, emit, rows, tasks } =
      await server();
    await give();
    await setModuleEnabled(id, rolesModule.name, false);
    owned.clear();
    await emit('guildMemberUpdate', seen(new Set([role.id])), member);
    expect([...(await rows()), ...(await tasks())]).toEqual([]);
    owned.add(role.id);
    await endTempRole(guild, userId, role.id, { now: later() });
    expect(owned.size).toBe(1);
  });

  it("oublie aussi la date si le membre n'était pas en mémoire, après un redémarrage", async () => {
    const { guild, userId, role, owned, give, seen, member, emit, rows, tasks } = await server();
    await give();
    const unknown = seen(new Set(), { partial: true });
    // Autre changement, par exemple un pseudo : il a toujours le rôle.
    await emit('guildMemberUpdate', unknown, member);
    expect(await rows()).toHaveLength(1);
    // Revenu, mais il n'a pas accepté les règles : le rôle lui sera rendu après.
    await emit('guildMemberUpdate', unknown, seen(new Set(), { pending: true }));
    expect(await rows()).toHaveLength(1);

    owned.clear();
    await emit('guildMemberUpdate', unknown, member);
    expect([...(await rows()), ...(await tasks())]).toEqual([]);
    // Il achète ce rôle à la boutique : l'ancienne fin ne doit pas le lui reprendre.
    owned.add(role.id);
    await endTempRole(guild, userId, role.id, { now: later() });
    expect(owned.has(role.id)).toBe(true);
  });

  it('reconnaît ce retrait avec un vrai client discord.js', async () => {
    const { client, guild, receive } = realGuild(rolesModule.partials);
    const [userId, roleId] = [snowflake(), snowflake()];
    const data = {
      guild_id: guild.id,
      user: { id: userId, username: 'zoe', discriminator: '0' },
      roles: [],
      joined_at: new Date().toISOString(),
      pending: false,
    };
    client.rest.get = vi.fn(() => Promise.resolve(data)) as typeof client.rest.get;
    const key = { guildId: guild.id, userId, roleId };
    await prisma.tempRole.create({ data: { ...key, expiresAt: inOneDay(), givenBy: 'modo' } });

    const received: unknown[][] = [];
    client.on('guildMemberUpdate', (...args) => received.push(args));
    receive('GuildMemberUpdate', data);
    expect(received).toHaveLength(1);
    for (const listener of rolesModule.events ?? []) {
      if (listener.event === 'guildMemberUpdate') {
        await runListener(rolesModule, listener, received[0] ?? []);
      }
    }
    expect(await prisma.tempRole.count({ where: key })).toBe(0);
  });

  it('garde la date si le rôle a été redonné entre-temps, ou si le membre est parti', async () => {
    const { role, seen, give, emit, rows, leave } = await server();
    await give();
    // L'événement montre le membre sans le rôle, mais Discord dit qu'il l'a de nouveau.
    const event = [seen(new Set([role.id])), seen(new Set())] as const;
    await emit('guildMemberUpdate', ...event);
    expect(await rows()).toHaveLength(1);
    leave();
    await emit('guildMemberUpdate', ...event);
    expect(await rows()).toHaveLength(1);
  });

  it('oublie un rôle supprimé du serveur', async () => {
    const { guild, role, give, emit, rows } = await server();
    await give();
    await emit('roleDelete', { ...role, guild });
    expect(await rows()).toEqual([]);
  });
});

describe('/temprole', () => {
  type World = Awaited<ReturnType<typeof server>>;
  function command(
    world: World,
    subcommand: string,
    { duration = '7j', rank = 1, filter = false } = {},
  ) {
    const reply = vi.fn((_message: { content?: string; embeds?: EmbedBuilder[] }) =>
      Promise.resolve(),
    );
    const manage = new PermissionsBitField(PermissionFlagsBits.ManageRoles);
    const target = { id: world.userId, toString: () => `<@${world.userId}>` };
    const interaction = {
      guild: world.guild,
      guildId: world.id,
      user: { id: 'modo', tag: 'modo' },
      memberPermissions: manage,
      member: {
        id: 'modo',
        permissions: manage,
        roles: { highest: { comparePositionTo: () => rank } },
      },
      options: {
        getSubcommand: () => subcommand,
        getUser: () => (subcommand === 'list' && !filter ? null : target),
        getMember: () => world.member,
        getRole: () => world.role,
        getString: (name: string) => (name === 'duration' ? duration : 'Concours'),
      },
      deferReply: () => Promise.resolve(),
      editReply: reply,
      reply,
    } as unknown as ChatInputCommandInteraction<'cached'>;
    return { reply, run: () => temprole.execute(interaction) };
  }

  it('donne, prolonge, liste et retire', async () => {
    const world = await server();
    const first = command(world, 'add');
    await first.run();
    expect(first.reply.mock.calls[0]?.[0].content).toMatch(/ a <@&\d+> jusqu'au .*\n📝 Concours$/s);
    expect(world.dm.mock.calls[0]?.[0]).toContain('tu as reçu le rôle **VIP**');

    const second = command(world, 'add', { duration: '30j' });
    await second.run();
    expect(second.reply.mock.calls[0]?.[0].content).toContain('La fin était prévue');
    expect(world.titles()).toEqual([
      '⏳ Rôle temporaire donné',
      '⏳ Fin de rôle temporaire déplacée',
    ]);

    // Relu des mois après, un journal sans nom ne dirait plus de qui il parle.
    expect(world.log.mock.calls[0]?.[0].embeds[0]?.data.description).toContain('**\\_zoe\\_**');

    const list = command(world, 'list');
    await list.run();
    const embed = list.reply.mock.calls[0]?.[0].embeds?.[0]?.toJSON();
    expect(embed?.description).toContain(`<@${world.userId}> · ${world.role}`);
    expect(embed?.footer?.text).toBe('1 rôle temporaire');

    await command(world, 'remove').run();
    expect(world.owned.size).toBe(0);
    // Il attendait une date de fin : il apprend qu'elle ne tient plus.
    expect(world.dm.mock.lastCall?.[0]).toMatch(/t'a retiré le rôle \*\*VIP\*\* avant/);
    expect(world.titles().at(-1)).toBe('➖ Rôle temporaire retiré avant la fin');
    const none = command(world, 'list', { filter: true });
    await none.run();
    expect(none.reply.mock.calls[0]?.[0].embeds?.[0]?.data.description).toContain(
      `<@${world.userId}> n'a aucun rôle temporaire.`,
    );
    await expect(command(world, 'remove').run()).rejects.toThrow('/temprole list');
  });

  it("n'écrit pas à un membre qui n'avait déjà plus le rôle, mais le note au journal", async () => {
    const world = await server();
    await world.give();
    world.leave();
    await command(world, 'remove').run();
    expect(world.dm).not.toHaveBeenCalled();
    expect(world.titles()).toEqual(['➖ Rôle temporaire retiré avant la fin']);
  });

  it('refuse un rôle trop haut ou sensible, et une durée hors limites', async () => {
    const world = await server();
    await expect(command(world, 'add', { rank: 0 }).run()).rejects.toThrow('rôle le plus haut');
    await expect(command(world, 'remove', { rank: 0 }).run()).rejects.toThrow('rôle le plus haut');
    await expect(command(world, 'add', { duration: '400j' }).run()).rejects.toThrow('entre');
    world.settings.permissions = new PermissionsBitField(PermissionFlagsBits.BanMembers);
    await expect(command(world, 'add').run()).rejects.toThrow('sensibles');
    expect(world.add).not.toHaveBeenCalled();
  });

  it('revérifie la permission quand on tourne les pages', async () => {
    const world = await server();
    await prisma.tempRole.createMany({
      data: Array.from({ length: 12 }, () => ({
        guildId: world.id,
        userId: snowflake(),
        roleId: world.role.id,
        givenBy: 'modo',
        expiresAt: inOneDay(),
      })),
    });
    const editReply = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
    const click = (permission: bigint) => {
      if (tempRolePages.kind !== 'button') throw new Error('bouton attendu');
      return tempRolePages.execute(
        {
          guild: world.guild,
          guildId: world.id,
          user: { id: 'modo' },
          member: {
            permissions: new PermissionsBitField(permission),
            isCommunicationDisabled: () => false,
          },
          deferUpdate: () => Promise.resolve(),
          editReply,
        } as unknown as ButtonInteraction<'cached'>,
        ['modo', '1'],
      );
    };
    await expect((async () => click(0n))()).rejects.toThrow('Gérer les rôles');
    await click(PermissionFlagsBits.ManageRoles);
    const embed = editReply.mock.calls[0]?.[0].embeds[0]?.toJSON();
    expect(embed?.footer?.text).toBe('Page 2/2 · 12 rôles temporaires');
    expect(embed?.description?.split('\n\n')).toHaveLength(2);
  });
});
