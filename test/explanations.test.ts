import {
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { updateGuildConfig } from '../src/core/guild-settings';
import type { Command } from '../src/core/module';
import { prisma } from '../src/database/client';
import { DAY_MS } from '../src/lib/duration';
import { backupsModule } from '../src/modules/backups';
import { restoreSnapshot } from '../src/modules/backups/snapshot';
import { balance } from '../src/modules/economy/commands/balance';
import { inventory } from '../src/modules/economy/commands/inventory';
import { item } from '../src/modules/economy/commands/item';
import { getEntry } from '../src/modules/faq/faq.service';
import { rank } from '../src/modules/levels/commands/rank';
import { sanctions } from '../src/modules/moderation/commands/sanctions';
import { timeout } from '../src/modules/moderation/commands/timeout';
import { report } from '../src/modules/reports/commands/report';
import { guardJoin } from '../src/modules/security/join-guard';
import { suggest } from '../src/modules/suggestions/commands/suggest';
import { ticketComponents } from '../src/modules/tickets/components';
import { claimTicket } from '../src/modules/tickets/ticket.service';
import { avatar } from '../src/modules/utility/commands/avatar';
import { reminder } from '../src/modules/utility/commands/reminder';
import { realGuild } from './discord';
import { snowflake } from './helpers';

vi.mock('../src/modules/backups/snapshot', async (load) => ({
  ...(await load<object>()),
  restoreSnapshot: vi.fn(),
}));

type Click = ButtonInteraction<'cached'>;

describe('compte trop récent', () => {
  async function setup() {
    const guildId = snowflake();
    await updateGuildConfig(guildId, { minAccountAgeDays: 7 });
    const calls: string[] = [];
    const remove = vi.fn(() => Promise.resolve());
    const send = vi.fn((_message: unknown) => {
      calls.push('message');
      return Promise.resolve({ delete: remove });
    });
    const kick = vi.fn(() => Promise.resolve(void calls.push('expulsion')));
    const createdTimestamp = Date.now() - 2 * DAY_MS;
    const join = () =>
      guardJoin({
        id: snowflake(),
        user: { bot: false, createdTimestamp },
        guild: { id: guildId, name: 'Serveur', members: { kick } },
        send,
      } as unknown as GuildMember);
    return { calls, createdTimestamp, join, kick, remove, send };
  }

  it('explique l’expulsion avant qu’elle ait lieu, avec la date de retour', async () => {
    const { calls, createdTimestamp, join, remove, send } = await setup();
    await join();
    expect(calls).toEqual(['message', 'expulsion']);
    expect(remove).not.toHaveBeenCalled();
    const back = Math.floor((createdTimestamp + 7 * DAY_MS) / 1000);
    expect(JSON.stringify(send.mock.calls[0])).toContain(`<t:${back}:f>`);
  });

  it('expulse même sans pouvoir écrire, et retire le message si l’expulsion échoue', async () => {
    const { join, kick, remove, send } = await setup();
    send.mockRejectedValueOnce(new Error('Messages privés fermés'));
    await join();
    expect(kick).toHaveBeenCalledOnce();
    kick.mockRejectedValueOnce(new Error('Missing Permissions'));
    await join();
    expect(remove).toHaveBeenCalledOnce();
  });

  it('n’écrit pas à toute une vague de faux comptes', async () => {
    const { join, kick, send } = await setup();
    for (let i = 0; i < 8; i++) await join();
    expect(kick).toHaveBeenCalledTimes(8);
    expect(send).toHaveBeenCalledTimes(5);
  });
});

describe('tickets', () => {
  const button = (id: string) => {
    const found = ticketComponents.find((component) => component.id === id);
    if (found?.kind !== 'button') throw new Error('Bouton introuvable');
    return (click: unknown) => found.execute(click as Click, []);
  };
  const createTicket = (guildId: string, channelId = snowflake(), ownerId = snowflake()) =>
    prisma.ticket.create({ data: { guildId, channelId, ownerId, number: 1, subject: 'aide' } });

  it('renvoie vers le ticket déjà ouvert avant de montrer le formulaire', async () => {
    const guildId = snowflake();
    const { channelId, ownerId } = await createTicket(guildId);
    const showModal = vi.fn(() => Promise.resolve());
    const click = (channels: string[]) =>
      button('open')({
        guild: { id: guildId, channels: { cache: new Set(channels) }, members: { me: null } },
        user: { id: ownerId },
        showModal,
      });
    await expect(click([channelId])).rejects.toThrow(`<#${channelId}>`);
    expect(showModal).not.toHaveBeenCalled();
    // Salon supprimé pendant que le bot était éteint.
    await click([]);
    expect(showModal).toHaveBeenCalledOnce();
  });

  // Sinon le salon est créé vide : ni message, ni bouton, et le membre ne peut plus en ouvrir.
  it("n'ouvre pas de ticket s'il manque une permission au bot", async () => {
    const showModal = vi.fn(() => Promise.resolve());
    const { All, Flags } = PermissionsBitField;
    const permissions = new PermissionsBitField(All & ~Flags.EmbedLinks & ~Flags.Administrator);
    const click = button('open')({
      guild: { id: snowflake(), channels: { cache: new Set() }, members: { me: { permissions } } },
      user: { id: snowflake() },
      showModal,
    });
    await expect(click).rejects.toThrow('Intégrer des liens');
    expect(showModal).not.toHaveBeenCalled();
  });

  it('dit qui s’occupe du ticket, ou qu’il est fermé', async () => {
    const ticket = await createTicket(snowflake());
    const [first, second] = [snowflake(), snowflake()];
    await claimTicket(ticket, first);
    await expect(claimTicket(ticket, first)).rejects.toThrow("Tu t'occupes déjà");
    await expect(claimTicket(ticket, second)).rejects.toThrow(`<@${first}>`);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { closedAt: new Date() } });
    await expect(claimTicket(ticket, second)).rejects.toThrow('Rouvrir');
  });

  it('prévient, à la fermeture, que la conversation sera perdue sans journal', async () => {
    const close = async (journal: boolean) => {
      const { guild, channel, ownerId } = realGuild();
      await createTicket(guild.id, channel.id, ownerId);
      if (journal) await updateGuildConfig(guild.id, { logsChannel: channel.id });
      const editReply = vi.fn((_message: { content: string }) => Promise.resolve());
      await button('close')({
        guild,
        guildId: guild.id,
        channel,
        user: { id: ownerId },
        deferReply: () => Promise.resolve(),
        editReply,
      });
      return editReply.mock.calls[0]?.[0].content;
    };
    expect(await close(false)).toContain('/config logs');
    expect(await close(true)).toContain('archivée');
  });
});

describe('restauration d’une sauvegarde', () => {
  async function restore({ expired = false } = {}) {
    const guildId = snowflake();
    const { id } = await prisma.backup.create({
      data: { guildId, automatic: true, data: { roles: [], channels: [] } },
    });
    const component = backupsModule.components?.[0];
    if (component?.kind !== 'button') throw new Error('Bouton introuvable');
    const editReply = vi.fn((_text: string) =>
      expired ? Promise.reject(new Error('Invalid Webhook Token')) : Promise.resolve(),
    );
    const send = vi.fn((_text: string) => Promise.resolve({}));
    const run = component.execute(
      {
        guild: { id: guildId, name: 'Serveur' },
        guildId,
        member: { id: snowflake(), send },
        memberPermissions: new PermissionsBitField(PermissionsBitField.All),
        update: () => Promise.resolve(),
        editReply,
      } as unknown as Click,
      [id],
    );
    return { run, editReply, send };
  }

  it('ne laisse pas « en cours » affiché après une erreur', async () => {
    vi.mocked(restoreSnapshot).mockRejectedValueOnce(new Error('réseau'));
    const { run, editReply } = await restore();
    await expect(run).rejects.toThrow('réseau');
    expect(editReply.mock.lastCall?.[0]).toContain('arrêtée avant la fin');
  });

  it('envoie le bilan en privé quand Discord ne permet plus de répondre', async () => {
    const result = { roles: 2, channels: 40, failed: 0, limited: [] };
    vi.mocked(restoreSnapshot).mockResolvedValueOnce(result);
    const { run, send } = await restore({ expired: true });
    await run;
    expect(send.mock.lastCall?.[0]).toContain('40 salons');
  });
});

describe('texte rendu après un refus', () => {
  /** Lance la commande et renvoie sa dernière réponse. */
  async function answer(command: Command, options: Record<string, string>) {
    const editReply = vi.fn((_message: { content: string }) => Promise.resolve());
    const guildId = snowflake();
    await command.execute({
      guild: { id: guildId, channels: { cache: new Map() } },
      guildId,
      channel: null,
      user: { id: snowflake() },
      options: {
        getSubcommand: () => 'create',
        getUser: () => ({ id: snowflake(), bot: false }),
        getString: (name: string) => options[name] ?? null,
      },
      deferReply: () => Promise.resolve(),
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    return {
      content: editReply.mock.lastCall?.[0].content,
      all: JSON.stringify(editReply.mock.lastCall),
    };
  }

  it('/reminder rend le texte quand la durée est mal écrite', async () => {
    const { content, all } = await answer(reminder, { in: 'demain', text: 'Sortir le chien' });
    expect(content).toContain('Je ne comprends pas cette durée');
    expect(content).not.toContain('Attends');
    expect(all).toContain('Sortir le chien');
    expect((await answer(reminder, { in: '2h', text: 'Sortir' })).content).toContain("C'est noté");
  });

  it('/suggest et /report disent combien attendre avant de renvoyer le texte', async () => {
    const text = 'Un salon pour la musique';
    const suggested = await answer(suggest, { text });
    expect(suggested.content).toContain('Attends **1m**');
    expect(suggested.all).toContain(text);
    const reported = await answer(report, { reason: text });
    expect(reported.content).toContain('Attends **30s**');
    expect(reported.all).toContain(text);
  });
});

describe('/timeout sur un membre déjà exclu', () => {
  it.each([true, false])('dit que la nouvelle durée remplace l’ancienne : %s', async (excluded) => {
    const until = new Date(Date.now() + 7 * DAY_MS);
    const editReply = vi.fn((_text: string) => Promise.resolve());
    const member = {
      id: snowflake(),
      user: { bot: true },
      roles: { highest: { comparePositionTo: () => 0 } },
      moderatable: true,
      communicationDisabledUntil: until,
      isCommunicationDisabled: () => excluded,
      timeout: () => Promise.resolve(),
      toString: () => '@zoe',
    };
    await timeout.execute({
      guild: { ownerId: 'proprio' },
      guildId: snowflake(),
      client: { user: { id: 'bot' } },
      user: { id: snowflake(), tag: 'modo' },
      member: { roles: { highest: { comparePositionTo: () => 1 } } },
      options: {
        getMember: () => member,
        getString: (name: string) => (name === 'duration' ? '1h' : null),
      },
      deferReply: () => Promise.resolve(),
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    const text = editReply.mock.lastCall?.[0] ?? '';
    expect(text).toContain('**1h**');
    expect(text.includes(`<t:${Math.floor(until.getTime() / 1000)}:f>`)).toBe(excluded);
  });
});

describe('affichage', () => {
  it.each<[string, Command]>([
    ['/balance', balance],
    ['/inventory', inventory],
    ['/rank', rank],
    ['/sanctions', sanctions],
    ['/avatar', avatar],
  ])('%s garde les tirets bas du pseudo dans son titre', async (_name, command) => {
    const reply = vi.fn((_message: { embeds: { data: { title?: string } }[] }) =>
      Promise.resolve(),
    );
    const user = {
      id: snowflake(),
      username: '_zoe_',
      bot: false,
      displayAvatarURL: () => 'https://exemple.fr/a.png',
    };
    await command.execute({
      guild: { id: snowflake() },
      guildId: snowflake(),
      user,
      options: { getUser: () => user },
      deferReply: () => Promise.resolve(),
      reply,
      editReply: reply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    expect(reply.mock.calls[0]?.[0].embeds[0]?.data.title).toContain('\\_zoe\\_');
  });

  it('/item set montre l’objet tel que les membres le verront', async () => {
    const guildId = snowflake();
    const reply = vi.fn((_message: unknown) => Promise.resolve());
    const set = async (description: string | null) => {
      await item.execute({
        guildId,
        options: {
          getSubcommand: () => 'set',
          getRole: () => null,
          getInteger: (name: string) => (name === 'price' ? 50 : null),
          getString: (name: string) => ({ name: 'Épée', description })[name] ?? null,
        },
        reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return JSON.stringify(reply.mock.lastCall);
    };
    expect(await set('Très tranchante')).toMatch(/Épée.*50 coins.*Très tranchante/);
    // Description oubliée : l'équipe voit tout de suite qu'elle a disparu.
    expect(await set(null)).not.toContain('tranchante');
  });

  it('/faq explique quoi faire quand aucune réponse n’existe', async () => {
    const guildId = snowflake();
    await expect(getEntry(guildId, 'règles')).rejects.toThrow('/faqs create');
    await prisma.faqEntry.create({ data: { guildId, name: 'IP', key: 'ip', content: 'A' } });
    await expect(getEntry(guildId, 'règles')).rejects.toThrow('dans la liste');
  });
});
