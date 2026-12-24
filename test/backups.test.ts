import {
  ChannelType,
  Collection,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type Client,
  type EmbedBuilder,
  type Guild,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { setModuleEnabled } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import {
  BACKUPS_MODULE,
  MAX_AUTOMATIC,
  createBackup,
  getBackups,
  getSnapshot,
  runAutomaticBackups,
} from '../src/modules/backups/backup.service';
import { backup as backupCommand } from '../src/modules/backups/commands/backup';
import { findMissing, restoreSnapshot } from '../src/modules/backups/snapshot';
import { snowflake } from './helpers';

const role = (id: string, name: string, position: number, managed = false) => ({
  id,
  name,
  position,
  managed,
  hoist: false,
  mentionable: false,
  colors: { primaryColor: 0 },
  permissions: new PermissionsBitField([
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.BanMembers,
  ]),
});

function fakeGuild() {
  const id = snowflake();
  const category = {
    id: 'cat',
    name: 'Discussions',
    rawPosition: 1,
    type: ChannelType.GuildCategory,
    parentId: null,
    parent: null,
    isThread: () => false,
    permissionOverwrites: { cache: new Collection() },
  };
  const text = {
    id: 'txt',
    name: 'général',
    rawPosition: 0,
    type: ChannelType.GuildText,
    parentId: 'cat',
    parent: category,
    topic: 'Bonjour',
    nsfw: false,
    rateLimitPerUser: 5,
    isThread: () => false,
    permissionOverwrites: {
      cache: new Collection([
        [
          'modo',
          {
            id: 'modo',
            type: OverwriteType.Role,
            allow: new PermissionsBitField([PermissionFlagsBits.SendMessages]),
            deny: new PermissionsBitField(),
          },
        ],
        [
          'parti',
          {
            id: 'parti',
            type: OverwriteType.Member,
            allow: new PermissionsBitField(),
            deny: new PermissionsBitField(),
          },
        ],
      ]),
    },
  };
  const roles = new Collection<string, unknown>([
    [id, role(id, '@everyone', 0)],
    ['membre', role('membre', 'Membre', 1)],
    ['modo', role('modo', 'Modo', 2)],
    ['bot', role('bot', 'Bot', 3, true)],
  ]);
  const channels = new Collection<string, unknown>([
    ['txt', text],
    ['cat', category],
  ]);
  const createRole = vi.fn((options: { name: string; permissions: bigint }) =>
    Promise.resolve({ id: `new-${options.name}` }),
  );
  const setPositions = vi.fn((_order: { role: string; position: number }[]) => Promise.resolve());
  const editRole = vi.fn((_id: string, _options: { permissions: bigint }) => Promise.resolve());
  const setOverwrite = vi.fn((_id: string, _options: object, _context: object) =>
    Promise.resolve(),
  );
  const createChannel = vi.fn((options: { name: string }) =>
    Promise.resolve({
      id: `new-${options.name}`,
      permissionOverwrites: { create: setOverwrite },
    }),
  );
  const members = new Collection<string, unknown>();
  const fetchMembers = vi.fn(() => Promise.resolve());
  const guild = {
    id,
    available: true,
    roles: { cache: roles, create: createRole, edit: editRole, setPositions },
    channels: { cache: channels, create: createChannel },
    members: {
      cache: members,
      fetch: fetchMembers,
      me: {
        permissions: new PermissionsBitField([PermissionFlagsBits.SendMessages]),
        roles: { highest: roles.get('bot') },
      },
    },
  } as unknown as Guild;
  return {
    guild,
    roles,
    channels,
    members,
    fetchMembers,
    createRole,
    editRole,
    setPositions,
    createChannel,
    setOverwrite,
  };
}

describe('sauvegardes', () => {
  it('recrée uniquement ce qui manque, avec les nouveaux IDs', async () => {
    const { guild, roles, channels, createRole, createChannel } = fakeGuild();
    expect(await createBackup(guild, 'admin')).toEqual({ roles: 2, channels: 2 });
    const [backup] = await getBackups(guild.id);
    const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
    expect(findMissing(guild, snapshot)).toMatchObject({ roles: [], channels: [] });

    roles.delete('modo');
    channels.clear();
    createRole.mockClear();
    const result = await restoreSnapshot(guild, snapshot);

    expect(result).toEqual({ roles: 1, channels: 2, failed: 0, limited: [] });
    // Le bot n'a pas BanMembers : il ne peut pas redonner cette permission.
    expect(createRole.mock.calls[0]?.[0]).toMatchObject({
      name: 'Modo',
      permissions: PermissionFlagsBits.SendMessages,
    });
    expect(createChannel.mock.calls.map(([options]) => options.name)).toEqual([
      'Discussions',
      'général',
    ]);
    expect(createChannel.mock.calls[1]?.[0]).toMatchObject({
      parent: 'new-Discussions',
      topic: 'Bonjour',
      rateLimitPerUser: 5,
      permissionOverwrites: [{ id: 'new-Modo' }],
    });
  });

  it('recrée un rôle et un salon supprimés même si un autre porte le même nom', async () => {
    const { guild, roles, channels, createRole, createChannel } = fakeGuild();
    roles.set('sep1', role('sep1', '──────', 4));
    roles.set('sep2', role('sep2', '──────', 5));
    channels.set('txt2', { ...(channels.get('txt') as object), id: 'txt2' });
    await createBackup(guild, 'admin');
    const [backup] = await getBackups(guild.id);
    const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
    roles.delete('sep1');
    channels.delete('txt');
    expect(await restoreSnapshot(guild, snapshot)).toEqual({
      roles: 1,
      channels: 1,
      failed: 0,
      limited: [],
    });
    expect(createRole).toHaveBeenCalledOnce();
    expect(createChannel).toHaveBeenCalledOnce();

    // Une fois recréés, avec un nouvel ID, ils ne manquent plus.
    roles.set('neuf', role('neuf', '──────', 1));
    channels.set('neuf', { ...(channels.get('txt2') as object), id: 'neuf' });
    const missing = findMissing(guild, snapshot);
    expect(missing).toMatchObject({ roles: [], channels: [] });
    expect(missing.roleIds.get('sep1')).toBe('neuf');
    expect(missing.roleIds.get('sep2')).toBe('sep2');
  });

  it('garde les permissions des membres présents mais absents du cache', async () => {
    const { guild, channels, members, fetchMembers, createChannel } = fakeGuild();
    await createBackup(guild, 'admin');
    const [backup] = await getBackups(guild.id);
    channels.clear();
    fetchMembers.mockImplementationOnce(() => {
      members.set('parti', {});
      return Promise.resolve();
    });
    await restoreSnapshot(guild, await getSnapshot(guild.id, backup?.id ?? ''));
    expect(fetchMembers).toHaveBeenCalledWith(expect.objectContaining({ user: ['parti'] }));
    expect(createChannel.mock.calls[1]?.[0]).toMatchObject({
      permissionOverwrites: [{ id: 'modo' }, { id: 'parti' }],
    });
  });

  describe('permissions de ceux que la sauvegarde ne recrée pas', () => {
    const { SendMessages, ViewChannel } = PermissionFlagsBits;
    /** Recrée le salon « général » avec une seule permission réglée. */
    const restore = async (
      overwrite: { id: string; type: OverwriteType; allow: string; deny: string },
      prepare: (fake: ReturnType<typeof fakeGuild>) => void = () => {},
    ) => {
      const fake = fakeGuild();
      const { guild, channels, createChannel, setOverwrite } = fake;
      await createBackup(guild, 'admin');
      const [backup] = await getBackups(guild.id);
      const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
      const saved = snapshot.channels.find(({ id }) => id === 'txt');
      if (!saved) throw new Error('Salon non sauvegardé');
      saved.overwrites = [overwrite];
      channels.delete('txt');
      Object.assign(guild.members.me ?? {}, {
        permissions: new PermissionsBitField([SendMessages, ViewChannel]),
      });
      prepare(fake);
      const result = await restoreSnapshot(guild, snapshot);
      const options = createChannel.mock.calls[0]?.[0] as unknown as {
        permissionOverwrites: { id: string; allow: bigint; deny: bigint }[];
      };
      return { result, setOverwrite, overwrites: options.permissionOverwrites };
    };

    it("garde celles d'un rôle géré par Discord encore présent", async () => {
      const bot = {
        id: 'bot',
        type: OverwriteType.Role,
        allow: String(ViewChannel),
        deny: String(SendMessages),
      };
      expect((await restore(bot)).overwrites).toEqual([
        expect.objectContaining({ id: 'bot', allow: ViewChannel, deny: SendMessages }),
      ]);
      const gone = await restore(bot, ({ roles }) => roles.delete('bot'));
      expect(gone.overwrites).toEqual([]);
    });

    it("remet l'interdiction d'un membre parti, sans lui rendre ses accès", async () => {
      const parti = {
        id: 'parti',
        type: OverwriteType.Member,
        allow: String(SendMessages),
        deny: String(ViewChannel),
      };
      const { result, setOverwrite } = await restore(parti);
      expect(result).toMatchObject({ channels: 1, failed: 0 });
      expect(setOverwrite).toHaveBeenCalledExactlyOnceWith(
        'parti',
        { ViewChannel: false },
        expect.objectContaining({ type: OverwriteType.Member }),
      );

      // Un simple accès n'est pas gardé.
      const open = await restore({ ...parti, deny: '0' });
      expect(open.setOverwrite).not.toHaveBeenCalled();

      // Un refus de Discord ne fait pas perdre le salon.
      const refused = await restore(parti, ({ setOverwrite }) =>
        setOverwrite.mockRejectedValue(new Error('refus')),
      );
      expect(refused.result).toMatchObject({ channels: 1, failed: 0 });
    });
  });

  it("garde l'ordre des salons", async () => {
    const { guild, channels } = fakeGuild();
    channels.set('haut', {
      ...(channels.get('txt') as object),
      id: 'haut',
      name: 'annonces',
      rawPosition: -1,
    });
    await createBackup(guild, 'admin');
    const [backup] = await getBackups(guild.id);
    const { channels: saved } = await getSnapshot(guild.id, backup?.id ?? '');
    expect(saved.map(({ id }) => id)).toEqual(['haut', 'txt', 'cat']);
  });

  it("refuse de recréer un salon privé si le bot ne peut pas en remettre l'interdiction", async () => {
    const { guild, channels, createRole, createChannel } = fakeGuild();
    const { Connect, UseExternalEmojis } = PermissionFlagsBits;
    const deny = (bit: bigint) => ({
      cache: new Collection([
        [
          guild.id,
          {
            id: guild.id,
            type: OverwriteType.Role,
            allow: new PermissionsBitField(),
            deny: new PermissionsBitField(bit),
          },
        ],
      ]),
    });
    const text = channels.get('txt') as object;
    const restore = async (bit: bigint) => {
      channels.set('txt', { ...text, permissionOverwrites: deny(bit) });
      await createBackup(guild, 'admin');
      const [backup] = await getBackups(guild.id);
      const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
      channels.delete('txt');
      return restoreSnapshot(guild, snapshot);
    };

    // Le bot du test n'a que SendMessages.
    await expect(restore(Connect)).rejects.toThrow('Se connecter');
    expect(createRole).not.toHaveBeenCalled();
    expect(createChannel).not.toHaveBeenCalled();
    // Une interdiction qui ne protège aucun accès ne bloque pas la restauration.
    expect(await restore(UseExternalEmojis)).toMatchObject({ channels: 1, failed: 0 });
  });

  it('recrée un salon où « Gérer les rôles » est réglé, sans cette permission', async () => {
    const { ManageRoles, SendMessages, Administrator } = PermissionFlagsBits;
    const restore = async (own: bigint) => {
      const { guild, channels, createChannel } = fakeGuild();
      const text = channels.get('txt') as object;
      const allow = new PermissionsBitField([ManageRoles, SendMessages]);
      channels.set('txt', {
        ...text,
        permissionOverwrites: {
          cache: new Collection([
            [
              'modo',
              { id: 'modo', type: OverwriteType.Role, allow, deny: new PermissionsBitField() },
            ],
          ]),
        },
      });
      Object.assign(guild.members.me ?? {}, { permissions: new PermissionsBitField(own) });
      await createBackup(guild, 'admin');
      const [backup] = await getBackups(guild.id);
      channels.delete('txt');
      await restoreSnapshot(guild, await getSnapshot(guild.id, backup?.id ?? ''));
      const options = createChannel.mock.calls[0]?.[0] as unknown as {
        permissionOverwrites: { allow: bigint }[];
      };
      return options.permissionOverwrites[0]?.allow;
    };
    // Discord réserve ce réglage aux administrateurs et refuserait tout le salon.
    expect(await restore(ManageRoles | SendMessages)).toBe(SendMessages);
    expect(await restore(Administrator)).toBe(ManageRoles | SendMessages);
  });

  /** Rôles du haut vers le bas : le bot, Admin (supprimé), Modo, Membre. */
  async function restoreAdmin(botPosition: number, setup?: (guild: Guild) => void) {
    const fake = fakeGuild();
    const { guild, roles } = fake;
    roles.set('admin', role('admin', 'Admin', 3));
    roles.set('bot', role('bot', 'Bot', 4, true));
    await createBackup(guild, 'admin');
    const [backup] = await getBackups(guild.id);
    const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
    roles.delete('admin');
    roles.set('bot', role('bot', 'Bot', botPosition, true));
    Object.assign(guild.members.me ?? {}, {
      permissions: new PermissionsBitField([
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.BanMembers,
      ]),
      roles: { highest: roles.get('bot') },
    });
    setup?.(guild);
    return { ...fake, result: await restoreSnapshot(guild, snapshot) };
  }

  it('remet un rôle à sa place avant de lui rendre ses permissions sensibles', async () => {
    const { SendMessages, BanMembers } = PermissionFlagsBits;
    const { guild, result, createRole, setPositions, editRole } = await restoreAdmin(4);
    // Créé tout en bas : un modérateur pourrait se le donner s'il avait déjà ses permissions.
    expect(createRole.mock.calls[0]?.[0].permissions).toBe(SendMessages);
    expect(setPositions.mock.calls[0]?.[0].map(({ role }) => role)).toEqual([
      guild.id,
      'membre',
      'modo',
      'new-Admin',
      // Ni le rôle du bot ni ceux au-dessus : Discord refuserait toute la demande.
    ]);
    expect(editRole).toHaveBeenCalledExactlyOnceWith(
      'new-Admin',
      expect.objectContaining({ permissions: SendMessages | BanMembers }),
    );
    expect(result).toEqual({ roles: 1, channels: 0, failed: 0, limited: [] });
  });

  it('ne rend pas ses permissions sensibles à un rôle impossible à remettre à sa place', async () => {
    // Le rôle du bot est sous Modo : Admin ne peut plus passer au-dessus de Modo.
    const low = await restoreAdmin(1.5);
    expect(low.setPositions.mock.calls[0]?.[0].map(({ role }) => role)).toEqual([
      low.guild.id,
      'membre',
      'new-Admin',
    ]);
    expect(low.editRole).not.toHaveBeenCalled();
    expect(low.result).toMatchObject({ roles: 1, failed: 0, limited: ['Admin'] });

    const refused = await restoreAdmin(4, (guild) => {
      guild.roles.setPositions = () => Promise.reject(new Error('refus'));
    });
    expect(refused.editRole).not.toHaveBeenCalled();
    expect(refused.result).toMatchObject({ roles: 1, failed: 0, limited: ['Admin'] });
  });

  it("n'ouvre pas les salons recréés à un rôle impossible à remettre à sa place", async () => {
    const { SendMessages, ViewChannel } = PermissionFlagsBits;
    const access = (id: string, allow: bigint, deny = 0n) => ({
      id,
      type: OverwriteType.Role,
      allow: String(allow),
      deny: String(deny),
    });
    /** Salon privé recréé en même temps que le rôle Admin, qui y avait accès. */
    const restore = async (botPosition: number) => {
      const { guild, roles, channels, createChannel } = fakeGuild();
      roles.set('admin', role('admin', 'Admin', 3));
      roles.set('bot', role('bot', 'Bot', 4, true));
      await createBackup(guild, 'admin');
      const [backup] = await getBackups(guild.id);
      const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
      const saved = snapshot.channels.find(({ id }) => id === 'txt');
      if (!saved) throw new Error('Salon non sauvegardé');
      saved.overwrites = [
        access(guild.id, 0n, ViewChannel),
        access('admin', ViewChannel, SendMessages),
        access('modo', ViewChannel),
      ];
      // Sans permission sensible : son accès au salon est son seul pouvoir.
      for (const saved of snapshot.roles) saved.permissions = String(SendMessages);
      roles.delete('admin');
      channels.delete('txt');
      roles.set('bot', role('bot', 'Bot', botPosition, true));
      Object.assign(guild.members.me ?? {}, {
        permissions: new PermissionsBitField([SendMessages, ViewChannel]),
        roles: { highest: roles.get('bot') },
      });
      const { limited } = await restoreSnapshot(guild, snapshot);
      const options = createChannel.mock.calls[0]?.[0] as unknown as {
        permissionOverwrites: { id: string; allow: bigint; deny: bigint }[];
      };
      return { limited, overwrites: options.permissionOverwrites };
    };

    const placed = await restore(4);
    expect(placed.limited).toEqual([]);
    expect(placed.overwrites).toContainEqual(
      expect.objectContaining({ id: 'new-Admin', allow: ViewChannel }),
    );

    // Admin arrive sous Modo, qui pourrait se le donner et lire le salon.
    const low = await restore(1.5);
    expect(low.limited).toEqual(['Admin']);
    expect(low.overwrites).toContainEqual(
      expect.objectContaining({ id: 'new-Admin', allow: 0n, deny: SendMessages }),
    );
    expect(low.overwrites).toContainEqual(
      expect.objectContaining({ id: 'modo', allow: ViewChannel }),
    );
  });

  it("ne se fie pas à un rôle plus bas qui porte le nom d'un rôle supprimé", async () => {
    const { SendMessages, BanMembers, ViewChannel } = PermissionFlagsBits;
    /** Rôles du haut vers le bas : le bot, Admin (supprimé), Staff (refait à la main), Modo, Membre. */
    const restore = async (staffPosition: number) => {
      const { guild, roles, channels, ...calls } = fakeGuild();
      roles.set('staff', role('staff', 'Staff', 3));
      roles.set('admin', role('admin', 'Admin', 4));
      roles.set('bot', role('bot', 'Bot', 5, true));
      await createBackup(guild, 'admin');
      const [backup] = await getBackups(guild.id);
      const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
      const saved = snapshot.channels.find(({ id }) => id === 'txt');
      if (!saved) throw new Error('Salon non sauvegardé');
      saved.overwrites = [
        { id: 'staff', type: OverwriteType.Role, allow: String(ViewChannel), deny: '0' },
      ];
      roles.delete('admin');
      roles.delete('staff');
      channels.delete('txt');
      roles.set('refait', role('refait', 'Staff', staffPosition));
      Object.assign(guild.members.me ?? {}, {
        permissions: new PermissionsBitField([SendMessages, BanMembers, ViewChannel]),
        roles: { highest: roles.get('bot') },
      });
      const { limited } = await restoreSnapshot(guild, snapshot);
      const options = calls.createChannel.mock.calls[0]?.[0] as unknown as {
        permissionOverwrites: { id: string; allow: bigint }[];
      };
      return {
        limited,
        order: calls.setPositions.mock.calls[0]?.[0].map(({ role }) => role),
        access: options.permissionOverwrites,
      };
    };

    const same = await restore(3);
    expect(same.limited).toEqual([]);
    expect(same.access).toEqual([expect.objectContaining({ id: 'refait', allow: ViewChannel })]);

    // Sous Modo, qui peut se le donner : ni accès au salon, ni repère pour placer Admin.
    const low = await restore(0.5);
    expect(low.limited).toEqual(['Staff']);
    expect(low.access).toEqual([expect.objectContaining({ id: 'refait', allow: 0n })]);
    expect(low.order?.slice(-2)).toEqual(['modo', 'new-Admin']);
  });

  it('retient aussi les autres pouvoirs de modération tant que le rôle est mal placé', async () => {
    const { SendMessages, MoveMembers, ViewAuditLog } = PermissionFlagsBits;
    const { guild, roles, createRole, editRole } = fakeGuild();
    roles.set('admin', role('admin', 'Admin', 2.5));
    await createBackup(guild, 'admin');
    const [backup] = await getBackups(guild.id);
    const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
    for (const saved of snapshot.roles) {
      saved.permissions = String(SendMessages | MoveMembers | ViewAuditLog);
    }
    roles.delete('admin');
    roles.set('bot', role('bot', 'Bot', 1.5, true));
    Object.assign(guild.members.me ?? {}, {
      permissions: new PermissionsBitField([SendMessages, MoveMembers, ViewAuditLog]),
      roles: { highest: roles.get('bot') },
    });
    expect((await restoreSnapshot(guild, snapshot)).limited).toEqual(['Admin']);
    expect(createRole.mock.calls[0]?.[0].permissions).toBe(SendMessages);
    expect(editRole).not.toHaveBeenCalled();
  });

  it('continue quand un élément échoue', async () => {
    const { guild, channels, createChannel } = fakeGuild();
    await createBackup(guild, 'admin');
    const [backup] = await getBackups(guild.id);
    channels.clear();
    createChannel.mockRejectedValueOnce(new Error('refus'));
    const snapshot = await getSnapshot(guild.id, backup?.id ?? '');
    expect(await restoreSnapshot(guild, snapshot)).toEqual({
      roles: 0,
      channels: 1,
      failed: 1,
      limited: [],
    });
  });

  it("ne lit pas la sauvegarde d'un autre serveur et ignore les salons temporaires", async () => {
    const { guild } = fakeGuild();
    const [ticketId, voiceId, counterId] = [snowflake(), snowflake(), snowflake()];
    await prisma.counter.create({
      data: { guildId: guild.id, channelId: counterId, type: 'MEMBERS', template: '{nombre}' },
    });
    await prisma.ticket.create({
      data: { guildId: guild.id, number: 1, channelId: ticketId, ownerId: 'x', subject: 'x' },
    });
    await prisma.tempVoice.create({
      data: { guildId: guild.id, channelId: voiceId, ownerId: 'x', hubId: 'x' },
    });
    for (const id of [ticketId, voiceId, counterId]) {
      guild.channels.cache.set(id, { ...guild.channels.cache.get('txt'), id } as never);
    }
    expect((await createBackup(guild, 'admin')).channels).toBe(2);
    const [backup] = await getBackups(guild.id);
    await expect(getSnapshot(snowflake(), backup?.id ?? '')).rejects.toThrow('inconnue');
  });

  it('nomme l’auteur d’une sauvegarde, même parti', async () => {
    const { guild } = fakeGuild();
    const [author, guildId] = [snowflake(), guild.id];
    Object.assign(guild, {
      client: { users: { fetch: () => Promise.resolve({ username: '_zoe_' }) } },
    });
    Object.assign(guild.members, { fetch: () => Promise.resolve(new Collection()) });
    await prisma.backup.createMany({
      data: [
        { guildId, automatic: false, createdBy: author, data: {} },
        { guildId, automatic: true, data: {} },
      ],
    });
    const editReply = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
    await backupCommand.execute({
      ...{ guild, guildId, user: { id: author }, editReply },
      options: { getSubcommand: () => 'list' },
      deferReply: () => Promise.resolve(),
    } as unknown as ChatInputCommandInteraction<'cached'>);
    const text = editReply.mock.calls[0]?.[0].embeds[0]?.data.description;
    expect(text).toContain('👤 **\\_zoe\\_** (parti)');
    expect(text).toContain('🤖 automatique');
    expect(text).not.toContain(author);
  });

  it('sauvegarde une fois par jour, garde les plus récentes et respecte /modules', async () => {
    const { guild } = fakeGuild();
    const client = {
      guilds: { cache: new Collection([[guild.id, guild]]) },
    } as unknown as Client<true>;
    await runAutomaticBackups(client);
    await runAutomaticBackups(client);
    expect(await getBackups(guild.id)).toHaveLength(1);

    await prisma.backup.createMany({
      data: Array.from({ length: MAX_AUTOMATIC }, (_, i) => ({
        guildId: guild.id,
        automatic: true,
        data: {},
        createdAt: new Date(Date.now() - (i + 5) * 86_400_000),
      })),
    });
    const tomorrow = new Date(Date.now() + 25 * 3_600_000);
    await runAutomaticBackups(client, tomorrow);
    expect(await getBackups(guild.id)).toHaveLength(MAX_AUTOMATIC);

    await setModuleEnabled(guild.id, BACKUPS_MODULE, false);
    await prisma.backup.deleteMany({ where: { guildId: guild.id } });
    await runAutomaticBackups(client, tomorrow);
    expect(await getBackups(guild.id)).toHaveLength(0);
  });
});
