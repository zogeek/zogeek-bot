import {
  DiscordAPIError,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { runListener } from '../src/core/events';
import { getGuildSettings, setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { DAY_MS } from '../src/lib/duration';
import { birthdaysModule } from '../src/modules/birthdays';
import {
  forgetBirthday,
  getUpcoming,
  purgeForgotten,
  saveBirthday,
} from '../src/modules/birthdays/birthday.service';
import {
  celebratedOn,
  daysUntil,
  formatDate,
  isRealDate,
  nextMidnight,
  today,
} from '../src/modules/birthdays/calendar';
import { celebrate, celebrateEverywhere, roleEndTask } from '../src/modules/birthdays/celebrate';
import { birthday } from '../src/modules/birthdays/commands/birthday';
import { birthdays } from '../src/modules/birthdays/commands/birthdays';
import { race, snowflake } from './helpers';

/** 10 mars 2027, 10 h à Paris. */
const NOW = new Date('2027-03-10T09:00:00Z');
const MARCH_10 = { day: 10, month: 3 };

/** Serveur réglé, avec les membres de `present` et un rôle distribuable si `withRole`. */
async function server(options: { present?: string[]; owned?: string[]; withRole?: boolean } = {}) {
  const { present = [], owned = [], withRole = false } = options;
  const [id, channelId, roleId] = [snowflake(), snowflake(), snowflake()];
  const send = vi.fn((_message: { content: string; allowedMentions: { users: string[] } }) =>
    Promise.resolve({}),
  );
  const add = vi.fn((_role: unknown) => Promise.resolve());
  const role = {
    id: roleId,
    guild: { id },
    managed: false,
    editable: true,
    permissions: new PermissionsBitField(),
  };
  const members = new Map(
    present.map((userId) => [
      userId,
      { id: userId, roles: { cache: new Set(owned.includes(userId) ? [roleId] : []), add } },
    ]),
  );
  const guild = {
    id,
    name: 'Serveur',
    available: true,
    channels: { cache: new Map([[channelId, { isSendable: () => true, send }]]) },
    roles: { cache: new Map([[roleId, role]]) },
    members: {
      fetch: ({ user }: { user: string[] }) =>
        Promise.resolve(new Map([...members].filter(([userId]) => user.includes(userId)))),
    },
  } as unknown as Guild;
  await updateGuildConfig(id, {
    birthdayChannel: channelId,
    birthdayRole: withRole ? roleId : null,
  });
  const find = (userId: string) =>
    prisma.birthday.findUnique({ where: { guildId_userId: { guildId: id, userId } } });
  const tasks = () => prisma.scheduledTask.findMany({ where: { guildId: id } });
  return { id, guild, send, add, roleId, find, tasks };
}

describe('calendrier de Paris', () => {
  it('lit le jour et l’heure, été comme hiver', () => {
    expect(today(new Date('2026-12-31T23:30:00Z'))).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      hour: 0,
    });
    expect(today(new Date('2027-07-01T07:00:00Z')).hour).toBe(9);
  });

  it('trouve minuit, même le jour du changement d’heure', () => {
    for (const [now, midnight] of [
      ['2027-03-10T09:00:00.123Z', '2027-03-10T23:00:00.000Z'],
      ['2027-03-28T00:30:00Z', '2027-03-28T22:00:00.000Z'],
      ['2027-10-31T00:30:00Z', '2027-10-31T23:00:00.000Z'],
      ['2027-12-31T22:59:59Z', '2027-12-31T23:00:00.000Z'],
    ] as const) {
      expect(nextMidnight(new Date(now)).toISOString()).toBe(midnight);
    }
  });

  it('fête un 29 février le 28 les années non bissextiles', () => {
    const born = { day: 29, month: 2 };
    expect(celebratedOn({ day: 28, month: 2, year: 2027 })).toContainEqual(born);
    expect(celebratedOn({ day: 28, month: 2, year: 2028 })).not.toContainEqual(born);
    expect(daysUntil(born, { day: 27, month: 2, year: 2027 })).toBe(1);
    expect(daysUntil(born, { day: 27, month: 2, year: 2028 })).toBe(2);
    expect(daysUntil({ day: 1, month: 1 }, { day: 31, month: 12, year: 2027 })).toBe(1);
  });

  it('refuse les dates qui n’existent pas', () => {
    expect(isRealDate({ day: 29, month: 2 })).toBe(true);
    for (const [day, month] of [
      [30, 2],
      [31, 4],
    ] as const) {
      expect(isRealDate({ day, month })).toBe(false);
    }
    expect(formatDate({ day: 1, month: 8 })).toBe('1er août');
  });
});

describe('annonce des anniversaires', () => {
  it('n’annonce qu’une fois, même avec plusieurs passages simultanés', async () => {
    const present = [snowflake(), snowflake()].sort();
    const { id, guild, send, add, tasks } = await server({ present, withRole: true });
    for (const userId of present) await saveBirthday(id, userId, MARCH_10, NOW);
    await saveBirthday(id, snowflake(), { day: 11, month: 3 }, NOW);

    expect(await race(5, () => celebrate(guild, NOW))).toBe(5);
    await celebrate(guild, new Date(NOW.getTime() + 60_000));
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0].allowedMentions.users).toEqual(present);
    expect(send.mock.calls[0]?.[0].content).toContain(`<@${present[0]}> et <@${present[1]}>`);
    expect(add).toHaveBeenCalledTimes(2);
    expect((await tasks()).map(({ runAt }) => runAt)).toEqual(Array(2).fill(nextMidnight(NOW)));
  });

  it('attend l’heure choisie, et se tait sans salon ou module désactivé', async () => {
    const userId = snowflake();
    const { id, guild, send } = await server({ present: [userId] });
    await saveBirthday(id, userId, MARCH_10, NOW);
    await updateGuildConfig(id, { birthdayHour: 11 });
    await celebrate(guild, NOW);
    await setModuleEnabled(id, birthdaysModule.name, false);
    await celebrate(guild, new Date(NOW.getTime() + 2 * 3_600_000));
    await setModuleEnabled(id, birthdaysModule.name, true);
    const { birthdayChannel } = (await getGuildSettings(id)).config;
    await updateGuildConfig(id, { birthdayChannel: null });
    await celebrate(guild, new Date(NOW.getTime() + 2 * 3_600_000));
    expect(send).not.toHaveBeenCalled();

    await updateGuildConfig(id, { birthdayChannel });
    await celebrate(guild, new Date(NOW.getTime() + 2 * 3_600_000));
    expect(send).toHaveBeenCalledOnce();
  });

  it('réessaie si Discord refuse, sans bloquer les autres serveurs', async () => {
    const [a, b] = [snowflake(), snowflake()];
    const broken = await server({ present: [a], withRole: true });
    const healthy = await server({ present: [b] });
    await saveBirthday(broken.id, a, MARCH_10, NOW);
    await saveBirthday(healthy.id, b, MARCH_10, NOW);
    broken.send.mockRejectedValueOnce(new Error('panne'));
    const client = {
      guilds: { cache: new Map([broken, healthy].map(({ id, guild }) => [id, guild])) },
    } as unknown as Client<true>;

    await celebrateEverywhere(client, NOW);
    expect(healthy.send).toHaveBeenCalledOnce();
    expect(await broken.find(a)).toMatchObject({ celebratedAt: null });
    expect(broken.add).not.toHaveBeenCalled();
    expect(await broken.tasks()).toEqual([]);

    await celebrateEverywhere(client, NOW);
    expect(broken.send).toHaveBeenCalledTimes(2);
    expect(broken.add).toHaveBeenCalledOnce();
    expect(healthy.send).toHaveBeenCalledOnce();
  });

  it('oublie un membre parti et ne retire pas un rôle déjà possédé', async () => {
    const [gone, owner] = [snowflake(), snowflake()];
    const { id, guild, send, add, find, tasks } = await server({
      present: [owner],
      owned: [owner],
      withRole: true,
    });
    for (const userId of [gone, owner]) await saveBirthday(id, userId, MARCH_10, NOW);
    await celebrate(guild, NOW);
    expect(send.mock.calls[0]?.[0].allowedMentions.users).toEqual([owner]);
    expect(await find(gone)).toBeNull();
    expect(add).not.toHaveBeenCalled();
    expect(await tasks()).toEqual([]);
  });

  it('ne fête pas deux fois un membre qui change ou efface sa date, mais bien l’année suivante', async () => {
    const userId = snowflake();
    const { id, guild, send, find } = await server({ present: [userId] });
    expect(await saveBirthday(id, userId, MARCH_10, NOW)).toEqual({ skipped: false });
    await celebrate(guild, NOW);

    const tomorrow = new Date(NOW.getTime() + DAY_MS);
    expect(await forgetBirthday(id, userId, tomorrow)).toBe(true);
    expect(await forgetBirthday(id, userId, tomorrow)).toBe(false);
    expect(await getUpcoming(id, tomorrow)).toEqual([]);
    const again = await saveBirthday(id, userId, { day: 11, month: 3 }, tomorrow);
    expect(again).toEqual({ skipped: true });
    await celebrate(guild, tomorrow);
    expect(send).toHaveBeenCalledOnce();

    await celebrate(guild, new Date('2028-03-11T09:00:00Z'));
    expect(send).toHaveBeenCalledTimes(2);

    await forgetBirthday(id, userId, new Date('2028-03-12T09:00:00Z'));
    await purgeForgotten(new Date('2028-04-01T09:00:00Z'));
    expect(await find(userId)).not.toBeNull();
    await purgeForgotten(new Date('2029-04-01T09:00:00Z'));
    expect(await find(userId)).toBeNull();
  });

  it('garde une seule date par membre, effacée à son départ même si le module est désactivé', async () => {
    const userId = snowflake();
    const { id, find } = await server();
    expect(await race(5, () => saveBirthday(id, userId, MARCH_10))).toBe(5);
    expect(await getUpcoming(id)).toHaveLength(1);
    await setModuleEnabled(id, birthdaysModule.name, false);
    for (const listener of birthdaysModule.events ?? []) {
      await runListener(birthdaysModule, listener, [{ id: userId, guild: { id } }]);
    }
    expect(await find(userId)).toBeNull();
  });
});

describe('fin du rôle d’anniversaire', () => {
  const run = (fetch: () => Promise<unknown>, available = true) =>
    roleEndTask.run(
      { userId: snowflake(), roleId: 'role' },
      {
        client: {
          guilds: { fetch: () => Promise.resolve({ available, members: { fetch } }) },
        } as unknown as Client<true>,
        guildId: snowflake(),
        attempt: 1,
      },
    );

  // Ses rôles manquent alors en mémoire : celui du jour semblerait déjà retiré, et resterait.
  it('attend le retour du serveur pendant une panne de Discord', async () => {
    const member = { roles: { cache: new Set(), remove: vi.fn() } };
    await expect(run(() => Promise.resolve(member), false)).rejects.toThrow('indisponible');
  });

  it('retire le rôle, accepte un membre parti et signale une panne', async () => {
    const remove = vi.fn(() => Promise.resolve());
    await run(() => Promise.resolve({ roles: { cache: new Set(['role']), remove } }));
    await run(() => Promise.resolve({ roles: { cache: new Set(), remove } }));
    expect(remove).toHaveBeenCalledOnce();
    const unknown = new DiscordAPIError(
      { code: 10007, message: 'Unknown Member' },
      10007,
      404,
      'GET',
      '',
      {},
    );
    await expect(run(() => Promise.reject(unknown))).resolves.toBeUndefined();
    await expect(run(() => Promise.reject(new Error('panne')))).rejects.toThrow('panne');
  });
});

describe('/birthday et /birthdays', () => {
  function call(guildId: string, userId = snowflake()) {
    const reply = vi.fn((_message: { content?: string }) => Promise.resolve());
    const run = (
      command: typeof birthday,
      subcommand: string,
      values: Record<string, unknown> = {},
    ) => {
      const get = (name: string) => values[name] ?? null;
      return command.execute({
        guildId,
        guild: { name: 'Serveur', channels: { cache: new Map() } },
        user: { id: userId },
        options: {
          getSubcommand: () => subcommand,
          getInteger: get,
          getString: get,
          getChannel: get,
          getRole: get,
        },
        reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
    };
    return { run, reply };
  }

  it('demande un salon, refuse une fausse date, puis enregistre et efface', async () => {
    const guildId = snowflake();
    const { run, reply } = call(guildId);
    await expect(run(birthday, 'set', MARCH_10)).rejects.toThrow('/birthdays settings');
    await updateGuildConfig(guildId, { birthdayChannel: snowflake() });
    await expect(run(birthday, 'set', { day: 31, month: 4 })).rejects.toThrow("n'existe pas");
    await run(birthday, 'set', MARCH_10);
    expect(reply.mock.lastCall?.[0].content).toContain('10 mars');
    await run(birthday, 'remove');
    await expect(run(birthday, 'remove')).rejects.toThrow(UserError);
  });

  it('garde l’heure et le message quand seul le salon change', async () => {
    const guildId = snowflake();
    const { run } = call(guildId);
    const channel = { id: snowflake(), guild: { members: { me: null } }, isThread: () => false };
    await run(birthdays, 'settings', { channel, hour: 0, message: 'Bravo {membres}' });
    await run(birthdays, 'settings', { channel, message: '  ' });
    expect((await getGuildSettings(guildId)).config).toMatchObject({
      birthdayChannel: channel.id,
      birthdayHour: 0,
      birthdayMessage: 'Bravo {membres}',
    });
    await run(birthdays, 'disable');
    expect((await getGuildSettings(guildId)).config.birthdayChannel).toBeNull();
  });
});
