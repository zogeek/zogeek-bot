import {
  DiscordAPIError,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type APIEmbed,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type ModalSubmitInteraction,
  type PermissionResolvable,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { getGuildSettings, updateGuildConfig } from '../src/core/guild-settings';
import type { Command } from '../src/core/module';
import { prisma } from '../src/database/client';
import { ApplicationStatus } from '../src/generated/prisma/client';
import { DAY_MS } from '../src/lib/duration';
import { applicationsModule } from '../src/modules/applications';
import {
  KEEP_DAYS,
  RETRY_DAYS,
  addApplication,
  answerApplication,
  findApplication,
  forgetOldApplications,
} from '../src/modules/applications/application.service';
import { applications } from '../src/modules/applications/commands/applications';
import { apply } from '../src/modules/applications/commands/apply';
import {
  MAX_FORMS,
  createForm,
  deleteForm,
  getForm,
  setForm,
  updateForm,
} from '../src/modules/applications/form.service';
import { realGuild } from './discord';
import { race, snowflake } from './helpers';

const { ViewChannel, SendMessages, ManageGuild, ManageRoles, BanMembers } = PermissionFlagsBits;
const { ACCEPTED, REJECTED, PENDING } = ApplicationStatus;
const ok = () => Promise.resolve();
const past = (days: number) => new Date(Date.now() - days * DAY_MS);

async function service() {
  const guildId = snowflake();
  const form = await createForm(guildId, { name: 'Animateur', questions: 'Quel âge as-tu ?' });
  const publish = vi.fn(() => Promise.resolve({ id: snowflake(), delete: ok }));
  const add = (userId = snowflake(), send = publish, formId = form.id, version = 1) =>
    addApplication({ guildId, formId, version, userId, channelId: snowflake() }, send);
  const count = () => prisma.application.count({ where: { guildId } });
  return { guildId, form, publish, add, count };
}

describe('postes', () => {
  it('nettoie les questions, et explique chaque refus', async () => {
    const guildId = snowflake();
    const create = (questions: string, name = 'Modérateur') =>
      createForm(guildId, { name, questions });
    await expect(create(' \n ')).rejects.toThrow('au moins une question');
    await expect(create('a\nb\nc\nd\ne\nf')).rejects.toThrow('6 questions');
    await expect(create(`ok\n${'x'.repeat(101)}`)).rejects.toThrow('question 2 est trop longue');
    await expect(create('ok', '  ')).rejects.toThrow('nom du poste');
    const { questions } = await create('  Ton   âge ?\r\n\r\nPourquoi ?  ');
    expect(questions).toEqual(['Ton âge ?', 'Pourquoi ?']);
    // Les accents et les majuscules ne font pas un autre poste.
    await expect(create('ok', 'moderateur')).rejects.toThrow('existe déjà');
    expect((await getForm(guildId, 'MODÉRATEUR')).name).toBe('Modérateur');
  });

  it('respecte la limite et les noms uniques, même en rafale', async () => {
    const guildId = snowflake();
    expect(await race(5, () => createForm(guildId, { name: 'Même', questions: 'a' }))).toBe(1);
    let index = 0;
    const next = () => createForm(guildId, { name: `Poste ${index++}`, questions: 'a' });
    expect(await race(MAX_FORMS + 3, next)).toBe(MAX_FORMS - 1);
  });

  it("n'écrase pas la modification d'un autre", async () => {
    const { guildId, form } = await service();
    const edit = () => updateForm(guildId, form.id, 1, { name: 'Animateur', questions: 'Autre ?' });
    expect(await race(4, edit)).toBe(1);
    await expect(edit()).rejects.toThrow("Quelqu'un d'autre");
  });
});

describe('candidatures : accès simultanés', () => {
  it('numérote sans doublon', async () => {
    const { add } = await service();
    const added = await Promise.all(Array.from({ length: 6 }, () => add()));
    expect(added.map(({ number }) => number).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("n'en garde qu'une par membre et par poste", async () => {
    const { guildId, add, publish, count } = await service();
    const userId = snowflake();
    expect(await race(5, () => add(userId))).toBe(1);
    expect(publish).toHaveBeenCalledOnce();
    const other = await createForm(guildId, { name: 'Graphiste', questions: 'a' });
    await add(userId, publish, other.id);
    expect(await count()).toBe(2);
  });

  it("ne retient qu'une réponse, acceptation ou refus", async () => {
    const { guildId, add } = await service();
    const seen = await add();
    const act = vi.fn(ok);
    const answer = (status: 'ACCEPTED' | 'REJECTED') => () =>
      answerApplication(seen, { status, handledBy: snowflake() }, act);
    const counts = await Promise.all([race(3, answer(ACCEPTED)), race(3, answer(REJECTED))]);
    expect(counts[0] + counts[1]).toBe(1);
    expect(act).toHaveBeenCalledOnce();
    const { status } = await findApplication(guildId, { id: seen.id });
    expect(status).toBe(counts[0] === 1 ? ACCEPTED : REJECTED);
  });

  it("supprime un poste pendant un envoi sans perdre la candidature ni l'oublier", async () => {
    const { guildId, form, add } = await service();
    let deleted: Promise<number> = Promise.resolve(-1);
    await add(
      snowflake(),
      vi.fn(async () => {
        deleted = deleteForm(form);
        // Le temps que la suppression arrive au verrou.
        await new Promise((resolve) => setTimeout(resolve, 200));
        return { id: snowflake(), delete: ok };
      }),
    );
    expect(await deleted).toBe(1);
    const kept = await findApplication(guildId, { number: 1 });
    expect(kept).toMatchObject({ form: null, position: 'Animateur', status: PENDING });
    await expect(add()).rejects.toThrow("n'est plus proposé");
    await expect(deleteForm(form)).rejects.toThrow('déjà supprimé');
  });
});

describe('candidatures : enregistrement', () => {
  it('ne garde rien si Discord refuse', async () => {
    const { add, guildId, count } = await service();
    const refuse = vi.fn(() => Promise.reject(new Error('Discord')));
    await expect(add(snowflake(), refuse)).rejects.toThrow('Discord');
    expect(await count()).toBe(0);
    const pending = await add();
    const answer = { status: ACCEPTED, handledBy: snowflake() };
    await expect(answerApplication(pending, answer, refuse)).rejects.toThrow('Discord');
    expect(await findApplication(guildId, { number: 1 })).toMatchObject({
      status: PENDING,
      handledBy: null,
    });
  });

  it('refuse un poste fermé, modifié ou d’un autre serveur', async () => {
    const { form, add } = await service();
    await expect(add(snowflake(), undefined, form.id, 2)).rejects.toThrow('a changé ce poste');
    const other = await service();
    await expect(add(snowflake(), undefined, other.form.id)).rejects.toThrow("n'est plus proposé");
    await setForm(form, { open: false });
    await expect(add()).rejects.toThrow('fermées');
  });

  it('laisse recandidater quelques jours après la réponse', async () => {
    const { add } = await service();
    const userId = snowflake();
    const first = await add(userId);
    await answerApplication(first, { status: REJECTED, handledBy: snowflake() });
    await expect(add(userId)).rejects.toThrow('Tu pourras en envoyer une autre');
    await prisma.application.update({
      where: { id: first.id },
      data: { handledAt: past(RETRY_DAYS + 1) },
    });
    expect((await add(userId)).number).toBe(2);
  });

  it('efface les anciennes, sauf celles qui attendent', async () => {
    const { guildId, add } = await service();
    const [old, recent, pending] = [await add(), await add(), await add()];
    for (const item of [old, recent]) {
      await answerApplication(item, { status: REJECTED, handledBy: snowflake() });
    }
    await prisma.application.update({
      where: { id: old.id },
      data: { handledAt: past(KEEP_DAYS + 1) },
    });
    await prisma.application.update({
      where: { id: pending.id },
      data: { createdAt: past(KEEP_DAYS * 2) },
    });
    await forgetOldApplications();
    const left = await prisma.application.findMany({
      where: { guildId },
      orderBy: { number: 'asc' },
    });
    expect(left.map(({ id }) => id)).toEqual([recent.id, pending.id]);
  });
});

const apiError = (code: RESTJSONErrorCodes, status = 404) =>
  new DiscordAPIError({ code, message: 'Erreur' }, code, status, 'GET', '', {});

interface Post {
  content?: string;
  embeds: APIEmbed[];
  components: { components: { custom_id: string }[] }[];
  allowed_mentions?: { roles?: string[]; parse?: string[] };
}
interface Modal {
  custom_id: string;
  title: string;
  components: { label?: string; description?: string }[];
}

/** Vrai serveur discord.js avec un salon public, un salon d'équipe, et un faux Discord derrière. */
async function setup(questions = 'Quel âge as-tu ?\nPourquoi toi ?') {
  const { client, guild, receive, put } = realGuild();
  guild.roles.everyone.permissions = new PermissionsBitField([ViewChannel, SendMessages]).freeze();
  const me = client.user?.id ?? '';
  const addRole = (permissions: PermissionResolvable = [], position = 1) => {
    const id = snowflake();
    receive('GuildRoleCreate', {
      guild_id: guild.id,
      role: {
        ...{ id, name: 'rôle', position, color: 0, colors: {} },
        permissions: String(PermissionsBitField.resolve(permissions)),
      },
    });
    const role = guild.roles.cache.get(id);
    if (!role) throw new Error('Rôle attendu');
    return role;
  };
  const addMember = (
    permissions: PermissionResolvable = [],
    { id = snowflake(), position = 5 } = {},
  ) => {
    const role = addRole(permissions, position);
    const members = guild.members as unknown as { _add(data: unknown): GuildMember };
    const member = members._add({
      user: { id, username: 'zoé', discriminator: '0', avatar: null, bot: id === me },
      roles: [role.id],
      joined_at: new Date().toISOString(),
    });
    const send = vi.spyOn(member, 'send').mockResolvedValue({} as never);
    return { member, send };
  };
  addMember(PermissionsBitField.All, { id: me, position: 10 });
  const boss = addMember([ManageGuild, ManageRoles]);
  const addChannel = (overwrites: unknown[] = []) => {
    const id = snowflake();
    receive('ChannelCreate', {
      ...{ id, guild_id: guild.id, name: 'salon', type: 0, position: 1 },
      permission_overwrites: overwrites,
    });
    const channel = guild.channels.cache.get(id);
    if (!channel?.isTextBased() || channel.isThread()) throw new Error('Salon attendu');
    return channel;
  };
  const publicChannel = addChannel();
  const staff = addChannel([
    { id: guild.id, type: OverwriteType.Role, allow: '0', deny: String(ViewChannel) },
    { id: boss.member.id, type: OverwriteType.Member, allow: String(ViewChannel), deny: '0' },
  ]);

  const posts = new Map<string, Post>();
  const raw = (id: string, channelId = '', post?: Post) => ({
    ...{ id, channel_id: channelId, guild_id: guild.id, type: 0, content: post?.content ?? '' },
    author: { id: me, username: 'bot', discriminator: '0' },
    timestamp: new Date().toISOString(),
    ...{ attachments: [], mentions: [], embeds: post?.embeds ?? [] },
  });
  const parts = (route: string) => route.split('/');
  Object.assign(client.rest, {
    get: vi.fn((route: string) => {
      const id = parts(route).at(-1) ?? '';
      if (route.includes('/members/')) {
        return Promise.reject(apiError(RESTJSONErrorCodes.UnknownMember));
      }
      const post = posts.get(id);
      return post
        ? Promise.resolve(raw(id, parts(route)[2], post))
        : Promise.reject(apiError(RESTJSONErrorCodes.UnknownMessage));
    }),
    post: vi.fn((route: string, { body }: { body: Post }) => {
      const id = snowflake();
      posts.set(id, body);
      return Promise.resolve(raw(id, parts(route)[2], body));
    }),
    patch: vi.fn((route: string, { body }: { body: Post }) => {
      const id = parts(route).at(-1) ?? '';
      const merged = { ...posts.get(id), ...body };
      posts.set(id, merged);
      return Promise.resolve(raw(id, parts(route)[2], merged));
    }),
  });

  const base = (member: GuildMember) => {
    const editReply = vi.fn((_message: unknown) => Promise.resolve());
    const showModal = vi.fn((_modal: { toJSON(): unknown }) => Promise.resolve());
    const fake = {
      ...{ client, guild, guildId: guild.id, channel: publicChannel, member, user: member.user },
      ...{ deferReply: ok, editReply, showModal },
    };
    /** Formulaire ouvert, sinon réponse affichée. */
    const result = () => ({
      modal: showModal.mock.lastCall?.[0].toJSON() as Modal,
      text: JSON.stringify(editReply.mock.lastCall?.[0] ?? null),
    });
    return { fake, result };
  };
  const run = async (command: Command, member: GuildMember, options: Record<string, unknown>) => {
    const { fake, result } = base(member);
    const read = (name: string) => options[name] ?? null;
    await command.execute({
      ...fake,
      options: {
        getSubcommand: () => options.subcommand,
        ...{ getChannel: read, getRole: read, getString: read, getInteger: read },
      },
    } as unknown as ChatInputCommandInteraction<'cached'>);
    return result();
  };
  const manage = async (
    subcommand: string,
    options: Record<string, unknown> = {},
    { member } = boss,
  ) => run(applications, member, { subcommand, ...options });
  const useComponent = async (
    kind: 'button' | 'modal',
    customId: string,
    member: GuildMember,
    values: Record<string, string> = {},
  ) => {
    const [, id = '', ...args] = customId.split(':');
    const found = applicationsModule.components?.find(
      (item) => item.kind === kind && item.id === id,
    );
    if (!found || found.kind === 'select') throw new Error(`Composant absent : ${customId}`);
    const { fake, result } = base(member);
    const fields = { getTextInputValue: (name: string) => values[name] ?? '' };
    await found.execute(
      { ...fake, fields } as unknown as ButtonInteraction<'cached'> &
        ModalSubmitInteraction<'cached'>,
      args,
    );
    return result();
  };
  const form = await createForm(guild.id, { name: 'Animateur', questions });
  const open = (member: GuildMember) => run(apply, member, { position: 'animateur' });
  const answers = { answer0: '18 ans', answer1: 'Pour aider' };
  /** Candidature complète, de la commande à l'envoi. */
  const candidate = async (member: GuildMember, values: Record<string, string> = answers) =>
    useComponent('modal', (await open(member)).modal.custom_id, member, values);
  const last = () => [...posts.values()].at(-1);
  const text = () => JSON.stringify(last()?.embeds);
  const click = (index = 0, { member } = boss) =>
    useComponent('button', last()?.components[0]?.components[index]?.custom_id ?? '', member);
  const ready = () => updateGuildConfig(guild.id, { applicationsChannel: staff.id });
  return {
    ...{ put, guild, addMember, addRole, addChannel, boss, publicChannel, staff, posts, manage },
    ...{ useComponent, form, open, answers, candidate, last, text, click, ready },
  };
}

describe('candidater', () => {
  it('va du formulaire au rôle, et prévient le candidat', async () => {
    const { put, guild, addMember, addRole, manage, candidate, posts, last, text, click, ready } =
      await setup();
    const zoe = addMember();
    await expect(candidate(zoe.member)).rejects.toThrow('pas ouvertes');
    await ready();
    const role = addRole();
    expect((await manage('role', { position: 'Animateur', role })).text).toContain('recevra');
    const sent = await candidate(zoe.member, {
      answer0: '18 ans',
      answer1: '[ici](https://exemple.fr)',
    });
    expect(sent.text).toContain('Candidature n°1 envoyée');
    expect(posts.size).toBe(1);
    expect(last()?.embeds[0]?.fields).toEqual([
      expect.objectContaining({ name: 'Quel âge as-tu ?', value: '18 ans' }),
      // Le bot ne doit pas cacher une adresse sous un autre texte.
      expect.objectContaining({ name: 'Pourquoi toi ?', value: '[ici]\u200b(https://exemple.fr)' }),
    ]);
    await expect(candidate(zoe.member)).rejects.toThrow('déjà candidaté');

    expect((await click()).text).toMatch(/n°1 acceptée, avec le rôle.*prévenu en privé/);
    expect(put.mock.calls.map(([route]) => route)).toEqual([
      `/guilds/${guild.id}/members/${zoe.member.id}/roles/${role.id}`,
    ]);
    expect(zoe.send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('est acceptée'));
    expect(text()).toContain('✅ Acceptée');
    // Les réponses ne sont que dans ce message : elles doivent survivre à la mise à jour.
    expect(text()).toContain('18 ans');
    expect(last()?.components).toEqual([]);
    expect(await findApplication(guild.id, { number: 1 })).toMatchObject({ status: ACCEPTED });
  });

  it('refuse avec une raison, puis change d’avis', async () => {
    const { addMember, candidate, click, useComponent, boss, ready, text, last } = await setup();
    await ready();
    const zoe = addMember();
    await candidate(zoe.member);
    const accept = last()?.components[0]?.components[0]?.custom_id ?? '';
    const { modal } = await click(1);
    const refuse = () =>
      useComponent('modal', modal.custom_id, boss.member, { reason: 'Trop jeune' });
    expect((await refuse()).text).toContain('refusée');
    // Le candidat sait quand recommencer, sans l'apprendre par un second refus.
    expect(zoe.send).toHaveBeenLastCalledWith(
      expect.stringMatching(/pas retenue[^]*Trop jeune[^]*retenter ta chance <t:\d+:R>/),
    );
    expect(text()).toContain('Trop jeune');
    await expect(refuse()).rejects.toThrow('**Accepter finalement**');
    // Bouton d'un message pas encore à jour : il n'annule pas le refus d'un autre.
    await expect(useComponent('button', accept, boss.member)).rejects.toThrow('déjà refusée');

    expect((await click()).text).toContain('acceptée');
    expect(text()).not.toContain('Trop jeune');
    expect(zoe.send).toHaveBeenLastCalledWith(expect.stringContaining("L'équipe va te contacter"));
  });

  it('montre une longue question en entier, et tient dans les limites de Discord', async () => {
    const question = 'é'.repeat(100);
    const { addMember, open, candidate, ready, last, click, useComponent, boss } = await setup(
      Array.from({ length: 5 }, () => question).join('\n'),
    );
    await ready();
    const { member } = addMember();
    const { modal } = await open(member);
    expect(modal.components).toHaveLength(5);
    expect(modal.components[1]).toMatchObject({ label: 'Question 2', description: question });
    await candidate(
      member,
      Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`answer${i}`, ']('.repeat(400)])),
    );
    await useComponent('modal', (await click(1)).modal.custom_id, boss.member, {
      reason: ']('.repeat(150),
    });
    const embeds = last()?.embeds ?? [];
    const size = embeds
      .flatMap(({ title = '', description = '', fields = [] }) => [
        title + description,
        ...fields.map(({ name, value }) => name + value),
      ])
      .join('').length;
    expect(size).toBeGreaterThan(4500);
    expect(size).toBeLessThan(6000);
  });

  it('notifie le rôle choisi, et lui seul', async () => {
    const { guild, staff, addMember, addRole, candidate, last } = await setup();
    const role = addRole();
    await updateGuildConfig(guild.id, {
      applicationsChannel: staff.id,
      applicationsRole: role.id,
    });
    await candidate(addMember().member, { answer0: '@everyone', answer1: 'a' });
    expect(last()?.content).toBe(`<@&${role.id}>`);
    expect(last()?.allowed_mentions).toMatchObject({ roles: [role.id] });
    expect(last()?.allowed_mentions?.parse ?? []).toEqual([]);
  });

  it("ne promet pas de seconde chance pour un poste fermé, et garde les tirets d'un nom", async () => {
    const { guild, addMember, candidate, ready, manage, text } = await setup();
    await ready();
    const form = await createForm(guild.id, { name: '_Modo_', questions: 'a' });
    const zoe = addMember();
    await candidate(zoe.member);
    await addApplication(
      { guildId: guild.id, formId: form.id, version: 1, userId: zoe.member.id, channelId: '1' },
      () => Promise.resolve({ id: snowflake(), delete: ok }),
    );
    await setForm(form, { open: false });
    await manage('reject', { number: 2 });
    const [message] = zoe.send.mock.lastCall ?? [];
    expect(message).toContain('**\\_Modo\\_**');
    expect(message).not.toContain('retenter');
    expect(text()).toContain('Animateur');
  });

  it("n'envoie pas vers une liste vide quand tous les postes sont fermés", async () => {
    const { guild, form, ready } = await setup();
    await ready();
    const find = (name: string) => getForm(guild.id, name, { onlyOpen: true });
    await expect(find('inconnu')).rejects.toThrow('dans la liste');
    await setForm(form, { open: false });
    await expect(find('inconnu')).rejects.toThrow("Aucune candidature n'est ouverte");
    // L'équipe, elle, voit aussi les postes fermés dans sa liste.
    await expect(getForm(guild.id, 'inconnu')).rejects.toThrow('dans la liste');
    expect((await find('animateur')).id).toBe(form.id);
  });

  it('refuse une réponse vide, un poste modifié et un salon devenu public', async () => {
    const { guild, form, staff, addMember, open, answers, candidate, useComponent, ready, posts } =
      await setup();
    await ready();
    const { member } = addMember();
    await expect(candidate(member, { ...answers, answer1: '  ' })).rejects.toThrow(
      'manque une réponse',
    );
    const { modal } = await open(member);
    await updateForm(guild.id, form.id, 1, { name: 'Animateur', questions: 'Nouvelle ?' });
    await expect(useComponent('modal', modal.custom_id, member, answers)).rejects.toThrow(
      'a changé ce poste',
    );
    staff.permissionOverwrites.cache.delete(guild.id);
    await expect(candidate(member)).rejects.toThrow('mal réglé');
    expect(posts.size).toBe(0);
  });
});

describe('répondre à une candidature', () => {
  it('le réserve à qui gère le serveur, voit le salon et n’est pas le candidat', async () => {
    const { addMember, candidate, click, ready, boss, manage, guild } = await setup();
    await ready();
    await candidate(boss.member);
    await expect(click()).rejects.toThrow('ta propre candidature');
    await expect(click(1)).rejects.toThrow('ta propre candidature');
    await expect(click(0, addMember())).rejects.toThrow('Gérer le serveur');
    const other = addMember([ManageGuild]);
    await expect(click(0, other)).rejects.toThrow('pas accès au salon');
    // `/applications view` la compte : la liste ne doit pas dire qu'il n'y en a aucune.
    const { text } = await manage('list', {}, other);
    expect(text).toContain('1 candidature en attente dans un salon que tu ne vois pas');
    expect(text).not.toContain('n°1');
    expect((await manage('list')).text).toContain('n°1');
    // Le propriétaire n'a personne au-dessus de lui à qui demander.
    guild.ownerId = boss.member.id;
    expect((await click()).text).toContain('acceptée');
  });

  it('laisse en attente si le rôle ne peut pas être donné, ou si le candidat est parti', async () => {
    const { put, guild, form, addMember, addRole, candidate, click, ready, manage } = await setup();
    await ready();
    const zoe = addMember();
    await candidate(zoe.member);
    await setForm(form, { roleId: snowflake() });
    await expect(click()).rejects.toThrow("n'existe plus");
    await setForm(form, { roleId: addRole([BanMembers]).id });
    await expect(click()).rejects.toThrow('permissions sensibles');
    await setForm(form, { roleId: addRole().id });
    put.mockRejectedValueOnce(apiError(RESTJSONErrorCodes.MissingPermissions, 403));
    await expect(click()).rejects.toThrow('Erreur');
    expect(zoe.send).not.toHaveBeenCalled();
    guild.members.cache.delete(zoe.member.id);
    await expect(click()).rejects.toThrow('a quitté le serveur');
    expect(await findApplication(guild.id, { number: 1 })).toMatchObject({ status: PENDING });
    expect((await manage('reject', { number: 1 })).text).toContain('ne peut pas être prévenu');
  });

  it('marche encore par numéro si le message est supprimé, et le dit', async () => {
    const { addMember, candidate, ready, manage, posts } = await setup();
    await ready();
    const zoe = addMember();
    await candidate(zoe.member);
    posts.clear();
    zoe.send.mockRejectedValue(new Error('Messages privés fermés'));
    const { text } = await manage('accept', { number: 1 });
    expect(text).toContain('peut-être été supprimé');
    expect(text).toContain('messages privés sont fermés');
    await expect(manage('accept', { number: 9 })).rejects.toThrow("n'existe pas");
  });
});

describe('/applications', () => {
  it('refuse un salon public et un rôle que le membre ne peut pas distribuer', async () => {
    const { guild, manage, publicChannel, staff, addMember, addRole } = await setup();
    await expect(manage('settings', { channel: publicChannel })).rejects.toThrow(
      'visible par tous',
    );
    const role = addRole();
    expect((await manage('settings', { channel: staff, role })).text).toContain('arriveront');
    // Sans l'option, le rôle reste.
    await manage('settings', { channel: staff });
    expect((await getGuildSettings(guild.id)).config).toMatchObject({
      applicationsChannel: staff.id,
      applicationsRole: role.id,
    });
    const give = (chosen: unknown, member = addMember([ManageGuild])) =>
      manage('role', { position: 'Animateur', role: chosen }, member);
    await expect(give(role)).rejects.toThrow('Gérer les rôles');
    const high = addRole([], 8);
    await expect(give(high, addMember([ManageGuild, ManageRoles]))).rejects.toThrow('supérieur');
  });

  it('crée, ferme, rouvre et supprime un poste, avec son bouton', async () => {
    const { manage, useComponent, boss, addMember, last, candidate, ready } = await setup();
    const { modal } = await manage('create');
    const write = { name: 'Graphiste', questions: 'Ton portfolio ?' };
    await expect(useComponent('modal', modal.custom_id, addMember().member, write)).rejects.toThrow(
      'Gérer le serveur',
    );
    expect((await useComponent('modal', modal.custom_id, boss.member, write)).text).toContain(
      'avec 1 question',
    );
    // Sans salon, le poste semblerait prêt alors que chaque membre serait refusé.
    const second = { ...write, name: 'Autre' };
    expect((await useComponent('modal', modal.custom_id, boss.member, second)).text).toContain(
      'Personne ne peut encore candidater',
    );
    await manage('delete', { position: 'Autre' });
    const early = await manage('panel', { position: 'graphiste' });
    expect(early.text).toContain('Personne ne peut encore candidater');
    expect(early.text).not.toContain('Ce poste est fermé');
    const button = last()?.components[0]?.components[0]?.custom_id ?? '';
    await ready();
    const zoe = addMember().member;
    const press = () => useComponent('button', button, zoe);
    expect((await press()).modal.title).toBe('Candidature : Graphiste');
    expect((await manage('close', { position: 'Graphiste' })).text).toContain('🔴');
    await expect(press()).rejects.toThrow('fermées');
    expect((await manage('panel', { position: 'Graphiste' })).text).toContain('Ce poste est fermé');
    await manage('open', { position: 'Graphiste' });
    await press();
    await candidate(zoe);
    expect((await manage('delete', { position: 'Animateur' })).text).toContain(
      '1 candidature attend encore',
    );
    await manage('delete', { position: 'Graphiste' });
    await expect(press()).rejects.toThrow("n'est plus proposé");
    expect((await manage('view')).text).toContain('Aucun poste');
  });

  it('ne propose aux membres que les postes ouverts', async () => {
    const { guild, form } = await setup();
    const respond = vi.fn((_choices: { name: string }[]) => Promise.resolve());
    const suggest = async (command: Command) => {
      const getFocused = (full?: boolean) => (full ? { name: 'position', value: 'ANIM' } : 'ANIM');
      await command.autocomplete?.({
        ...{ guildId: guild.id, options: { getFocused }, respond },
      } as unknown as AutocompleteInteraction<'cached'>);
      return respond.mock.lastCall?.[0].map(({ name }) => name);
    };
    expect(await suggest(apply)).toEqual(['Animateur']);
    await setForm(form, { open: false });
    expect(await suggest(apply)).toEqual([]);
    expect(await suggest(applications)).toEqual(['Animateur']);
  });
});
