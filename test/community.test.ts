import {
  AuditLogEvent,
  ChannelType,
  DiscordAPIError,
  GuildAuditLogsEntry,
  MessageFlags,
  PermissionFlagsBits,
  PermissionsBitField,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type PartialGuildMember,
  type Role,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { updateGuildConfig } from '../src/core/guild-settings';
import { Registry } from '../src/core/registry';
import { assertCanSend } from '../src/lib/channels';
import { assertAssignableRole, roleProblem } from '../src/lib/roles';
import { giveRewards, setReward } from '../src/modules/levels/reward.service';
import { logsModule } from '../src/modules/logs';
import { describeEntry } from '../src/modules/logs/audit-entry';
import {
  MAX_REMINDERS,
  createReminder,
  deleteReminder,
  getReminders,
  goesPrivate,
  reminderTask,
} from '../src/modules/utility/reminder.service';
import { welcomeModule } from '../src/modules/welcome';
import { MAX_PER_MINUTE, fillTemplate, sendWelcome } from '../src/modules/welcome/welcome.service';
import { realGuild } from './discord';
import { snowflake } from './helpers';

function fakeRole(overrides: Record<string, unknown> = {}, permissions: bigint[] = []) {
  return {
    id: snowflake(),
    guild: { id: 'serveur', ownerId: 'proprio', members: { me: null } },
    managed: false,
    editable: true,
    permissions: new PermissionsBitField(permissions),
    ...overrides,
  } as unknown as Role;
}

describe('rôles distribués', () => {
  it('refuse les rôles dangereux, gérés, trop hauts ou @everyone', () => {
    expect(roleProblem(fakeRole())).toBeNull();
    expect(roleProblem(fakeRole({}, [PermissionFlagsBits.Administrator]))).toContain('sensibles');
    expect(roleProblem(fakeRole({}, [PermissionFlagsBits.BanMembers]))).toContain('sensibles');
    expect(roleProblem(fakeRole({ managed: true }))).not.toBeNull();
    expect(roleProblem(fakeRole({ editable: false }))).not.toBeNull();
    expect(roleProblem(fakeRole({ id: 'serveur' }))).not.toBeNull();
  });

  it('empêche de distribuer un rôle au-dessus du sien, sauf au propriétaire', () => {
    const member = (id: string, difference: number) =>
      ({
        id,
        roles: { highest: { comparePositionTo: () => difference } },
      }) as unknown as GuildMember;
    expect(() => assertAssignableRole(member('modo', 0), fakeRole())).toThrow(UserError);
    expect(() => assertAssignableRole(member('modo', 1), fakeRole())).not.toThrow();
    expect(() => assertAssignableRole(member('proprio', -1), fakeRole())).not.toThrow();
  });

  it('donne les récompenses manquantes jusqu’au niveau atteint', async () => {
    const guildId = snowflake();
    const roles = [1, 5, 10].map((level) => ({ level, role: fakeRole() }));
    for (const { level, role } of roles) await setReward(guildId, level, role.id);
    const add = vi.fn(() => Promise.resolve());
    const member = {
      guild: {
        id: guildId,
        roles: { cache: new Map(roles.map(({ role }) => [role.id, role])) },
      },
      roles: { cache: new Map([[roles[0]?.role.id, true]]), add },
    } as unknown as GuildMember;

    await giveRewards(member, 7);
    expect(add).toHaveBeenCalledExactlyOnceWith(roles[1]?.role, 'Niveau 7');
  });
});

describe('accueil', () => {
  const makeMember = (send = vi.fn(() => Promise.resolve())) => {
    const guildId = snowflake();
    const channelId = snowflake();
    const member = {
      id: '42',
      user: { username: 'zoé' },
      guild: {
        id: guildId,
        name: 'Le {membre}',
        memberCount: 7,
        channels: { cache: new Map([[channelId, { isSendable: () => true, send }]]) },
      },
    } as unknown as GuildMember;
    return { member, guildId, channelId, send };
  };

  it('remplace les variables une seule fois et laisse les inconnues', () => {
    const { member } = makeMember();
    expect(fillTemplate('{membre} {pseudo} {serveur} {nombre} {x}', member)).toBe(
      '<@42> zoé Le {membre} 7 {x}',
    );
  });

  it("n'envoie que les messages configurés", async () => {
    const { member, guildId, channelId, send } = makeMember();
    await sendWelcome(member, 'welcomeMessage');
    expect(send).not.toHaveBeenCalled();
    await updateGuildConfig(guildId, { welcomeChannel: channelId, welcomeMessage: 'Salut' });
    await sendWelcome(member, 'welcomeMessage');
    await sendWelcome(member, 'goodbyeMessage');
    expect(send).toHaveBeenCalledOnce();
  });

  it('ne se répète pas pour un membre qui part et revient sans arrêt', async () => {
    const { member, guildId, channelId, send } = makeMember();
    await updateGuildConfig(guildId, {
      welcomeChannel: channelId,
      welcomeMessage: 'Salut',
      goodbyeMessage: 'Au revoir',
    });
    for (let i = 0; i < 4; i++) {
      await sendWelcome(member, 'welcomeMessage');
      await sendWelcome(member, 'goodbyeMessage');
    }
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("ne remplit pas le salon pendant une vague d'arrivées", async () => {
    const { member, guildId, channelId, send } = makeMember();
    await updateGuildConfig(guildId, { welcomeChannel: channelId, welcomeMessage: 'Salut' });
    for (let i = 0; i < 40; i++) {
      await sendWelcome({ ...member, id: snowflake() } as GuildMember, 'welcomeMessage');
    }
    expect(send).toHaveBeenCalledTimes(MAX_PER_MINUTE);
  });
});

describe('rôle automatique', () => {
  it("attend que le membre ait accepté les règles du serveur, et ne le donne qu'une fois", async () => {
    const guildId = snowflake();
    const role = fakeRole();
    await updateGuildConfig(guildId, { autoRole: role.id });
    const add = vi.fn(() => Promise.resolve());
    const member = (pending: boolean | null) => ({
      pending,
      user: { bot: false },
      guild: {
        id: guildId,
        roles: { cache: new Map([[role.id, role]]) },
        channels: { cache: new Map() },
      },
      roles: { add },
    });
    const emit = async (event: string, ...args: unknown[]) => {
      for (const listener of welcomeModule.events ?? []) {
        if (listener.event === event)
          await (listener.execute as (...a: unknown[]) => unknown)(...args);
      }
    };

    await emit('guildMemberAdd', member(true));
    await emit('guildMemberUpdate', member(true), member(true));
    expect(add).not.toHaveBeenCalled();
    await emit('guildMemberUpdate', member(true), member(false));
    expect(add).toHaveBeenCalledOnce();
    // Autre changement, ou membre absent du cache : l'équipe a pu lui retirer ce rôle.
    await emit('guildMemberUpdate', member(false), member(false));
    await emit('guildMemberUpdate', member(null), member(false));
    expect(add).toHaveBeenCalledOnce();
    // Serveur sans règles à accepter : dès l'arrivée.
    await emit('guildMemberAdd', member(false));
    expect(add).toHaveBeenCalledTimes(2);
  });
});

describe('départs', () => {
  // Après un redémarrage, le cache de discord.js ne contient presque aucun membre.
  it.each([welcomeModule, logsModule])(
    "reçoit le départ d'un membre absent du cache ($name)",
    (module) => {
      const { client, guild, receive } = realGuild(new Registry([module]).partials());
      const left = vi.fn((_member: GuildMember | PartialGuildMember) => undefined);
      client.on('guildMemberRemove', left);
      const id = snowflake();
      receive('GuildMemberRemove', {
        guild_id: guild.id,
        user: { id, username: 'zoé', discriminator: '0' },
      });

      expect(left).toHaveBeenCalledOnce();
      const member = left.mock.calls[0]?.[0];
      if (!member) throw new Error('Membre manquant');
      expect(fillTemplate('{membre} {pseudo}', member)).toBe(`<@${id}> zoé`);
      expect(String(member)).toBe(`<@${id}>`);
    },
  );
});

describe('journal', () => {
  const entry = (overrides: Record<string, unknown>) =>
    ({
      action: AuditLogEvent.MemberBanAdd,
      executorId: '1',
      targetId: '2',
      targetType: 'User',
      reason: 'spam',
      changes: [],
      ...overrides,
    }) as unknown as GuildAuditLogsEntry;

  it('décrit une action et nomme un salon supprimé', () => {
    const banned = describeEntry(entry({}), 'bot')?.data.description;
    expect(banned).toContain('<@2>');
    expect(banned).toContain('spam');
    const deleted = entry({
      action: AuditLogEvent.ChannelDelete,
      targetType: 'Channel',
      changes: [{ key: 'name', old: 'général' }],
    });
    expect(describeEntry(deleted, 'bot')?.data.description).toContain('**général**');
  });

  it('nomme le salon, et non un membre, pour une suppression en masse', () => {
    const { guild, channel } = realGuild();
    const Entry = GuildAuditLogsEntry as unknown as new (
      guild: Guild,
      data: unknown,
    ) => GuildAuditLogsEntry;
    const bulkDelete = new Entry(guild, {
      id: snowflake(),
      action_type: AuditLogEvent.MessageBulkDelete,
      target_id: channel.id,
      user_id: snowflake(),
      options: { count: '12' },
    });
    expect(describeEntry(bulkDelete, 'bot')?.data.description).toContain(`<#${channel.id}>`);
  });

  it('ignore les salons créés par le bot, mais pas ses bannissements', () => {
    const own = { executorId: 'bot' };
    expect(describeEntry(entry({ ...own, action: AuditLogEvent.ChannelCreate }), 'bot')).toBeNull();
    expect(describeEntry(entry(own), 'bot')).not.toBeNull();
  });
});

describe('rappels', () => {
  const reminder = (guildId: string, userId: string) => ({
    guildId,
    userId,
    channelId: snowflake(),
    text: 'boire',
    runAt: new Date(Date.now() + 60_000),
  });

  it('limite le nombre de rappels et ne montre que les siens', async () => {
    const [guildId, userId, other] = [snowflake(), snowflake(), snowflake()];
    for (let i = 0; i < MAX_REMINDERS; i++) await createReminder(reminder(guildId, userId));
    await expect(createReminder(reminder(guildId, userId))).rejects.toThrow(UserError);
    await createReminder(reminder(guildId, other));

    const [mine] = await getReminders(guildId, userId);
    await expect(deleteReminder(guildId, other, mine?.key ?? '')).rejects.toThrow(UserError);
    await deleteReminder(guildId, userId, mine?.key ?? '');
    expect(await getReminders(guildId, userId)).toHaveLength(MAX_REMINDERS - 1);
  });

  it('écrit en privé si le salon a disparu, et réessaie après une panne', async () => {
    const send = vi.fn(() => Promise.resolve());
    const run = (error: Error) =>
      reminderTask.run(
        { userId: '1', channelId: '2', text: 'x' },
        {
          client: {
            channels: { fetch: () => Promise.reject(error) },
            users: { send },
          } as unknown as Client<true>,
          guildId: null,
          attempt: 1,
        },
      );
    await run(
      new DiscordAPIError({ code: 10003, message: 'Unknown Channel' }, 10003, 404, 'GET', '', {}),
    );
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.stringify(send.mock.calls)).toContain("Je te l'envoie en privé");
    await expect(run(new Error('réseau'))).rejects.toThrow('réseau');
  });
});

describe('rappel dans un salon', () => {
  const { ViewChannel, SendMessages } = PermissionFlagsBits;
  async function deliver(permissions: bigint[], timedOut = false, data: object = {}) {
    const [sendChannel, sendPrivate] = [vi.fn(), vi.fn()];
    const member = { isCommunicationDisabled: () => timedOut };
    const channel = {
      isSendable: () => true,
      isDMBased: () => false,
      isThread: () => false,
      guild: { members: { fetch: () => Promise.resolve(member) } },
      permissionsFor: () => new PermissionsBitField(permissions),
      send: sendChannel,
      ...data,
    };
    await reminderTask.run(
      { userId: '1', channelId: '2', text: 'x' },
      {
        client: {
          channels: { fetch: () => Promise.resolve(channel) },
          users: { send: sendPrivate },
        } as unknown as Client<true>,
        guildId: null,
        attempt: 1,
      },
    );
    return { inChannel: sendChannel.mock.calls.length, inPrivate: sendPrivate.mock.calls.length };
  }

  it('annonce dès la création qu’il arrivera en privé', async () => {
    const channel = (own: bigint[], bots: bigint[], extra: object = {}) =>
      ({
        isDMBased: () => false,
        isThread: () => false,
        guild: {
          members: {
            me: 'bot',
            fetch: () => Promise.resolve({ isCommunicationDisabled: () => false }),
          },
        },
        permissionsFor: (who: unknown) => new PermissionsBitField(who === 'bot' ? bots : own),
        toString: () => '#salon',
        ...extra,
      }) as unknown as GuildBasedChannel;
    const all = [ViewChannel, SendMessages];
    expect(await goesPrivate(channel(all, all), '1')).toBe(false);
    expect(await goesPrivate(channel([ViewChannel], all), '1')).toBe(true);
    expect(await goesPrivate(channel(all, [ViewChannel]), '1')).toBe(true);
    // Le rappel est déjà enregistré : une panne ne doit pas faire échouer la commande.
    const guild = { members: { me: null, fetch: () => Promise.reject(new Error('réseau')) } };
    expect(await goesPrivate(channel(all, all, { guild }), '1')).toBe(false);
  });

  it("n'y écrit que si le membre pourrait le faire lui-même", async () => {
    const [publicly, privately] = [
      { inChannel: 1, inPrivate: 0 },
      { inChannel: 0, inPrivate: 1 },
    ];
    expect(await deliver([ViewChannel, SendMessages])).toEqual(publicly);
    expect(await deliver([ViewChannel])).toEqual(privately);
    expect(await deliver([SendMessages])).toEqual(privately);
    expect(await deliver([ViewChannel, SendMessages], true)).toEqual(privately);
  });

  it("n'écrit pas dans un salon vocal où le membre ne peut plus entrer", async () => {
    const access = [ViewChannel, SendMessages];
    for (const type of [ChannelType.GuildVoice, ChannelType.GuildStageVoice]) {
      expect(await deliver(access, false, { type })).toEqual({ inChannel: 0, inPrivate: 1 });
      const allowed = await deliver([...access, PermissionFlagsBits.Connect], false, { type });
      expect(allowed).toEqual({ inChannel: 1, inPrivate: 0 });
    }
  });

  it("n'affiche pas l'aperçu d'un lien si le membre ne peut pas en intégrer", async () => {
    const flags = async (permissions: bigint[]) => {
      const send = vi.fn((_message: { flags?: number }) => Promise.resolve());
      await deliver(permissions, false, { send });
      expect(send).toHaveBeenCalledOnce();
      return send.mock.calls[0]?.[0].flags;
    };
    const access = [ViewChannel, SendMessages];
    expect(await flags(access)).toBe(MessageFlags.SuppressEmbeds);
    expect(await flags([...access, PermissionFlagsBits.EmbedLinks])).toBeUndefined();
  });

  it("n'écrit pas dans un fil verrouillé, ni dans un fil privé que le membre a quitté", async () => {
    const { ManageThreads, SendMessagesInThreads } = PermissionFlagsBits;
    const access = [ViewChannel, SendMessagesInThreads];
    const thread = (type: ChannelType, { locked = false, joined = true } = {}) => ({
      isThread: () => true,
      type,
      locked,
      members: {
        fetch: () =>
          joined
            ? Promise.resolve({})
            : Promise.reject(
                new DiscordAPIError({ code: 10007, message: '' }, 10007, 404, 'GET', '', {}),
              ),
      },
    });
    const { PublicThread, PrivateThread } = ChannelType;
    const inChannel = async (permissions: bigint[], data: object) =>
      (await deliver(permissions, false, data)).inChannel === 1;

    expect(await inChannel(access, thread(PublicThread, { joined: false }))).toBe(true);
    expect(await inChannel(access, thread(PrivateThread))).toBe(true);
    expect(await inChannel(access, thread(PublicThread, { locked: true }))).toBe(false);
    expect(await inChannel(access, thread(PrivateThread, { joined: false }))).toBe(false);
    // Qui gère les fils peut écrire dans les deux.
    const closed = thread(PrivateThread, { locked: true, joined: false });
    expect(await inChannel([...access, ManageThreads], closed)).toBe(true);
  });
});

describe('assertCanSend', () => {
  const channel = (thread: boolean, permission: bigint) =>
    ({
      guild: { members: { me: {} } },
      isThread: () => thread,
      permissionsFor: () => new PermissionsBitField([PermissionFlagsBits.ViewChannel, permission]),
    }) as unknown as GuildBasedChannel;

  it('vérifie la permission propre aux fils', () => {
    const { SendMessages, SendMessagesInThreads } = PermissionFlagsBits;
    expect(() => assertCanSend(channel(false, SendMessages))).not.toThrow();
    expect(() => assertCanSend(channel(false, SendMessagesInThreads))).toThrow(UserError);
    expect(() => assertCanSend(channel(true, SendMessagesInThreads))).not.toThrow();
    expect(() => assertCanSend(channel(true, SendMessages))).toThrow(UserError);
  });
});
