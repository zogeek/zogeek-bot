import {
  Collection,
  PermissionsBitField,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { getGuildSettings } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { SuggestionStatus } from '../src/generated/prisma/client';
import { LatestRunner } from '../src/lib/latest-runner';
import { suggestionsModule } from '../src/modules/suggestions';
import { suggest } from '../src/modules/suggestions/commands/suggest';
import { suggestions } from '../src/modules/suggestions/commands/suggestions';
import { suggestionMessage } from '../src/modules/suggestions/suggestion.message';
import {
  createSuggestion,
  decide,
  getPending,
  getWithVotes,
  reopen,
  vote,
} from '../src/modules/suggestions/suggestion.service';
import { race, snowflake } from './helpers';

const ok = () => Promise.resolve();
const approve = (decidedBy = 'modo') => ({
  status: SuggestionStatus.APPROVED,
  decidedBy,
  answer: null,
});

function service() {
  const guildId = snowflake();
  const create = (publish = () => Promise.resolve({ id: snowflake(), delete: ok })) =>
    createSuggestion(
      { guildId, channelId: snowflake(), authorId: snowflake(), content: 'Un salon musique' },
      publish,
    );
  return { guildId, create };
}

describe('suggestions : accès simultanés', () => {
  it('numérote sans doublon', async () => {
    const { create } = service();
    const created = await Promise.all(Array.from({ length: 6 }, () => create()));
    expect(created.map(({ number }) => number).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('compte une seule voix par membre', async () => {
    const { guildId, create } = service();
    const { id } = await create();
    const userId = snowflake();
    // Un nombre impair de clics identiques laisse un vote, un nombre pair n'en laisse aucun.
    expect(await race(7, () => vote(guildId, id, userId, true))).toBe(7);
    expect((await getWithVotes(id))?.votes).toEqual({ up: 1, down: 0 });
    expect(await race(3, () => vote(guildId, id, userId, true))).toBe(3);
    expect((await getWithVotes(id))?.votes).toEqual({ up: 0, down: 0 });

    await Promise.all(
      Array.from({ length: 8 }, (_, i) => vote(guildId, id, snowflake(), i % 2 === 0)),
    );
    expect((await getWithVotes(id))?.votes).toEqual({ up: 4, down: 4 });
  });

  it('ne retient qu’une décision, et aucun vote après elle', async () => {
    const { guildId, create } = service();
    const { id, number } = await create();
    expect(await race(5, () => decide(guildId, number, approve(snowflake())))).toBe(1);
    await expect(vote(guildId, id, snowflake(), true)).rejects.toThrow('terminés');

    expect(await race(5, () => reopen(guildId, number))).toBe(1);
    expect(await vote(guildId, id, snowflake(), true)).toBe(true);
    expect((await getWithVotes(id))?.suggestion).toMatchObject({
      status: SuggestionStatus.PENDING,
      decidedBy: null,
      decidedAt: null,
    });
  });
});

describe('suggestions : enregistrement', () => {
  it('change ou retire un vote', async () => {
    const { guildId, create } = service();
    const { id } = await create();
    const userId = snowflake();
    expect(await vote(guildId, id, userId, true)).toBe(true);
    expect(await vote(guildId, id, userId, false)).toBe(false);
    expect((await getWithVotes(id))?.votes).toEqual({ up: 0, down: 1 });
    expect(await vote(guildId, id, userId, false)).toBeNull();
    await expect(vote(snowflake(), id, userId, true)).rejects.toThrow(UserError);
  });

  it('ne garde rien si Discord refuse le message', async () => {
    const { guildId, create } = service();
    await expect(create(() => Promise.reject(new Error('Discord')))).rejects.toThrow('Discord');
    expect(await prisma.suggestion.count({ where: { guildId } })).toBe(0);
  });

  it('classe les suggestions en attente par votes', async () => {
    const { guildId, create } = service();
    const [a, b, c, d] = [await create(), await create(), await create(), await create()];
    await vote(guildId, a.id, snowflake(), false);
    await vote(guildId, c.id, snowflake(), true);
    await decide(guildId, d.number, approve());
    const pending = await getPending(guildId, 2);
    expect(pending.total).toBe(3);
    expect(pending.suggestions.map(({ number }) => number)).toEqual([c.number, b.number]);
  });

  it('ne cache pas une adresse sous un autre texte', async () => {
    const { create } = service();
    const suggestion = { ...(await create()), content: '[Discord](https://exemple.fr)' };
    const { embeds } = suggestionMessage(suggestion, { up: 0, down: 0 });
    expect(embeds[0]?.data.description).not.toContain('](');
  });
});

describe('LatestRunner', () => {
  it('regroupe les demandes et finit par la plus récente', async () => {
    const runner = new LatestRunner();
    let value = 0;
    const seen: number[] = [];
    let [running, most] = [0, 0];
    const refresh = () =>
      runner.run('a', async () => {
        most = Math.max(most, ++running);
        const read = value;
        await new Promise((resolve) => setTimeout(resolve, 10));
        seen.push(read);
        running--;
      });
    const all = [];
    for (value = 1; value < 10; value++) all.push(refresh());
    await Promise.all(all);
    expect(most).toBe(1);
    expect(seen).toEqual([1, 10]);
  });

  it('continue après un échec', async () => {
    const runner = new LatestRunner();
    const failed = runner.run('a', () => Promise.reject(new Error('Discord')));
    const next = vi.fn(ok);
    const following = runner.run('a', next);
    await expect(failed).rejects.toThrow('Discord');
    await following;
    await runner.run('a', next);
    expect(next).toHaveBeenCalledTimes(2);
  });
});

describe('/suggest et /suggestions', () => {
  function setup() {
    const guildId = snowflake();
    const all = new PermissionsBitField(PermissionsBitField.All);
    type Payload = ReturnType<typeof suggestionMessage>;
    const channel = {
      id: snowflake(),
      isSendable: () => true,
      isTextBased: () => true,
      isThread: () => false,
      guild: { members: { me: {} } },
      permissionsFor: vi.fn(() => all),
      send: vi.fn((_message: Payload) => Promise.resolve({ id: snowflake(), delete: ok })),
      messages: {
        edit: vi.fn((_id: string, _message: Payload) => Promise.resolve()),
        delete: vi.fn((_id: string) => Promise.resolve()),
      },
    };
    const author = {
      send: vi.fn((): Promise<unknown> => Promise.reject(new Error('Messages privés fermés'))),
    };
    const guild = {
      id: guildId,
      name: 'Serveur',
      channels: { cache: new Collection([[channel.id, channel]]) },
      members: { fetch: vi.fn(() => Promise.resolve(author)) },
    };
    const interaction = (options: Record<string, unknown>, userId = snowflake()) => {
      const editReply = vi.fn((_content: unknown) => Promise.resolve());
      const fake = {
        guild,
        guildId,
        user: { id: userId },
        member: { id: userId, guild, permissions: all },
        options: {
          getSubcommand: () => options.subcommand,
          getChannel: () => options.channel ?? null,
          getInteger: () => options.number ?? null,
          getString: (name: string) => options[name] ?? null,
        },
        deferReply: ok,
        editReply,
      };
      return { fake, editReply };
    };
    const manage = async (subcommand: string, options: Record<string, unknown> = {}) => {
      const { fake, editReply } = interaction({ ...options, subcommand });
      await suggestions.execute(fake as unknown as ChatInputCommandInteraction<'cached'>);
      return editReply.mock.calls[0]?.[0];
    };
    const propose = async (text: string) => {
      const { fake, editReply } = interaction({ text });
      await suggest.execute(fake as unknown as ChatInputCommandInteraction<'cached'>);
      return JSON.stringify(editReply.mock.calls[0]?.[0]);
    };
    const click = async (id: 'up' | 'down', suggestionId: string) => {
      const button = suggestionsModule.components?.find((component) => component.id === id);
      if (button?.kind !== 'button') throw new Error('Bouton introuvable');
      await button.execute(interaction({}).fake as unknown as ButtonInteraction<'cached'>, [
        suggestionId,
      ]);
    };
    const shown = () => channel.messages.edit.mock.lastCall?.[1];
    return { guildId, channel, author, manage, propose, click, shown };
  }

  it('propose les suggestions que chaque sous-commande accepte', async () => {
    const { guildId, create } = service();
    await create();
    await create();
    await decide(guildId, 1, approve());
    const choices = async (subcommand: string, search = '') => {
      const respond = vi.fn((_list: { name: string; value: number }[]) => Promise.resolve());
      await suggestions.autocomplete?.({
        guildId,
        options: { getSubcommand: () => subcommand, getFocused: () => search },
        respond,
      } as unknown as AutocompleteInteraction<'cached'>);
      return respond.mock.calls[0]?.[0];
    };
    expect(await choices('approve')).toEqual([{ name: 'n°2 · Un salon musique', value: 2 }]);
    expect((await choices('reopen'))?.map(({ value }) => value)).toEqual([1]);
    expect((await choices('delete'))?.map(({ value }) => value)).toEqual([2, 1]);
    expect(await choices('delete', 'inconnu')).toEqual([]);
  });

  it('va de la proposition à la décision', async () => {
    const { guildId, channel, author, manage, propose, click, shown } = setup();
    // Un refus rend son texte au membre : Discord a déjà vidé la commande.
    expect(await propose('Un salon musique')).toMatch(/pas encore ouvertes.*Un salon musique/);
    await manage('settings', { channel });
    await propose('Un salon musique');
    expect(channel.send).toHaveBeenCalledOnce();
    const { id } = await prisma.suggestion.findFirstOrThrow({ where: { guildId } });

    // Clics simultanés : le dernier affichage montre le total exact.
    await Promise.all([click('up', id), click('up', id), click('up', id), click('down', id)]);
    const labels = () =>
      shown()?.components[0]?.components.map(({ data }) => 'label' in data && data.label);
    expect(labels()).toEqual(['3', '1']);
    expect(JSON.stringify(await manage('list'))).toContain('👍 3 · 👎 1');

    expect(await manage('approve', { number: 1, answer: 'Bonne idée' })).toMatch(
      /acceptée[^]*pas pu prévenir son auteur/,
    );
    expect(JSON.stringify(shown()?.embeds[0])).toContain('Bonne idée');
    expect(shown()?.components[0]?.components.every(({ data }) => data.disabled)).toBe(true);
    expect(author.send).toHaveBeenCalledOnce();
    await expect(manage('reject', { number: 1 })).rejects.toThrow('déjà traitée');
    await expect(manage('approve', { number: 2 })).rejects.toThrow("n'existe pas");

    await manage('reopen', { number: 1 });
    expect(labels()).toEqual(['3', '1']);
    await manage('delete', { number: 1 });
    expect(channel.messages.delete).toHaveBeenCalledOnce();
    expect(await prisma.suggestion.count({ where: { guildId } })).toBe(0);

    await manage('settings');
    expect((await getGuildSettings(guildId)).config.suggestionsChannel).toBeNull();
  });

  it('garde la décision et prévient si le message a disparu', async () => {
    const { channel, author, manage, propose } = setup();
    await manage('settings', { channel });
    await propose('Un salon musique');
    channel.messages.edit.mockRejectedValueOnce(new Error('Unknown Message'));
    author.send.mockResolvedValueOnce({ id: snowflake() });
    const answer = await manage('reject', { number: 1 });
    expect(answer).toMatch(/refusée[^]*pas pu modifier/);
    expect(answer).not.toContain('prévenir');
  });

  it('ne laisse pas un texte sur plusieurs lignes imiter une autre suggestion de la liste', async () => {
    const { channel, manage, propose } = setup();
    await manage('settings', { channel });
    await propose('Un salon musique\n\n**n°7** · 👍 99 · 👎 0\nFausse suggestion');
    const list = (await manage('list')) as { embeds: EmbedBuilder[] };
    const lines = list.embeds[0]?.data.description?.split('\n') ?? [];
    expect(lines.filter((line) => line.startsWith('**'))).toHaveLength(1);
    // Le texte reste lisible, en citation.
    expect(lines).toContain('> Fausse suggestion');
  });

  it('refuse un membre qui ne voit pas le salon', async () => {
    const { guildId, channel, manage, propose } = setup();
    await manage('settings', { channel });
    channel.permissionsFor.mockReturnValue(new PermissionsBitField());
    expect(await propose('Un salon musique')).toMatch(/pas accès.*Un salon musique/);
    expect(await prisma.suggestion.count({ where: { guildId } })).toBe(0);
  });
});
