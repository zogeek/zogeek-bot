import {
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type GuildMember,
  type ModalSubmitInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { getGuildSettings } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { ticket as ticketCommand } from '../src/modules/tickets/commands/ticket';
import { ticketComponents } from '../src/modules/tickets/components';
import { createTicketChannel, setParticipantsAccess } from '../src/modules/tickets/ticket.channel';
import {
  MAX_TICKETS_PER_DAY,
  claimTicket,
  closeTicket,
  forgetChannel,
  openTicket,
  reopenTicket,
} from '../src/modules/tickets/ticket.service';
import { realGuild } from './discord';
import { race, snowflake } from './helpers';

function setup() {
  const guildId = snowflake();
  const deleted = vi.fn(() => Promise.resolve());
  const createChannel = vi.fn((_number: number) =>
    Promise.resolve({ id: snowflake(), delete: deleted }),
  );
  const open = (ownerId: string, channelExists = true) =>
    openTicket({
      guildId,
      ownerId,
      subject: 'aide',
      channelExists: () => channelExists,
      createChannel,
    });
  return { guildId, open, createChannel, deleted };
}

describe('tickets', () => {
  it("n'ouvre qu'un ticket par membre, même en cliquant plusieurs fois", async () => {
    const { open, createChannel } = setup();
    const ownerId = snowflake();
    expect(await race(8, () => open(ownerId))).toBe(1);
    expect(createChannel).toHaveBeenCalledOnce();
  });

  it('numérote sans doublon des ouvertures simultanées', async () => {
    const { open } = setup();
    const tickets = await Promise.all(Array.from({ length: 6 }, () => open(snowflake())));
    expect(tickets.map((ticket) => ticket.number).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('laisse rouvrir un ticket quand le salon a disparu', async () => {
    const { open } = setup();
    const [a, b] = [snowflake(), snowflake()];
    await open(a);
    expect((await open(a, false)).number).toBe(2);

    const ticket = await open(b);
    await forgetChannel(ticket.channelId);
    expect((await open(b)).number).toBe(4);
  });

  it('limite les tickets ouverts puis refermés à la chaîne', async () => {
    const { open, createChannel } = setup();
    const ownerId = snowflake();
    const openAndClose = async () =>
      closeTicket(await open(ownerId), ownerId, () => Promise.resolve());
    for (let i = 0; i < MAX_TICKETS_PER_DAY; i++) await openAndClose();
    await expect(openAndClose()).rejects.toThrow(UserError);
    expect(createChannel).toHaveBeenCalledTimes(MAX_TICKETS_PER_DAY);

    // Les autres membres ne sont pas concernés, ni ce membre le lendemain.
    await open(snowflake());
    await prisma.ticket.updateMany({
      where: { ownerId },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    await open(ownerId);
  });

  it("supprime le salon si l'enregistrement échoue", async () => {
    const { open, createChannel, deleted } = setup();
    const { channelId } = await open(snowflake());
    createChannel.mockResolvedValueOnce({ id: channelId, delete: deleted });
    await expect(open(snowflake())).rejects.toThrow();
    expect(deleted).toHaveBeenCalledOnce();
  });

  it("n'enregistre pas un ticket dont le premier message n'a pas pu partir", async () => {
    const { guild, channel } = realGuild();
    const [send, remove] = [vi.fn(), vi.fn(() => Promise.resolve(channel))];
    channel.send = send;
    channel.delete = remove;
    guild.channels.create = () => Promise.resolve(channel);
    const create = ticketComponents.find(({ id }) => id === 'create');
    if (create?.kind !== 'modal') throw new Error('Formulaire attendu');
    const user = {
      id: snowflake(),
      tag: 'zoe',
      displayAvatarURL: () => 'https://exemple.fr/a.png',
    };
    const editReply = vi.fn((_text: string) => Promise.resolve());
    const submit = async () =>
      create.execute(
        {
          guild,
          member: {
            id: user.id,
            user,
            displayName: 'zoe',
            displayAvatarURL: user.displayAvatarURL,
          },
          fields: { getTextInputValue: () => 'aide' },
          deferReply: () => Promise.resolve(),
          editReply,
        } as unknown as ModalSubmitInteraction<'cached'>,
        [],
      );

    send.mockRejectedValueOnce(new Error('Discord en panne'));
    await expect(submit()).rejects.toThrow('Discord en panne');
    // Sinon l'équipe ne saurait rien, et le membre lirait « Tu as déjà un ticket ouvert ».
    expect(remove).toHaveBeenCalledOnce();
    expect(await prisma.ticket.count({ where: { guildId: guild.id } })).toBe(0);
    await submit();
    expect(editReply.mock.lastCall?.[0]).toContain(channel.id);
    expect(await prisma.ticket.count({ where: { guildId: guild.id } })).toBe(1);
  });

  it('ferme, prend en charge et rouvre une seule fois', async () => {
    const { open } = setup();
    const ticket = await open(snowflake());
    const ok = () => Promise.resolve();
    expect(await race(5, () => claimTicket(ticket, snowflake()))).toBe(1);

    await expect(
      closeTicket(ticket, 'x', () => Promise.reject(new Error('Discord'))),
    ).rejects.toThrow('Discord');
    expect(await race(5, () => closeTicket(ticket, 'x', ok))).toBe(1);
    await expect(claimTicket(ticket, 'y')).rejects.toThrow(UserError);
    expect(await race(5, () => reopenTicket(ticket, ok))).toBe(1);
    expect(await prisma.ticket.findUnique({ where: { id: ticket.id } })).toMatchObject({
      closedAt: null,
      closedBy: null,
    });
  });

  it("montre le ticket à l'équipe, même sans rôle choisi ou si ce rôle est supprimé", async () => {
    const { guild } = realGuild();
    const add = (permissions: bigint, managed = false) => {
      const id = snowflake();
      (guild.roles as unknown as { _add(data: unknown): unknown })._add({
        id,
        name: 'rôle',
        permissions: String(permissions),
        position: 1,
        colors: {},
        managed,
      });
      return id;
    };
    const team = add(PermissionFlagsBits.ManageChannels);
    const support = add(0n);
    const bot = add(PermissionFlagsBits.ManageChannels, true);
    const create = vi.fn((_options: unknown) => Promise.resolve({}));
    guild.channels.create = create as unknown as typeof guild.channels.create;
    const { config } = await getGuildSettings(guild.id);
    const owner = { id: snowflake(), user: { tag: 'membre' } } as GuildMember;
    const allowed = async (ticketRole: string | null) => {
      await createTicketChannel(guild, owner, { ...config, ticketRole }, 1);
      const { permissionOverwrites } = create.mock.lastCall?.[0] as {
        permissionOverwrites: { id: string; allow?: bigint[] }[];
      };
      const ids = permissionOverwrites
        .filter(({ allow }) => allow?.includes(PermissionFlagsBits.ViewChannel))
        .map(({ id }) => id);
      return [team, support, bot, guild.id].filter((id) => ids.includes(id));
    };
    expect(await allowed(null)).toEqual([team]);
    expect(await allowed(snowflake())).toEqual([team]);
    expect(await allowed(support)).toEqual([support]);
  });

  // Après un redémarrage, le cache de discord.js ne contient presque aucun membre.
  it("cache le ticket d'un membre absent du cache, par exemple parti du serveur", async () => {
    const { channel, ownerId, put } = realGuild();
    await setParticipantsAccess(channel, false, ownerId);
    expect(put).toHaveBeenCalledOnce();
    expect(put.mock.calls[0]?.[0]).toContain(ownerId);
    expect(put.mock.calls[0]?.[1]).toMatchObject({ body: { type: OverwriteType.Member } });
  });

  // Une interdiction personnelle passe avant le rôle : elle cacherait aussi le ticket à l'équipe.
  it("retire l'accès des participants sans l'interdire, pour que l'équipe garde le sien", async () => {
    const { channel, ownerId, put } = realGuild();
    const blocked = snowflake();
    (channel.permissionOverwrites as unknown as { _add(data: unknown): unknown })._add({
      id: blocked,
      type: OverwriteType.Member,
      allow: '0',
      deny: String(PermissionFlagsBits.ViewChannel),
    });
    await setParticipantsAccess(channel, false, ownerId);
    // L'interdiction posée à la main reste.
    expect(put).toHaveBeenCalledOnce();
    expect(put.mock.calls[0]?.[0]).toContain(ownerId);
    const { body } = put.mock.calls[0]?.[1] as { body: Record<'allow' | 'deny', unknown> };
    for (const bits of [body.allow, body.deny]) {
      expect(new PermissionsBitField(bits as bigint).has('ViewChannel')).toBe(false);
    }
  });

  it("rouvre le ticket à ses participants, pas à un membre à qui l'accès a été interdit", async () => {
    const { channel, ownerId, put } = realGuild();
    const { ViewChannel, SendMessages, ReadMessageHistory } = PermissionFlagsBits;
    const [guest, blocked, removed] = [snowflake(), snowflake(), snowflake()];
    const set = (id: string, allow: bigint, deny: bigint) =>
      (
        channel.permissionOverwrites as unknown as {
          _add(data: unknown): unknown;
        }
      )._add({ id, type: OverwriteType.Member, allow: String(allow), deny: String(deny) });
    set(ownerId, SendMessages | ReadMessageHistory, ViewChannel);
    set(guest, SendMessages | ReadMessageHistory, 0n);
    set(blocked, 0n, ViewChannel);
    // Ajouté avec /ticket add, puis interdit à la main dans les permissions du salon.
    set(removed, SendMessages | ReadMessageHistory, ViewChannel);

    await setParticipantsAccess(channel, true, ownerId);
    const reopened = put.mock.calls.map(([route]) => route.split('/').at(-1));
    expect(reopened).toEqual([ownerId, guest]);
  });

  it("ne rend pas l'accès à un membre de l'équipe à qui ce ticket est interdit", async () => {
    const { guild, channel } = realGuild();
    const { ViewChannel, SendMessages } = PermissionFlagsBits;
    const add = (manager: unknown, data: unknown) =>
      (manager as { _add(data: unknown): { id: string } })._add(data);
    const support = snowflake();
    add(guild.roles, { id: support, name: 'Support', permissions: '0', position: 1, colors: {} });
    const setAccess = (id: string, type: OverwriteType, allow: bigint, deny: bigint) =>
      add(channel.permissionOverwrites, { id, type, allow: String(allow), deny: String(deny) });
    setAccess(support, OverwriteType.Role, ViewChannel, 0n);
    const join = (roles: string[]) => {
      const user = { id: snowflake(), username: 'membre', discriminator: '0' };
      return add(guild.members, { user, roles }) as GuildMember;
    };
    const [blocked, helper, guest] = [join([support]), join([support]), join([])];
    setAccess(blocked.id, OverwriteType.Member, 0n, ViewChannel);
    setAccess(helper.id, OverwriteType.Member, ViewChannel | SendMessages, 0n);
    setAccess(guest.id, OverwriteType.Member, ViewChannel | SendMessages, 0n);
    await prisma.ticket.create({
      data: {
        guildId: guild.id,
        channelId: channel.id,
        number: 1,
        ownerId: snowflake(),
        subject: 'aide',
      },
    });
    const removeOverwrite = vi.spyOn(channel.permissionOverwrites, 'delete');
    removeOverwrite.mockResolvedValue(channel);
    const remove = (target: GuildMember) =>
      ticketCommand.execute({
        channel,
        guildId: guild.id,
        client: guild.client,
        member: { permissions: { has: () => true } },
        options: { getSubcommand: () => 'remove', getMember: () => target },
        deferReply: () => Promise.resolve(),
        editReply: () => Promise.resolve(),
      } as unknown as ChatInputCommandInteraction<'cached'>);

    await expect(remove(blocked)).rejects.toThrow("n'a déjà pas accès");
    await expect(remove(helper)).rejects.toThrow('par son rôle');
    expect(removeOverwrite).not.toHaveBeenCalled();
    await remove(guest);
    expect(removeOverwrite).toHaveBeenCalledOnce();
  });
});
