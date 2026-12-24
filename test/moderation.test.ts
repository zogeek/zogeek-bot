import {
  DiscordAPIError,
  MessageType,
  type ChatInputCommandInteraction,
  type Client,
  type EmbedBuilder,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { runListener } from '../src/core/events';
import { setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { Scheduler } from '../src/core/scheduler';
import { prisma } from '../src/database/client';
import { SanctionType } from '../src/generated/prisma/client';
import { DAY_MS, parseDuration } from '../src/lib/duration';
import { moderationModule } from '../src/modules/moderation';
import { ban } from '../src/modules/moderation/commands/ban';
import { clear } from '../src/modules/moderation/commands/clear';
import { unban } from '../src/modules/moderation/commands/unban';
import { applySanction, getSanctions } from '../src/modules/moderation/sanction.service';
import { unbanKey, unbanTask } from '../src/modules/moderation/unban.task';
import { snowflake } from './helpers';

const unknownBan = () =>
  new DiscordAPIError({ code: 10026, message: 'Unknown Ban' }, 10026, 404, 'DELETE', '', {});
const findTask = (guildId: string, userId: string) =>
  prisma.scheduledTask.findUnique({
    where: { type_key: { type: unbanTask.type, key: unbanKey(guildId, userId) } },
  });
const newBan = (expiresAt?: Date) => ({
  guildId: snowflake(),
  userId: snowflake(),
  moderatorId: snowflake(),
  type: SanctionType.BAN,
  reason: 'spam',
  expiresAt,
});
const later = () => new Date(Date.now() + DAY_MS);

/** Imite un modérateur de rang 5 qui vise un membre de rang `targetRank`. */
function fakeInteraction(
  options: { targetRank?: number; targetId?: string; bannable?: boolean; duree?: string } = {},
) {
  const { targetRank, targetId = snowflake(), bannable = true, duree = null } = options;
  const role = (position: number) => ({
    highest: {
      position,
      comparePositionTo: (other: { position: number }) => position - other.position,
    },
  });
  const fake = {
    guildId: snowflake(),
    user: { id: snowflake(), tag: 'modo' },
    member: { roles: role(5) },
    client: { user: { id: snowflake() } },
    guild: {
      ownerId: snowflake(),
      bans: {
        create: vi.fn(() => Promise.resolve()),
        remove: vi.fn(() => Promise.resolve()),
      },
    },
    options: {
      getUser: () => ({ id: targetId, username: 'cible' }),
      getMember: () =>
        targetRank === undefined
          ? null
          : {
              id: targetId,
              roles: role(targetRank),
              bannable,
              user: { bot: false },
              guild: { name: 'Serveur' },
              send: () => Promise.reject(new Error('Messages privés fermés')),
            },
      getString: (name: string) => (name === 'duration' ? duree : null),
    },
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
  return {
    fake,
    targetId,
    interaction: fake as unknown as ChatInputCommandInteraction<'cached'>,
  };
}

describe('sanctions', () => {
  it('programme le débannissement, puis l’annule si le bannissement devient définitif', async () => {
    const temporary = newBan(later());
    const { guildId, userId } = temporary;
    await applySanction(temporary);
    expect((await findTask(guildId, userId))?.runAt).toEqual(temporary.expiresAt);

    await applySanction({ ...temporary, expiresAt: undefined });
    expect(await findTask(guildId, userId)).toBeNull();
    expect((await getSanctions(guildId, userId)).total).toBe(2);
  });

  it("n'enregistre rien si Discord refuse, et garde l'ancien débannissement", async () => {
    const temporary = newBan(later());
    const { guildId, userId } = temporary;
    await applySanction(temporary);

    const refused = applySanction({ ...temporary, expiresAt: undefined }, () =>
      Promise.reject(new Error('Missing Permissions')),
    );
    await expect(refused).rejects.toThrow('Missing Permissions');
    expect(await findTask(guildId, userId)).not.toBeNull();
    expect((await getSanctions(guildId, userId)).total).toBe(1);
  });

  it('enregistre la sanction même si Discord met plus de 10 secondes à répondre', async () => {
    const temporary = newBan(later());
    const { guildId, userId } = temporary;
    await applySanction(temporary, () => new Promise((resolve) => setTimeout(resolve, 11_000)));
    expect(await findTask(guildId, userId)).not.toBeNull();
    expect((await getSanctions(guildId, userId)).total).toBe(1);
  }, 20_000);

  it('garde une seule tâche pour des bannissements simultanés', async () => {
    const temporary = newBan(later());
    const { guildId, userId } = temporary;
    await Promise.all(Array.from({ length: 5 }, () => applySanction(temporary)));
    expect(await prisma.scheduledTask.count({ where: { guildId } })).toBe(1);
    expect((await getSanctions(guildId, userId, 3)).sanctions).toHaveLength(3);
  });
});

describe('fin du bannissement temporaire', () => {
  const run = (remove: () => Promise<unknown>) =>
    unbanTask.run(
      { userId: snowflake() },
      {
        client: {
          guilds: { fetch: () => Promise.resolve({ bans: { remove } }) },
        } as unknown as Client<true>,
        guildId: snowflake(),
        attempt: 1,
      },
    );

  it('accepte un membre déjà débanni, mais signale les autres erreurs', async () => {
    await expect(run(() => Promise.reject(unknownBan()))).resolves.toBeUndefined();
    await expect(run(() => Promise.reject(new Error('panne')))).rejects.toThrow('panne');
  });

  it('signale une seule fois au journal un membre que Discord refuse de débannir', async () => {
    const [guildId, userId, logs] = [snowflake(), snowflake(), snowflake()];
    await updateGuildConfig(guildId, { logsChannel: logs });
    const send = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
    let refusal: Error | null = new Error('panne');
    const guild = {
      id: guildId,
      bans: { remove: () => (refusal ? Promise.reject(refusal) : Promise.resolve()) },
      channels: { cache: new Map([[logs, { isSendable: () => true, send }]]) },
    };
    const client = { guilds: { fetch: () => Promise.resolve(guild) } } as unknown as Client<true>;
    const end = (attempt: number) => unbanTask.run({ userId }, { client, guildId, attempt });

    await expect(end(1)).rejects.toThrow('panne');
    expect(send).not.toHaveBeenCalled();
    refusal = new DiscordAPIError({ code: 50013, message: 'refus' }, 50013, 403, 'DELETE', '', {});
    await expect(end(2)).rejects.toThrow('refus');
    await expect(end(3)).rejects.toThrow('refus');
    expect(send).toHaveBeenCalledOnce();
    const { description } = send.mock.calls[0]?.[0].embeds[0]?.data ?? {};
    expect(description).toContain(userId);
    expect(description).toContain('/unban');
    refusal = null;
    await expect(end(4)).resolves.toBeUndefined();
  });

  it('est annulée par un débannissement à la main, même si le module est désactivé', async () => {
    const temporary = newBan(later());
    const { guildId, userId } = temporary;
    await applySanction(temporary);
    await setModuleEnabled(guildId, moderationModule.name, false);
    for (const listener of moderationModule.events ?? []) {
      if (listener.event !== 'guildBanRemove') continue;
      await runListener(moderationModule, listener, [
        { guild: { id: guildId }, user: { id: userId } },
      ]);
    }
    expect(await findTask(guildId, userId)).toBeNull();
  });

  it('débannit à échéance par le planificateur', async () => {
    const expired = newBan(new Date(Date.now() - 1000));
    await applySanction(expired);
    // Type propre à ce test : ne pas exécuter les tâches des autres fichiers de test.
    const type = `test.${expired.guildId}`;
    await prisma.scheduledTask.updateMany({ where: { guildId: expired.guildId }, data: { type } });
    const remove = vi.fn(() => Promise.resolve());
    const client = {
      guilds: { fetch: () => Promise.resolve({ bans: { remove } }) },
    } as unknown as Client<true>;

    await new Scheduler(client, new Map([[type, unbanTask]]), []).runDueTasks();
    expect(remove).toHaveBeenCalledWith(expired.userId, expect.any(String));
    expect(await prisma.scheduledTask.count({ where: { type } })).toBe(0);
  });
});

describe('réponses de modération', () => {
  it('écrit le nom exact du membre banni, même avec des tirets bas', async () => {
    const { fake, targetId, interaction } = fakeInteraction();
    fake.options.getUser = () => ({ id: targetId, username: '_cible_' });
    await ban.execute(interaction);
    expect(fake.editReply).toHaveBeenCalledWith(expect.stringContaining('**\\_cible\\_**'));
  });

  it('/clear explique pourquoi des messages restent', async () => {
    const run = async (deletable: number, user: { id: string; username: string } | null = null) => {
      const messages = new Map(
        [1, 2, 3].map((id) => [id, { id, pinned: false, author: { id: 'a' } }]),
      );
      const editReply = vi.fn((_text: string) => Promise.resolve());
      await clear.execute({
        guildId: snowflake(),
        channel: {
          id: snowflake(),
          messages: { fetch: () => Promise.resolve(messages) },
          bulkDelete: () => Promise.resolve({ size: deletable }),
        },
        options: { getInteger: () => 3, getUser: () => user },
        deferReply: () => Promise.resolve(),
        editReply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return editReply.mock.calls[0]?.[0];
    };
    expect(await run(3)).not.toContain('14 jours');
    expect(await run(1)).toMatch(/^🧹 1 message supprimé\.[^]*2 messages ont plus de 14 jours/);
    expect(await run(0)).toMatch(/Rien de supprimé : 3 messages ont plus de 14 jours/);
    // Le salon n'est pas vide : c'est ce membre qui n'y a rien écrit.
    const absent = await run(0, { id: 'b', username: '_lou_' });
    expect(absent).toContain('aucun message de **\\_lou\\_** parmi les 100 derniers');
  });

  it("/clear laisse le premier message d'un fil, que Discord refuse de supprimer", async () => {
    const message = (id: string, type: MessageType) => ({
      id,
      type,
      pinned: false,
      author: { id: 'a' },
    });
    const messages = new Map(
      [message('2', MessageType.Default), message('1', MessageType.ThreadStarterMessage)].map(
        (item) => [item.id, item],
      ),
    );
    const bulkDelete = vi.fn((list: { id: string }[]) => Promise.resolve({ size: list.length }));
    await clear.execute({
      guildId: snowflake(),
      channel: {
        id: snowflake(),
        messages: { fetch: () => Promise.resolve(messages) },
        bulkDelete,
      },
      options: { getInteger: () => 10, getUser: () => null },
      deferReply: () => Promise.resolve(),
      editReply: () => Promise.resolve(),
    } as unknown as ChatInputCommandInteraction<'cached'>);
    expect(bulkDelete.mock.calls[0]?.[0].map(({ id }) => id)).toEqual(['2']);
  });
});

describe('/clear dans un salon avec un message collant', () => {
  const setup = async (members: number) => {
    const [guildId, channelId, sticky] = [snowflake(), snowflake(), snowflake()];
    await prisma.stickyMessage.create({
      data: { guildId, channelId, content: 'Règles', createdBy: snowflake(), messageId: sticky },
    });
    const posts = Array.from({ length: members }, snowflake);
    // Du plus récent au plus ancien, comme Discord : le message collant est en bas du salon.
    const all = [sticky, ...posts].map((id) => ({ id, pinned: false, author: { id: 'a' } }));
    const run = async (count: number) => {
      const bulkDelete = vi.fn((list: { id: string }[]) => Promise.resolve({ size: list.length }));
      const editReply = vi.fn((_text: string) => Promise.resolve());
      await clear.execute({
        guildId,
        channel: {
          id: channelId,
          messages: {
            fetch: ({ limit }: { limit: number }) =>
              limit > 100
                ? Promise.reject(new Error('limite de Discord'))
                : Promise.resolve(new Map(all.slice(0, limit).map((item) => [item.id, item]))),
          },
          bulkDelete,
        },
        options: { getInteger: () => count, getUser: () => null },
        deferReply: () => Promise.resolve(),
        editReply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return {
        deleted: bulkDelete.mock.calls[0]?.[0].map(({ id }) => id),
        reply: editReply.mock.calls[0]?.[0],
      };
    };
    return { guildId, sticky, posts, run };
  };

  it('le garde et supprime le nombre de messages demandé', async () => {
    const { posts, run } = await setup(3);
    const { deleted, reply } = await run(1);
    expect(deleted).toEqual(posts.slice(0, 1));
    expect(reply).toContain('message collant');
    expect((await run(100)).deleted).toEqual(posts);
  });

  it("dit comment le retirer s'il ne reste que lui", async () => {
    const { run } = await setup(0);
    await expect(run(5)).rejects.toThrow('/sticky remove');
  });

  it('le traite comme un autre si le module est désactivé : il ne reviendra pas', async () => {
    const { guildId, sticky, run } = await setup(1);
    await setModuleEnabled(guildId, 'sticky', false);
    expect((await run(1)).deleted).toEqual([sticky]);
  });
});

describe('/ban et /unban', () => {
  it('bannit un membre de rang inférieur ou un utilisateur absent du serveur', async () => {
    for (const targetRank of [4, undefined]) {
      const { fake, targetId, interaction } = fakeInteraction({ targetRank, duree: '7j' });
      await ban.execute(interaction);
      expect(fake.guild.bans.create).toHaveBeenCalledWith(targetId, {
        reason: expect.any(String) as string,
      });
      expect(await findTask(fake.guildId, targetId)).not.toBeNull();
    }
  });

  it('refuse un rang égal ou supérieur, un rôle trop haut pour le bot et une durée invalide', async () => {
    for (const options of [
      { targetRank: 5 },
      { targetRank: 6 },
      { targetRank: 4, bannable: false },
      { targetRank: 4, duree: 'demain' },
      { targetRank: 4, duree: '5s' },
      { targetRank: 4, duree: '366j' },
    ]) {
      const { fake, targetId, interaction } = fakeInteraction(options);
      await expect(ban.execute(interaction)).rejects.toThrow(UserError);
      expect(fake.guild.bans.create).not.toHaveBeenCalled();
      expect((await getSanctions(fake.guildId, targetId)).total).toBe(0);
    }
  });

  it('refuse de viser soi-même, le bot ou le propriétaire', async () => {
    for (const pick of ['user', 'bot', 'owner'] as const) {
      const { fake, interaction } = fakeInteraction();
      const id = { user: fake.user.id, bot: fake.client.user.id, owner: fake.guild.ownerId }[pick];
      fake.options.getUser = () => ({ id, username: 'cible' });
      await expect(ban.execute(interaction)).rejects.toThrow(UserError);
      expect(fake.guild.bans.create).not.toHaveBeenCalled();
    }
  });

  it("explique qu'un utilisateur n'est pas banni, sans remplir l'historique", async () => {
    const { fake, targetId, interaction } = fakeInteraction();
    fake.guild.bans.remove.mockRejectedValueOnce(unknownBan());
    await expect(unban.execute(interaction)).rejects.toThrow("n'est pas banni");
    expect((await getSanctions(fake.guildId, targetId)).total).toBe(0);
  });
});

describe('parseDuration', () => {
  it('lit les durées et refuse le reste', () => {
    expect(parseDuration('30m')).toBe(30 * 60_000);
    expect(parseDuration('1j 12H')).toBe(1.5 * DAY_MS);
    expect(parseDuration('7d')).toBe(7 * DAY_MS);
    for (const text of ['', '10', 'h', '-5m', '1.5h', '2 semaines']) {
      expect(parseDuration(text)).toBeNull();
    }
  });
});
