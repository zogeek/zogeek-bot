import {
  ChannelType,
  Collection,
  DiscordAPIError,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type APIEmbed,
  type ChatInputCommandInteraction,
  type Client,
  type Message,
  type ModalSubmitInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { stickyModule } from '../src/modules/sticky';
import { sticky } from '../src/modules/sticky/commands/sticky';
import { stickyFormSubmit } from '../src/modules/sticky/form';
import { forgetChannel, noteMessage, refreshBuried } from '../src/modules/sticky/publish';
import {
  MAX_STICKIES,
  getSticky,
  hasSticky,
  moveDown,
  removeSticky,
  saveSticky,
} from '../src/modules/sticky/sticky.service';
import { race, snowflake } from './helpers';

const ALL = new PermissionsBitField(PermissionsBitField.All);
const apiError = (code: RESTJSONErrorCodes, status = 403) =>
  new DiscordAPIError({ code, message: 'refus' }, code, status, 'POST', '', {});

/** Salon dont on suit les messages présents, dans l'ordre. */
function fakeRoom() {
  const messages: string[] = [];
  const actions = {
    send: vi.fn((_content: string) => {
      const id = snowflake();
      messages.push(id);
      return Promise.resolve(id);
    }),
    remove: vi.fn((id: string) => {
      const index = messages.indexOf(id);
      if (index >= 0) messages.splice(index, 1);
      return Promise.resolve(true);
    }),
  };
  return { messages, actions, last: () => messages.at(-1) ?? null };
}

const data = (guildId = snowflake(), channelId = snowflake()) => ({
  guildId,
  channelId,
  content: 'Une seule annonce par jour.',
  createdBy: snowflake(),
});

describe('messages collants : accès simultanés', () => {
  it('ne publie qu’un message par salon', async () => {
    const [room, row] = [fakeRoom(), data()];
    expect(await race(6, () => saveSticky(row, 0, room.actions))).toBe(1);
    expect(room.messages).toEqual([(await getSticky(row.channelId))?.messageId]);
  });

  it('ne dépasse pas la limite du serveur', async () => {
    const guildId = snowflake();
    await prisma.stickyMessage.createMany({
      data: Array.from({ length: MAX_STICKIES - 2 }, () => ({
        ...data(guildId),
        messageId: snowflake(),
      })),
    });
    expect(await race(6, () => saveSticky(data(guildId), 0, fakeRoom().actions))).toBe(2);
    expect(await prisma.stickyMessage.count({ where: { guildId } })).toBe(MAX_STICKIES);
  });

  it('ne garde qu’une modification faite à partir du même texte', async () => {
    const [room, row] = [fakeRoom(), data()];
    await saveSticky(row, 0, room.actions);
    const edit = () => saveSticky({ ...row, content: snowflake() }, 1, room.actions);
    expect(await race(5, edit)).toBe(1);
    expect((await getSticky(row.channelId))?.version).toBe(2);
    expect(room.messages).toHaveLength(1);
  });

  it('ne redescend qu’une fois', async () => {
    const [room, row] = [fakeRoom(), data()];
    await saveSticky(row, 0, room.actions);
    room.messages.push('message');
    const moves = await Promise.all(
      Array.from({ length: 5 }, () => moveDown(row.channelId, room.last, room.actions)),
    );
    expect(moves.filter(Boolean)).toHaveLength(1);
    expect(room.messages).toEqual(['message', (await getSticky(row.channelId))?.messageId]);
  });

  it('ne laisse aucun exemplaire s’il est retiré pendant qu’il redescend', async () => {
    for (let round = 0; round < 5; round++) {
      const [room, row] = [fakeRoom(), data()];
      await saveSticky(row, 0, room.actions);
      room.messages.push('message');
      await Promise.all([
        moveDown(row.channelId, room.last, room.actions),
        removeSticky(row.guildId, row.channelId, room.actions.remove),
      ]);
      expect(room.messages).toEqual(['message']);
      expect(await hasSticky(row.guildId, row.channelId)).toBe(false);
    }
  });
});

describe('messages collants : pannes', () => {
  it('garde l’ancien message si Discord refuse le nouveau', async () => {
    const [room, row] = [fakeRoom(), data()];
    const { messageId } = await saveSticky(row, 0, room.actions);
    room.messages.push('message');
    room.actions.send.mockRejectedValueOnce(new Error('panne'));
    await expect(moveDown(row.channelId, room.last, room.actions)).rejects.toThrow('panne');
    expect(room.messages).toEqual([messageId, 'message']);
    expect(await moveDown(row.channelId, room.last, room.actions)).toBe(true);
    expect(room.messages).toHaveLength(2);
  });

  it('ne laisse pas deux exemplaires si l’ancien ne peut pas être supprimé', async () => {
    const [room, row] = [fakeRoom(), data()];
    const { messageId } = await saveSticky(row, 0, room.actions);
    room.messages.push('message');
    room.actions.remove.mockRejectedValueOnce(new Error('panne'));
    await expect(moveDown(row.channelId, room.last, room.actions)).rejects.toThrow('panne');
    expect(room.messages).toEqual([messageId, 'message']);
    expect((await getSticky(row.channelId))?.messageId).toBe(messageId);
  });

  it('ne retire rien si Discord est en panne, ni depuis un autre serveur', async () => {
    const [room, row] = [fakeRoom(), data()];
    await saveSticky(row, 0, room.actions);
    const fail = () => Promise.reject(new Error('panne'));
    await expect(removeSticky(row.guildId, row.channelId, fail)).rejects.toThrow('panne');
    await expect(removeSticky(snowflake(), row.channelId, room.actions.remove)).rejects.toThrow(
      "n'a pas de message collant",
    );
    expect(await hasSticky(row.guildId, row.channelId)).toBe(true);
    expect(room.messages).toHaveLength(1);
  });
});

function fakeServer() {
  const [guildId, botId] = [snowflake(), snowflake()];
  const room = fakeRoom();
  const journal = { id: snowflake(), isSendable: () => true, send: vi.fn(() => Promise.resolve()) };
  const channels = new Collection<string, unknown>([[journal.id, journal]]);
  const member = {
    permissions: ALL,
    isCommunicationDisabled: vi.fn(() => false),
  };
  const me = { permissions: ALL };
  const guild = {
    id: guildId,
    available: true,
    members: { me },
    channels: {
      cache: channels,
      fetch: (id: string) => Promise.resolve(channels.get(id) ?? null),
    },
  };
  const [botPermissions, memberPermissions] = [vi.fn(() => ALL), vi.fn(() => ALL)];
  const channel = {
    id: snowflake(),
    guildId,
    guild,
    type: ChannelType.GuildText,
    get lastMessageId() {
      return room.last();
    },
    isThread: () => false,
    isTextBased: () => true,
    isDMBased: () => false,
    permissionsFor: (who: unknown) => (who === me ? botPermissions() : memberPermissions()),
    send: vi.fn(async (message: { embeds: { data: { description?: string } }[] }) => ({
      id: await room.actions.send(message.embeds[0]?.data.description ?? ''),
    })),
    messages: { delete: vi.fn((id: string) => room.actions.remove(id)) },
    toString: () => '<#salon>',
  };
  channels.set(channel.id, channel);
  const client = { channels: { cache: channels }, user: { id: botId } } as unknown as Client<true>;

  const receive = (author: { id?: string; bot?: boolean; webhookId?: string } = {}) => {
    room.messages.push(snowflake());
    return noteMessage({
      inGuild: () => true,
      guildId,
      channelId: channel.id,
      client,
      author: { id: author.id ?? snowflake(), bot: author.bot ?? false },
      webhookId: author.webhookId ?? null,
    } as unknown as Message);
  };
  const run = async (subcommand: string, here: unknown = channel) => {
    const showModal = vi.fn((_modal: { toJSON(): { custom_id: string } }) => Promise.resolve());
    const editReply = vi.fn((_message: unknown) => Promise.resolve());
    await sticky.execute({
      guild,
      guildId,
      member,
      channel: here,
      options: { getSubcommand: () => subcommand, getChannel: () => null },
      showModal,
      deferReply: () => Promise.resolve(),
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    return {
      form: showModal.mock.calls[0]?.[0].toJSON().custom_id,
      reply: JSON.stringify(editReply.mock.calls[0]?.[0] ?? ''),
    };
  };
  const submit = async (content: string, version: number, channelId = channel.id) => {
    const editReply = vi.fn((_message: unknown) => Promise.resolve());
    if (stickyFormSubmit.kind !== 'modal') throw new Error('formulaire attendu');
    await stickyFormSubmit.execute(
      {
        guild,
        guildId,
        member,
        user: { id: snowflake() },
        fields: { getTextInputValue: () => content },
        deferReply: () => Promise.resolve(),
        editReply,
      } as unknown as ModalSubmitInteraction<'cached'>,
      [channelId, String(version)],
    );
    return JSON.stringify(editReply.mock.calls[0]?.[0]);
  };
  return {
    guildId,
    botId,
    guild,
    channels,
    channel,
    client,
    journal,
    member,
    room,
    botPermissions,
    memberPermissions,
    receive,
    run,
    submit,
  };
}

/** Un administrateur a toutes les permissions : le retirer aussi. */
const without = (...denied: bigint[]) =>
  new PermissionsBitField(ALL.bitfield).remove(PermissionFlagsBits.Administrator, ...denied);

describe('messages collants : passage régulier', () => {
  it('redescend une seule fois après plusieurs messages, sans notifier', async () => {
    const { client, channel, room, botId, receive, submit } = fakeServer();
    await submit('Bonjour @everyone', 0);
    await receive();
    await receive();
    await refreshBuried(client);
    expect(channel.send).toHaveBeenCalledTimes(2);
    expect(channel.send.mock.lastCall?.[0]).toMatchObject({
      allowedMentions: { parse: [] },
      flags: 4096,
    });
    expect(room.last()).toBe((await getSticky(channel.id))?.messageId);

    // Le message collant, reçu à son tour, ne doit pas se republier lui-même.
    room.messages.pop();
    const { messageId } = (await getSticky(channel.id)) ?? {};
    await receive({ id: botId, bot: true });
    room.messages.splice(-1, 1, messageId ?? '');
    await refreshBuried(client);
    expect(channel.send).toHaveBeenCalledTimes(2);
  });

  it('ignore les autres bots et les webhooks, mais pas les autres messages du bot', async () => {
    const { client, channel, botId, receive, submit } = fakeServer();
    await submit('Règles', 0);
    await receive({ bot: true });
    await receive({ webhookId: snowflake() });
    await refreshBuried(client);
    expect(channel.send).toHaveBeenCalledTimes(1);
    await receive({ id: botId, bot: true });
    await refreshBuried(client);
    expect(channel.send).toHaveBeenCalledTimes(2);
  });

  it('signale une seule fois un salon bloqué, puis reprend', async () => {
    const server = fakeServer();
    const { client, channel, guildId, journal, receive, submit, botPermissions } = server;
    await updateGuildConfig(guildId, { logsChannel: journal.id });
    await submit('Règles', 0);
    botPermissions.mockReturnValue(without(PermissionFlagsBits.SendMessages));
    for (let i = 0; i < 2; i++) {
      await receive();
      await refreshBuried(client);
    }
    expect(journal.send).toHaveBeenCalledTimes(1);
    expect(channel.send).toHaveBeenCalledTimes(1);
    botPermissions.mockReturnValue(ALL);
    await receive();
    await refreshBuried(client);
    expect(channel.send).toHaveBeenCalledTimes(2);
  });

  it('continue pour les autres salons quand l’un est en panne', async () => {
    const [broken, fine] = [fakeServer(), fakeServer()];
    for (const { submit, receive } of [broken, fine]) {
      await submit('Règles', 0);
      await receive();
    }
    broken.channel.send.mockRejectedValueOnce(new Error('panne'));
    const all = broken.channels.concat(fine.channels);
    await refreshBuried({ channels: { cache: all } } as unknown as Client<true>);
    expect(fine.channel.send).toHaveBeenCalledTimes(2);
    expect(await getSticky(broken.channel.id)).not.toBeNull();
  });

  it('est oublié avec son salon', async () => {
    const { guildId, channel, submit } = fakeServer();
    await submit('Règles', 0);
    await forgetChannel(guildId, channel.id);
    expect(await getSticky(channel.id)).toBeNull();
    expect(await hasSticky(guildId, channel.id)).toBe(false);
    const events = stickyModule.events ?? [];
    expect(events.find(({ event }) => event === 'channelDelete')?.evenIfDisabled).toBe(true);
  });
});

describe('/sticky', () => {
  it('va de la création au retrait', async () => {
    const { channel, room, run, submit } = fakeServer();
    expect((await run('set')).form).toBe(`sticky:set:${channel.id}:0`);
    expect(await submit('Règles du salon', 0)).toContain('publié dans');
    expect((await run('set')).form).toBe(`sticky:set:${channel.id}:1`);
    // Deux formulaires ouverts en même temps : le second rend son texte au membre.
    await submit('Version A', 1);
    const late = await submit('Version B', 1);
    expect(late).toContain("Quelqu'un d'autre");
    expect(late).toContain('Version B');
    expect((await run('list')).reply).toContain('Version A');
    expect((await run('remove')).reply).toContain('retiré');
    expect(room.messages).toEqual([]);
    await expect(run('remove')).rejects.toThrow("n'a pas de message collant");
  });

  it('vérifie les droits dans le salon visé, aussi à l’envoi du formulaire', async () => {
    const { member, memberPermissions, channel, run, submit } = fakeServer();
    memberPermissions.mockReturnValue(without(PermissionFlagsBits.ManageMessages));
    await expect(run('set')).rejects.toThrow('Gérer les messages');
    expect(await submit('Texte', 0)).toContain('Gérer les messages');
    memberPermissions.mockReturnValue(without());
    member.permissions = without();
    member.isCommunicationDisabled.mockReturnValue(true);
    expect(await submit('Texte', 0)).toContain('exclu temporairement');
    expect(channel.send).not.toHaveBeenCalled();
  });

  it('refuse un fil, et un salon où le bot ne peut pas écrire', async () => {
    const { botPermissions, run } = fakeServer();
    await expect(run('set', { type: ChannelType.PublicThread })).rejects.toThrow('salon de texte');
    botPermissions.mockReturnValue(without(PermissionFlagsBits.EmbedLinks));
    await expect(run('set')).rejects.toThrow('Intégrer des liens');
  });

  it('ne montre pas le texte d’un salon que le membre ne voit pas', async () => {
    const { memberPermissions, run, submit } = fakeServer();
    await submit('Code secret', 0);
    memberPermissions.mockReturnValue(without(PermissionFlagsBits.ViewChannel));
    const { reply } = await run('list');
    expect(reply).not.toContain('secret');
    expect(reply).toContain('que tu ne vois pas');
  });

  it('affiche toute la liste même si le bot a perdu l’accès à chaque salon', async () => {
    const { guildId, channels, channel, botPermissions, run } = fakeServer();
    const ids = Array.from({ length: MAX_STICKIES }, () => snowflake());
    for (const id of ids) channels.set(id, { ...channel, id, toString: () => `<#${id}>` });
    await prisma.stickyMessage.createMany({
      data: ids.map((channelId) => ({
        ...{ guildId, channelId, content: 'é'.repeat(1500) },
        ...{ createdBy: snowflake(), messageId: snowflake() },
      })),
    });
    botPermissions.mockReturnValue(new PermissionsBitField());
    const { embeds } = JSON.parse((await run('list')).reply) as { embeds: APIEmbed[] };
    const { description = '', fields = [] } = embeds[0] ?? {};
    for (const id of ids) expect(description).toContain(`⚠️ <#${id}>`);
    expect(description.length).toBeLessThanOrEqual(4096);
    expect(fields[0]?.value).toContain('Intégrer des liens');
    expect(fields[0]?.value).toContain('et 17 autres');
    expect(fields[0]?.value.length).toBeLessThanOrEqual(1024);
  });

  it('oublie les salons disparus, sauf pendant une panne de Discord', async () => {
    const { guild, channels, channel, run, submit } = fakeServer();
    await submit('Règles', 0);
    channels.delete(channel.id);
    guild.available = false;
    await run('list');
    expect(await getSticky(channel.id)).not.toBeNull();
    guild.available = true;
    expect((await run('list')).reply).toContain('Aucun pour le moment');
  });

  it('arrête le message même si le bot n’a plus accès au salon', async () => {
    const { channel, run, submit } = fakeServer();
    await submit('Règles', 0);
    channel.messages.delete.mockRejectedValueOnce(apiError(RESTJSONErrorCodes.MissingAccess));
    expect((await run('remove')).reply).toContain('à la main');
    expect(await getSticky(channel.id)).toBeNull();
  });
});
