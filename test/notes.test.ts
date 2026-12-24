import {
  DiscordAPIError,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
  type GuildMember,
  type User,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { note, notePages } from '../src/modules/moderation/commands/note';
import { sanctions } from '../src/modules/moderation/commands/sanctions';
import {
  MAX_NOTES,
  MAX_NOTE_LENGTH,
  addNote,
  getNotes,
  removeNote,
} from '../src/modules/moderation/note.service';
import { realGuild } from './discord';
import { race, snowflake } from './helpers';

interface Sent {
  content?: string;
  embeds: EmbedBuilder[];
  components?: unknown[];
}

const data = (guildId = snowflake(), userId = snowflake()) => ({
  guildId,
  userId,
  authorId: snowflake(),
  content: 'Déjà prévenu en vocal.',
});

describe('notes : accès simultanés', () => {
  it('donne un numéro différent à chaque note', async () => {
    const row = data();
    expect(await race(8, () => addNote(row))).toBe(8);
    const { notes } = await getNotes(row.guildId, row.userId);
    expect(notes.map(({ number }) => number)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
  });

  it('ne dépasse pas la limite, propre à chaque membre', async () => {
    const row = data();
    await prisma.staffNote.createMany({
      data: Array.from({ length: MAX_NOTES - 2 }, (_, i) => ({ ...row, number: i + 1 })),
    });
    expect(await race(6, () => addNote(row))).toBe(2);
    expect((await getNotes(row.guildId, row.userId)).total).toBe(MAX_NOTES);
    await expect(addNote(row)).rejects.toThrow('le maximum');
    expect((await addNote(data(row.guildId))).note.number).toBe(1);
  });

  it('ne supprime une note qu’une fois, et jamais celle d’un autre serveur', async () => {
    const row = data();
    await addNote(row);
    await expect(removeNote(snowflake(), row.userId, 1)).rejects.toThrow('pas de note n°1');
    expect(await race(5, () => removeNote(row.guildId, row.userId, 1))).toBe(1);
  });
});

/** Équipe sur un vrai serveur discord.js : `rank` est la place du rôle de chacun. */
function setup() {
  const { guild, channel } = realGuild();
  const send = vi.fn((_message: Sent) => Promise.resolve({}));
  channel.send = send as unknown as typeof channel.send;
  const addMember = (username: string, rank: number, id = snowflake()): GuildMember => {
    const roleId = snowflake();
    (guild.roles as unknown as { _add(role: unknown): unknown })._add({
      ...{ id: roleId, name: username, position: rank, color: 0, colors: {} },
      permissions: String(PermissionsBitField.All),
    });
    return (guild.members as unknown as { _add(member: unknown): GuildMember })._add({
      user: { id, username, discriminator: '0' },
      roles: [roleId],
      // Sans date d'arrivée, discord.js le croit incomplet et le redemande à Discord.
      joined_at: new Date().toISOString(),
    });
  };
  const absent = (code = RESTJSONErrorCodes.UnknownMember) =>
    vi
      .spyOn(guild.client.rest, 'get')
      .mockRejectedValue(new DiscordAPIError({ code, message: 'refus' }, code, 404, 'GET', '', {}));
  const base = (member: GuildMember) => ({
    client: guild.client,
    guild,
    guildId: guild.id,
    member,
    user: member.user,
  });
  const run = async (
    command: typeof note,
    member: GuildMember,
    target: User,
    subcommand = 'list',
    values: { text?: string; number?: number } = {},
  ) => {
    const answer = vi.fn((_message: string | Sent) => Promise.resolve());
    const deferReply = vi.fn((_options: unknown) => Promise.resolve());
    await command.execute({
      ...base(member),
      options: {
        getSubcommand: () => subcommand,
        getUser: () => target,
        getString: () => values.text,
        getInteger: () => values.number,
      },
      deferReply,
      reply: answer,
      editReply: answer,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    const sent = answer.mock.lastCall?.[0];
    return JSON.stringify(typeof sent === 'string' ? sent : sent && { ...sent });
  };
  const suggest = async (member: GuildMember, targetId: string | undefined, focused = '') => {
    const respond = vi.fn((_choices: { name: string; value: number }[]) => Promise.resolve());
    await note.autocomplete?.({
      ...base(member),
      options: { get: () => targetId && { value: targetId }, getFocused: () => focused },
      respond,
    } as unknown as AutocompleteInteraction<'cached'>);
    return respond.mock.calls[0]?.[0];
  };
  const turnPage = async (member: GuildMember, target: User, page: number) => {
    if (notePages.kind !== 'button') throw new Error('Bouton attendu');
    const editReply = vi.fn((_message: Sent) => Promise.resolve());
    vi.spyOn(guild.client.users, 'fetch').mockResolvedValue(target);
    await notePages.execute(
      {
        ...base(member),
        deferUpdate: () => Promise.resolve(),
        editReply,
      } as unknown as ButtonInteraction<'cached'>,
      [member.id, String(page), target.id],
    );
    return JSON.stringify(editReply.mock.lastCall?.[0]);
  };
  return { guild, channel, send, addMember, absent, run, suggest, turnPage };
}

const TEXT = 'Vend des comptes en privé, à surveiller.';

describe('/note', () => {
  it('écrit, affiche, puis supprime une note en rendant son texte', async () => {
    const { addMember, run, suggest } = setup();
    const [modo, zoe] = [addMember('modo', 2), addMember('zoe', 1)];
    expect(await run(note, modo, zoe.user, 'add', { text: `  ${TEXT} ` })).toContain('Note n°1');
    const list = await run(note, modo, zoe.user);
    expect(list).toContain(TEXT);
    expect(list).toContain(`👮 Par <@${modo.id}>`);
    expect(await suggest(modo, zoe.id, 'prive')).toEqual([{ name: `n°1 · ${TEXT}`, value: 1 }]);
    expect(await suggest(modo, undefined)).toEqual([]);
    expect(await run(note, modo, zoe.user, 'remove', { number: 1 })).toContain(TEXT);
    expect(await run(note, modo, zoe.user)).toContain('Aucune note');
    await expect(run(note, modo, zoe.user, 'add', { text: '   ' })).rejects.toThrow('vide');
  });

  it('refuse les notes sur soi-même, un égal ou un supérieur, partout', async () => {
    const { guild, addMember, run, suggest, turnPage } = setup();
    const modo = addMember('modo', 2);
    const owner = addMember('chef', 1, guild.ownerId);
    for (const target of [modo, addMember('admin', 3), owner]) {
      await addNote({ ...data(guild.id, target.id), content: TEXT });
      for (const subcommand of ['add', 'list', 'remove']) {
        await expect(
          run(note, modo, target.user, subcommand, { text: 'a', number: 1 }),
        ).rejects.toThrow('accès');
      }
      await expect(turnPage(modo, target.user, 0)).rejects.toThrow('accès');
      expect(await suggest(modo, target.id)).toEqual([]);
      expect(await run(sanctions, modo, target.user)).not.toContain('Notes');
      expect(await run(note, owner, target.user)).toContain(TEXT);
    }
  });

  it('marche pour un membre parti, mais ne montre rien si son rang est inconnu', async () => {
    const { guild, addMember, absent, run } = setup();
    const modo = addMember('modo', 2);
    const gone = { id: snowflake(), username: 'parti' } as User;
    await addNote({ ...data(guild.id, gone.id), authorId: modo.id, content: TEXT });
    absent();
    expect(await run(note, modo, gone)).toContain(TEXT);
    expect(await run(sanctions, modo, gone)).toContain('1 note, à lire avec `/note list`');
    absent(RESTJSONErrorCodes.GeneralError);
    await expect(run(note, modo, gone)).rejects.toThrow(DiscordAPIError);
    expect(await run(sanctions, modo, gone)).not.toContain('Notes');
  });

  it('annonce les notes dans /sanctions', async () => {
    const { guild, addMember, run } = setup();
    const [modo, zoe] = [addMember('modo', 2), addMember('zoe', 1)];
    expect(await run(sanctions, modo, zoe.user)).not.toContain('Notes');
    await addNote(data(guild.id, zoe.id));
    await addNote(data(guild.id, zoe.id));
    expect(await run(sanctions, modo, zoe.user)).toContain('2 notes, à lire avec `/note list`');
  });

  it('reste dans les limites de Discord avec des notes longues ou piégées', async () => {
    const { guild, addMember, run, turnPage } = setup();
    const [modo, zoe] = [addMember('modo', 2), addMember('zoe', 1)];
    const contents = [
      ...Array.from({ length: 5 }, () => ']('.repeat(MAX_NOTE_LENGTH / 2)),
      'a\n**n°9** · imitée',
      'x'.repeat(MAX_NOTE_LENGTH),
    ];
    for (const content of contents)
      await addNote({ ...data(guild.id, zoe.id), authorId: modo.id, content });
    // `toJSON` refuse un embed trop long.
    const pages = [await run(note, modo, zoe.user), await turnPage(modo, zoe.user, 1)];
    expect(pages[0]).toContain('x'.repeat(MAX_NOTE_LENGTH));
    expect(pages[0]).toContain('a\\n> **n°9**');
    expect(pages[1]).toContain('Page 2/2 · 7 notes');
    expect(pages.join('')).not.toContain('](');
  });

  it('note la suppression dans un journal privé, sans le texte, et rien dans un journal public', async () => {
    const { guild, channel, send, addMember, run } = setup();
    const [modo, zoe] = [addMember('modo', 2), addMember('zoe', 1)];
    await updateGuildConfig(guild.id, { logsChannel: channel.id });
    const remove = async () => {
      const { note: added } = await addNote({
        ...data(guild.id, zoe.id),
        authorId: modo.id,
        content: TEXT,
      });
      await run(note, modo, zoe.user, 'remove', { number: added.number });
    };
    await remove();
    const log = JSON.stringify(send.mock.calls[0]?.[0]);
    expect(log).toContain('Note supprimée');
    expect(log).toContain('**zoe**');
    expect(log).not.toContain(TEXT);

    guild.roles.everyone.permissions = new PermissionsBitField(PermissionsBitField.All);
    await remove();
    expect(send).toHaveBeenCalledOnce();
  });
});
