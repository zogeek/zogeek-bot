import {
  PermissionFlagsBits,
  PermissionsBitField,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { parseCustomId } from '../src/core/custom-id';
import { Registry } from '../src/core/registry';
import { prisma } from '../src/database/client';
import { faqModule } from '../src/modules/faq';
import { faq } from '../src/modules/faq/commands/faq';
import { faqs } from '../src/modules/faq/commands/faqs';
import {
  MAX_ENTRIES,
  createEntry,
  deleteEntry,
  getEntry,
  updateEntry,
} from '../src/modules/faq/faq.service';
import { race, snowflake } from './helpers';

const registry = new Registry([faqModule]);
const count = (guildId: string) => prisma.faqEntry.count({ where: { guildId } });
const fill = (guildId: string, size: number) =>
  prisma.faqEntry.createMany({
    data: Array.from({ length: size }, (_, i) => ({
      guildId,
      key: `sujet ${i}`,
      name: `Sujet ${i}`,
      content: 'Réponse',
    })),
  });

describe('réponses enregistrées : accès simultanés', () => {
  it('ne crée qu’une réponse par nom', async () => {
    const guildId = snowflake();
    const create = () => createEntry(guildId, { name: 'Règles', content: 'Lis le salon.' });
    expect(await race(6, create)).toBe(1);
    expect(await count(guildId)).toBe(1);
  });

  it('ne dépasse pas la limite', async () => {
    const guildId = snowflake();
    await fill(guildId, MAX_ENTRIES - 2);
    const create = () => createEntry(guildId, { name: snowflake(), content: 'Réponse' });
    expect(await race(6, create)).toBe(2);
    expect(await count(guildId)).toBe(MAX_ENTRIES);
  });

  it('ne garde qu’une modification faite à partir du même texte', async () => {
    const guildId = snowflake();
    const { id, version } = await createEntry(guildId, { name: 'Règles', content: 'A' });
    const update = () =>
      updateEntry(guildId, id, version, { name: 'Règles', content: snowflake() });
    expect(await race(5, update)).toBe(1);
    expect((await getEntry(guildId, 'Règles')).version).toBe(version + 1);
    expect(await race(5, () => deleteEntry(guildId, 'Règles'))).toBe(1);
    await expect(update()).rejects.toThrow('supprimée');
  });
});

describe('réponses enregistrées : noms', () => {
  it('ignore les accents, les majuscules et les espaces en trop', async () => {
    const guildId = snowflake();
    const entry = await createEntry(guildId, { name: '  Règles   du serveur ', content: 'A' });
    expect(entry.name).toBe('Règles du serveur');
    expect((await getEntry(guildId, 'regles DU  serveur')).id).toBe(entry.id);
    await expect(createEntry(guildId, { name: 'REGLES du serveur', content: 'B' })).rejects.toThrow(
      'existe déjà',
    );
    // Corriger la casse de son propre nom n'est pas un doublon.
    const renamed = { name: 'RÈGLES du serveur', content: 'A' };
    expect((await updateEntry(guildId, entry.id, 1, renamed)).name).toBe('RÈGLES du serveur');
    await expect(createEntry(guildId, { name: '   ', content: 'B' })).rejects.toThrow('vides');
  });

  it('ne donne pas accès aux réponses d’un autre serveur', async () => {
    const [guildId, other] = [snowflake(), snowflake()];
    const { id } = await createEntry(guildId, { name: 'Règles', content: 'A' });
    await expect(getEntry(other, 'Règles')).rejects.toThrow('Aucune réponse');
    await expect(updateEntry(other, id, 1, { name: 'X', content: 'X' })).rejects.toThrow();
    await expect(deleteEntry(other, 'Règles')).rejects.toThrow();
    expect((await getEntry(guildId, 'Règles')).content).toBe('A');
  });
});

describe('/faq et /faqs', () => {
  interface Modal {
    toJSON(): { custom_id: string; components: { components: { value?: string }[] }[] };
  }
  interface Reply {
    content: string;
    embeds?: { data: { description?: string } }[];
    allowedMentions?: unknown;
  }
  const { ManageMessages } = PermissionFlagsBits;
  /** `onServer` : permissions du membre hors de ce salon, où il gère toujours les messages. */
  function setup(guildId = snowflake(), onServer: bigint = ManageMessages) {
    const member = {
      permissions: new PermissionsBitField(onServer),
      isCommunicationDisabled: () => false,
      guild: { members: {} },
    };
    const memberPermissions = new PermissionsBitField(ManageMessages);
    const target = { id: snowflake(), toString: () => '<@42>' };
    const run = async (command: typeof faq, subcommand = '', topic = '', mention = false) => {
      const showModal = vi.fn((_modal: Modal) => Promise.resolve());
      const reply = vi.fn((_message: Reply) => Promise.resolve());
      await command.execute({
        guildId,
        user: { id: snowflake() },
        member,
        memberPermissions,
        options: {
          getSubcommand: () => subcommand,
          getString: () => topic,
          getUser: () => (mention ? target : null),
        },
        showModal,
        reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return { modal: showModal.mock.calls[0]?.[0].toJSON(), reply: reply.mock.calls[0]?.[0] };
    };
    const submit = async (id: string, text: Record<string, string>) => {
      const editReply = vi.fn((_message: Reply) => Promise.resolve());
      const { module, id: component, args } = parseCustomId(id);
      const form = registry.getComponent(module, 'modal', component);
      await form?.item.execute(
        {
          guildId,
          channel: { id: snowflake() },
          member,
          memberPermissions,
          fields: { getTextInputValue: (name: string) => text[name] ?? '' },
          deferReply: () => Promise.resolve(),
          editReply,
        } as unknown as ModalSubmitInteraction<'cached'>,
        args,
      );
      return editReply.mock.calls[0]?.[0];
    };
    return { guildId, target, run, submit };
  }

  it('va de la création à la suppression', async () => {
    const { guildId, target, run, submit } = setup();
    const create = (await run(faqs, 'create')).modal?.custom_id ?? '';
    const text = { name: 'Serveur_Minecraft', content: 'Adresse :\nplay.exemple.fr' };
    expect((await submit(create, text))?.content).toContain('enregistrée');

    const shown = (await run(faq, '', 'serveur_minecraft', true)).reply;
    expect(shown?.content).toBe('<@42> 📌 **Serveur\\_Minecraft**\nAdresse :\nplay.exemple.fr');
    expect(shown?.allowedMentions).toEqual({ users: [target.id] });
    // Un @everyone écrit dans la réponse ne doit notifier personne.
    expect((await run(faq, '', 'serveur_minecraft')).reply?.allowedMentions).toEqual({ users: [] });

    // Partout pareil : sans la barre oblique, _ce texte_ perdrait ses tirets bas.
    const listed = (await run(faqs, 'list')).reply?.embeds?.[0]?.data.description;
    expect(listed).toContain('**Serveur\\_Minecraft**');

    const { modal } = await run(faqs, 'edit', 'Serveur_Minecraft');
    const values = modal?.components.flatMap((row) => row.components.map(({ value }) => value));
    expect(values).toEqual([text.name, text.content]);
    await submit(modal?.custom_id ?? '', { ...text, content: 'Fermé.' });
    expect((await getEntry(guildId, text.name)).content).toBe('Fermé.');

    expect((await run(faqs, 'delete', text.name)).reply?.content).toContain('supprimée');
    await expect(run(faq, '', text.name)).rejects.toThrow('Aucune réponse');
  });

  it('rend son texte au modérateur quand l’enregistrement est refusé', async () => {
    const { guildId, run, submit } = setup();
    await createEntry(guildId, { name: 'Règles', content: 'A' });
    const { modal } = await run(faqs, 'edit', 'Règles');
    const id = modal?.custom_id ?? '';
    await submit(id, { name: 'Règles', content: 'Premier' });
    const refused = await submit(id, { name: 'Règles', content: 'Second, très long' });
    expect(refused?.content).toContain("Quelqu'un d'autre");
    expect(refused?.embeds?.[0]?.data.description).toBe('Second, très long');
    expect((await getEntry(guildId, 'Règles')).content).toBe('Premier');
  });

  it('refuse un formulaire si la permission a été retirée entre-temps', async () => {
    const { guildId, submit } = setup(snowflake(), 0n);
    const answer = await submit('faq:create', { name: 'A', content: 'B' });
    expect(answer?.content).toContain('Gérer les messages');
    expect(await count(guildId)).toBe(0);
  });

  it('refuse à qui gère les messages d’un seul salon de changer les réponses du serveur', async () => {
    const { guildId, run } = setup(snowflake(), 0n);
    await createEntry(guildId, { name: 'Règles', content: 'A' });
    for (const subcommand of ['create', 'edit', 'delete']) {
      await expect(run(faqs, subcommand, 'Règles')).rejects.toThrow('sur tout le serveur');
    }
    expect(await count(guildId)).toBe(1);
  });

  it('reste dans les limites de Discord avec les textes les plus longs', async () => {
    const { run, submit } = setup();
    await submit('faq:create', { name: '_'.repeat(50), content: 'é'.repeat(1800) });
    const { reply } = await run(faq, '', '_'.repeat(50), true);
    // La mention d'un vrai membre est plus longue que celle du test.
    expect((reply?.content.length ?? 0) + 20).toBeLessThanOrEqual(2000);
  });

  it('propose 25 noms au plus et trouve les autres en cherchant', async () => {
    const { guildId } = setup();
    await fill(guildId, 40);
    const search = async (text: string) => {
      const respond = vi.fn((_choices: { name: string }[]) => Promise.resolve());
      await faq.autocomplete?.({
        guildId,
        options: { getFocused: () => text },
        respond,
      } as unknown as AutocompleteInteraction<'cached'>);
      return respond.mock.calls[0]?.[0].map(({ name }) => name);
    };
    expect(await search('')).toHaveLength(25);
    expect(await search('SUJET 39')).toEqual(['Sujet 39']);
  });

  it('liste les réponses par pages, ou explique comment en ajouter', async () => {
    const { guildId, run } = setup();
    const list = async () => (await run(faqs, 'list')).reply?.embeds?.[0]?.data;
    expect((await list())?.description).toContain('/faqs create');
    await fill(guildId, 12);
    expect(await list()).toMatchObject({ footer: { text: 'Page 1/2 · 12 sur 100' } });
  });
});
