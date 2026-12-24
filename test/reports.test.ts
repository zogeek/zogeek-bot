import {
  ApplicationCommandType,
  Collection,
  DiscordAPIError,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type APIEmbed,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type MessageContextMenuCommandInteraction,
  type ModalSubmitInteraction,
  type PermissionResolvable,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { getGuildSettings, updateGuildConfig } from '../src/core/guild-settings';
import type { Command } from '../src/core/module';
import { Registry } from '../src/core/registry';
import { prisma } from '../src/database/client';
import { ReportStatus } from '../src/generated/prisma/client';
import { DAY_MS } from '../src/lib/duration';
import { modules } from '../src/modules';
import { reportsModule } from '../src/modules/reports';
import { report } from '../src/modules/reports/commands/report';
import { reports } from '../src/modules/reports/commands/reports';
import { reportMessageAction } from '../src/modules/reports/message-action';
import {
  KEEP_DAYS,
  MAX_PER_DAY,
  addReport,
  closeReport,
  findReport,
  forgetReporters,
  reopenReport,
  type NewReport,
} from '../src/modules/reports/report.service';
import { realGuild } from './discord';
import { race, snowflake } from './helpers';

const { ViewChannel, SendMessages, ModerateMembers, ManageGuild } = PermissionFlagsBits;
const ok = () => Promise.resolve();

function service() {
  const guildId = snowflake();
  const publish = vi.fn(() => Promise.resolve({ id: snowflake(), delete: ok }));
  const add = (data: Partial<NewReport> = {}, send = publish) =>
    addReport(
      {
        guildId,
        channelId: snowflake(),
        reporterId: snowflake(),
        targetId: snowflake(),
        reason: 'Insultes',
        ...data,
      },
      send,
    );
  return { guildId, publish, add };
}

describe('signalements : accès simultanés', () => {
  it('numérote sans doublon', async () => {
    const { add } = service();
    const added = await Promise.all(Array.from({ length: 6 }, () => add()));
    expect(added.map(({ report: { number } }) => number).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('regroupe les signalements du même message en un seul', async () => {
    const { guildId, publish, add } = service();
    const message = { id: snowflake(), channelId: snowflake() };
    const added = await Promise.all(Array.from({ length: 6 }, () => add({ message })));
    expect(added.filter(({ joined }) => !joined)).toHaveLength(1);
    expect(publish).toHaveBeenCalledOnce();
    expect(await prisma.reportEntry.count({ where: { report: { guildId } } })).toBe(6);
  });

  it('ne compte un membre qu’une fois, pour un message comme pour une personne', async () => {
    const { add } = service();
    const reporterId = snowflake();
    const message = { id: snowflake(), channelId: snowflake() };
    expect(await race(5, () => add({ reporterId, message }))).toBe(1);
    const targetId = snowflake();
    expect(await race(5, () => add({ reporterId, targetId }))).toBe(1);
  });

  it('respecte la limite par jour, même en rafale', async () => {
    const { add } = service();
    const reporterId = snowflake();
    expect(await race(MAX_PER_DAY + 4, () => add({ reporterId }))).toBe(MAX_PER_DAY);
    await expect(add({ reporterId })).rejects.toThrow('24 heures');
  });

  it('ne retient qu’une décision, puis se rouvre une fois', async () => {
    const { guildId, add } = service();
    const { report: created } = await add();
    expect(await race(5, () => closeReport(created, ReportStatus.RESOLVED, snowflake()))).toBe(1);
    expect(await race(5, () => reopenReport(created))).toBe(1);
    expect(await findReport(guildId, { number: 1 })).toMatchObject({
      status: ReportStatus.OPEN,
      handledBy: null,
      handledAt: null,
    });
  });

  it('n’ajoute personne à un signalement en train d’être traité', async () => {
    const { add } = service();
    const message = { id: snowflake(), channelId: snowflake() };
    const { report: created } = await add({ message });
    const late = await Promise.allSettled([
      closeReport(created, ReportStatus.RESOLVED, snowflake()),
      ...Array.from({ length: 4 }, () => add({ message })),
    ]);
    const { handledAt } = await prisma.report.findUniqueOrThrow({ where: { id: created.id } });
    expect(handledAt).not.toBeNull();
    const joined = late.slice(1).filter(({ status }) => status === 'fulfilled').length;
    expect(await prisma.reportEntry.count({ where: { reportId: created.id } })).toBe(1 + joined);
    await expect(add({ message })).rejects.toThrow('déjà examiné');
  });

  it('attend une décision en cours au lieu d’ajouter un auteur que personne ne préviendrait', async () => {
    const { add } = service();
    const message = { id: snowflake(), channelId: snowflake() };
    const { report: created } = await add({ message });
    let late: Promise<unknown> = Promise.resolve();
    await prisma.$transaction(async (tx) => {
      await tx.report.update({
        where: { id: created.id },
        data: { status: ReportStatus.RESOLVED, handledAt: new Date() },
      });
      late = add({ message }).catch((error: unknown) => error);
      // Le temps que l'autre transaction arrive au verrou.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(String(await late)).toContain('déjà examiné');
    expect(await prisma.reportEntry.count({ where: { reportId: created.id } })).toBe(1);
  });
});

describe('signalements : enregistrement', () => {
  it('ne garde rien si Discord refuse le message', async () => {
    const { guildId, add } = service();
    await expect(
      add(
        {},
        vi.fn(() => Promise.reject(new Error('Discord'))),
      ),
    ).rejects.toThrow('Discord');
    expect(await prisma.report.count({ where: { guildId } })).toBe(0);
  });

  it('ne trouve pas le signalement d’un autre serveur', async () => {
    const { report: created } = await service().add();
    await expect(findReport(snowflake(), { id: created.id })).rejects.toThrow("n'existe pas");
  });

  it('efface auteurs et raisons longtemps après la décision, sans réutiliser le numéro', async () => {
    const { guildId, add } = service();
    const { report: old } = await add();
    const { report: open } = await add();
    const { report: recent } = await add();
    await closeReport(old, ReportStatus.RESOLVED, snowflake());
    await closeReport(recent, ReportStatus.RESOLVED, snowflake());
    const past = (days: number) => new Date(Date.now() - days * DAY_MS);
    await prisma.report.update({
      where: { id: old.id },
      data: { handledAt: past(KEEP_DAYS + 1) },
    });
    await prisma.report.update({ where: { id: open.id }, data: { createdAt: past(400) } });
    await forgetReporters();
    const left = await prisma.reportEntry.findMany({ where: { report: { guildId } } });
    expect(left.map(({ reportId }) => reportId).sort()).toEqual([open.id, recent.id].sort());
    expect((await add()).report.number).toBe(4);
  });
});

const unknownMessage = () =>
  new DiscordAPIError(
    { code: RESTJSONErrorCodes.UnknownMessage, message: 'Erreur' },
    RESTJSONErrorCodes.UnknownMessage,
    404,
    'GET',
    '',
    {},
  );

interface Post {
  content?: string;
  embeds: APIEmbed[];
  components: { components: { custom_id: string }[] }[];
  allowed_mentions?: { roles?: string[]; parse?: string[] };
}

/** Vrai serveur discord.js avec un salon public, un salon d'équipe, et un faux Discord derrière. */
function setup() {
  const { client, guild, receive } = realGuild();
  const everyone = guild.roles.everyone;
  everyone.permissions = new PermissionsBitField([ViewChannel, SendMessages]).freeze();
  const me = client.user?.id ?? '';
  const addChannel = (overwrites: unknown[] = []) => {
    const id = snowflake();
    receive('ChannelCreate', {
      id,
      guild_id: guild.id,
      name: 'salon',
      type: 0,
      position: 1,
      permission_overwrites: overwrites,
    });
    const channel = guild.channels.cache.get(id);
    if (!channel?.isTextBased() || channel.isThread()) throw new Error('Salon attendu');
    return channel;
  };
  const addMember = (
    { id = snowflake(), bot = false } = {},
    permissions: PermissionResolvable = [],
  ) => {
    const roleId = snowflake();
    receive('GuildRoleCreate', {
      guild_id: guild.id,
      role: {
        id: roleId,
        name: 'rôle',
        permissions: String(PermissionsBitField.resolve(permissions)),
        position: 1,
        color: 0,
        colors: {},
      },
    });
    const members = guild.members as unknown as { _add(data: unknown): { id: string } };
    members._add({
      user: { id, username: 'zoé', discriminator: '0', avatar: null, bot },
      roles: [roleId],
      joined_at: new Date().toISOString(),
    });
    const member = guild.members.cache.get(id);
    if (!member) throw new Error('Membre attendu');
    const send = vi.spyOn(member, 'send').mockResolvedValue({} as never);
    return { member, send };
  };
  addMember({ id: me, bot: true }, PermissionsBitField.All);
  const moderator = addMember({}, [ModerateMembers, ManageGuild]);
  const publicChannel = addChannel();
  const staff = addChannel([
    { id: guild.id, type: OverwriteType.Role, allow: '0', deny: String(ViewChannel) },
    { id: moderator.member.id, type: OverwriteType.Member, allow: String(ViewChannel), deny: '0' },
  ]);

  const posts = new Map<string, Post>();
  const raw = (id: string, channelId = '', post?: Post) => ({
    id,
    channel_id: channelId,
    guild_id: guild.id,
    author: { id: me, username: 'bot', discriminator: '0' },
    type: 0,
    content: post?.content ?? '',
    timestamp: new Date().toISOString(),
    attachments: [],
    mentions: [],
    embeds: post?.embeds ?? [],
  });
  const parts = (route: string) => route.split('/');
  Object.assign(client.rest, {
    get: vi.fn((route: string) => {
      const id = parts(route).at(-1) ?? '';
      const post = posts.get(id);
      return post
        ? Promise.resolve(raw(id, parts(route)[2], post))
        : Promise.reject(unknownMessage());
    }),
    post: vi.fn((route: string, { body }: { body: Post }) => {
      const id = snowflake();
      posts.set(id, body);
      return Promise.resolve(raw(id, parts(route)[2], body));
    }),
    patch: vi.fn((route: string, { body }: { body: Post }) => {
      const id = parts(route).at(-1) ?? '';
      if (!posts.has(id)) return Promise.reject(unknownMessage());
      posts.set(id, { ...posts.get(id), ...body });
      return Promise.resolve(raw(id, parts(route)[2], body));
    }),
  });

  type Member = ReturnType<typeof addMember>['member'];
  const base = (member: Member) => {
    const editReply = vi.fn((_message: unknown) => Promise.resolve());
    const fake = { guild, guildId: guild.id, member, user: member.user, deferReply: ok, editReply };
    const answer = () => JSON.stringify(editReply.mock.lastCall?.[0]);
    return { fake, answer };
  };
  const command = async (target: Command, member: Member, options: Record<string, unknown>) => {
    const { fake, answer } = base(member);
    const read = (name: string) => options[name] ?? null;
    await target.execute({
      ...fake,
      options: {
        getSubcommand: () => options.subcommand,
        getChannel: read,
        getRole: read,
        getUser: read,
        getString: read,
        getInteger: read,
      },
    } as unknown as ChatInputCommandInteraction<'cached'>);
    return answer();
  };
  const manage = (options: Record<string, unknown>, member = moderator.member) =>
    command(reports, member, options);
  const signal = (member: Member, user: unknown, reason = 'Il insulte en privé') =>
    command(report, member, { user, reason });

  const message = (author: Member, content = 'Une insulte') => {
    const id = snowflake();
    return {
      id,
      channelId: publicChannel.id,
      author: author.user,
      content,
      attachments: new Collection([['1', { name: 'capture.png' }]]),
      createdAt: new Date(),
      messageSnapshots: new Collection(),
      stickers: new Collection(),
      poll: null,
    };
  };
  const openForm = async (member: Member, targetMessage: ReturnType<typeof message>) => {
    const showModal = vi.fn((_modal: { toJSON(): { custom_id: string } }) => Promise.resolve());
    await reportMessageAction.execute({
      ...base(member).fake,
      targetMessage,
      showModal,
    } as unknown as MessageContextMenuCommandInteraction<'cached'>);
    return showModal.mock.calls[0]?.[0].toJSON().custom_id ?? '';
  };
  const component = (customId: string) => {
    const [, id = '', ...args] = customId.split(':');
    return { found: reportsModule.components?.find((item) => item.id === id), args };
  };
  const sendForm = async (member: Member, customId: string, reason = '') => {
    const { found, args } = component(customId);
    if (found?.kind !== 'modal') throw new Error('Formulaire attendu');
    const { fake, answer } = base(member);
    await found.execute(
      {
        ...fake,
        fields: { getTextInputValue: () => reason },
      } as unknown as ModalSubmitInteraction<'cached'>,
      args,
    );
    return answer();
  };
  const signalMessage = async (
    member: Member,
    target: ReturnType<typeof message>,
    reason?: string,
  ) => sendForm(member, await openForm(member, target), reason);
  /** Clique sur un bouton du dernier signalement publié. */
  const click = async (index: number, member = moderator.member) => {
    const customId = last()?.components[0]?.components[index]?.custom_id ?? '';
    const { found, args } = component(customId);
    if (found?.kind !== 'button') throw new Error(`Bouton attendu : ${customId}`);
    const { fake, answer } = base(member);
    await found.execute(fake as unknown as ButtonInteraction<'cached'>, args);
    return answer();
  };
  const last = () => [...posts.values()].at(-1);
  const text = () => JSON.stringify(last()?.embeds);
  const open = () => updateGuildConfig(guild.id, { reportsChannel: staff.id });
  return {
    guild,
    addMember,
    addChannel,
    moderator,
    publicChannel,
    staff,
    posts,
    manage,
    signal,
    message,
    openForm,
    sendForm,
    signalMessage,
    click,
    last,
    text,
    open,
  };
}

describe('/reports settings', () => {
  it('refuse un salon visible par tous, et demande de gérer le serveur', async () => {
    const { guild, addMember, publicChannel, staff, manage } = setup();
    await expect(manage({ subcommand: 'settings', channel: publicChannel })).rejects.toThrow(
      'visible par tous',
    );
    const { member } = addMember({}, [ModerateMembers]);
    await expect(manage({ subcommand: 'settings', channel: staff }, member)).rejects.toThrow(
      'Gérer le serveur',
    );
    const role = [...guild.roles.cache.values()].at(-1);
    expect(await manage({ subcommand: 'settings', channel: staff, role })).toContain(
      'Les signalements arriveront',
    );
    // Sans l'option, le rôle reste.
    await manage({ subcommand: 'settings', channel: staff });
    const { config } = await getGuildSettings(guild.id);
    expect(config).toMatchObject({ reportsChannel: staff.id, reportsRole: role?.id });
    await manage({ subcommand: 'disable' });
    expect((await getGuildSettings(guild.id)).config).toMatchObject({
      reportsChannel: null,
      reportsRole: null,
    });
  });
});

describe('signaler', () => {
  it('va du clic droit à la réponse, puis se rouvre', async () => {
    const { addMember, open, message, signalMessage, last, text, click, posts } = setup();
    const [zoe, author] = [addMember(), addMember()];
    const insult = message(author.member, 'Clique [ici](https://exemple.fr)');
    await expect(signalMessage(zoe.member, insult)).rejects.toThrow('pas ouverts');
    await open();
    expect(await signalMessage(zoe.member, insult, 'Lien piégé')).toContain('signalement n°1');
    expect(posts.size).toBe(1);
    expect(text()).toContain('Lien piégé');
    expect(text()).toContain('capture.png');
    // Le bot ne doit pas cacher une adresse sous un autre texte.
    expect(last()?.embeds[1]?.description).not.toContain('](');
    expect(last()?.allowed_mentions).toMatchObject({ parse: [] });
    expect(author.send).not.toHaveBeenCalled();

    expect(await click(0)).toMatch(/n°1 traité.*📨 1 auteur prévenu en privé\./);
    expect(zoe.send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('a traité'));
    // De quoi se souvenir du signalement, des jours après.
    const [sent] = zoe.send.mock.calls[0] ?? [];
    expect(sent).toContain(author.member.id);
    expect(sent).toContain(`${insult.channelId}/${insult.id}`);
    expect(text()).toContain('✅ Traité');
    // La copie du message signalé reste après une mise à jour.
    expect(last()?.embeds[1]?.description).toContain('exemple.fr');

    await click(0);
    expect(text()).toContain('À traiter');
    await click(1);
    expect(text()).toContain('Sans suite');
    expect(zoe.send).toHaveBeenLastCalledWith(expect.stringContaining('pas suite'));
  });

  it('ne laisse pas une raison sur plusieurs lignes imiter celle d’un autre auteur', async () => {
    const { addMember, open, message, signalMessage, last, manage } = setup();
    await open();
    const victim = addMember().member;
    const forged = `Insultes\n• <@${victim.id}> : faux\r\n\n**n°7** · faux`;
    await signalMessage(addMember().member, message(addMember().member), forged);
    const lines = last()?.embeds[0]?.description?.split(/[\r\n]+/) ?? [];
    expect(lines.filter((line) => line.startsWith('•'))).toHaveLength(1);
    // Le texte reste lisible, sur plusieurs lignes, en citation.
    expect(lines).toContain(`> • <@${victim.id}> : faux`);
    expect(await manage({ subcommand: 'list' })).toContain(
      `Insultes • <@${victim.id}> : faux **n°7** · faux`,
    );
  });

  it('notifie le rôle choisi, et lui seul', async () => {
    const { guild, staff, addMember, signal, last } = setup();
    const role = snowflake();
    await updateGuildConfig(guild.id, { reportsChannel: staff.id, reportsRole: role });
    await signal(addMember().member, addMember().member.user, '@everyone regardez');
    expect(last()?.content).toBe(`<@&${role}>`);
    expect(last()?.allowed_mentions).toEqual(expect.objectContaining({ roles: [role] }));
    expect(last()?.allowed_mentions?.parse ?? []).toEqual([]);
  });

  it('réunit plusieurs auteurs sur le même message, et tient dans les limites', async () => {
    const { addMember, open, message, signalMessage, last, posts, click } = setup();
    await open();
    const target = message(addMember().member, 'x'.repeat(4000));
    const authors = Array.from({ length: 12 }, () => addMember());
    await Promise.all(authors.map(({ member }) => signalMessage(member, target, 'y'.repeat(1000))));
    expect(posts.size).toBe(1);
    const embeds = last()?.embeds ?? [];
    expect(embeds[0]?.description).toContain('Signalé par 12 membres');
    expect(embeds[0]?.description).toContain('… et 2 autres');
    expect(JSON.stringify(embeds).length).toBeLessThan(6000);
    for (const { description = '' } of embeds) expect(description.length).toBeLessThan(4096);
    expect(await click(0)).toContain(
      "10 auteurs prévenus en privé sur 12 : je n'écris qu'aux 10 premiers.",
    );
    expect(authors.filter(({ send }) => send.mock.calls.length > 0)).toHaveLength(10);
  });

  it('publie dans le nouveau salon si le bot ne voit plus l’ancien', async () => {
    const { guild, addMember, addChannel, staff, open, message, signalMessage, posts, text } =
      setup();
    await open();
    const insult = message(addMember().member);
    await signalMessage(addMember().member, insult);
    const moved = addChannel(
      staff.permissionOverwrites.cache.map((overwrite) => overwrite.toJSON()),
    );
    await updateGuildConfig(guild.id, { reportsChannel: moved.id });
    vi.spyOn(staff.messages, 'fetch').mockRejectedValue(
      new DiscordAPIError(
        { code: RESTJSONErrorCodes.MissingAccess, message: 'Missing Access' },
        RESTJSONErrorCodes.MissingAccess,
        403,
        'GET',
        '',
        {},
      ),
    );

    expect(await signalMessage(addMember().member, insult)).toContain('Merci');
    // Sinon le second auteur serait remercié sans que l'équipe voie son signalement.
    expect(posts.size).toBe(2);
    expect(text()).toContain('Signalé par 2 membres');
    const saved = await prisma.report.findFirstOrThrow({ where: { guildId: guild.id } });
    expect(saved.channelId).toBe(moved.id);
  });

  it('publie de nouveau un signalement supprimé quand un autre membre s’y ajoute', async () => {
    const { addMember, open, message, signalMessage, posts, text, manage } = setup();
    await open();
    const target = message(addMember().member);
    await signalMessage(addMember().member, target);
    posts.clear();
    await signalMessage(addMember().member, target);
    expect(posts.size).toBe(1);
    expect(text()).toContain('Signalé par 2 membres');
    expect(text()).toContain('Une insulte');
    const [postId] = posts.keys();
    expect(await manage({ subcommand: 'list' })).toContain(postId);
  });

  it('refuse soi-même, un bot, un formulaire expiré et un salon devenu public', async () => {
    const { guild, addMember, open, message, openForm, sendForm, signal, staff, posts } = setup();
    await open();
    const { member } = addMember();
    expect(await signal(member, member.user)).toContain('toi-même');
    expect(await signal(member, addMember({ bot: true }).member.user)).toContain('bot');
    await expect(openForm(member, message(member))).rejects.toThrow('toi-même');

    // Un seul formulaire à la fois : le premier ne doit pas envoyer le message du second.
    const target = addMember().member;
    const first = await openForm(member, message(target, 'premier'));
    await openForm(member, message(target, 'second'));
    expect(await sendForm(member, first, 'Ma raison')).toMatch(/expiré.*Ma raison/);
    await expect(sendForm(member, first)).rejects.toThrow('expiré');

    staff.permissionOverwrites.cache.delete(guild.id);
    expect(await signal(member, target.user)).toMatch(/mal réglé.*Il insulte en privé/);
    expect(posts.size).toBe(0);
  });
});

describe('traiter un signalement', () => {
  it('le réserve à l’équipe qui voit le salon, sauf au modérateur visé', async () => {
    const { addMember, open, signal, click, manage, moderator } = setup();
    await open();
    await signal(addMember().member, moderator.member.user);
    await expect(click(0, addMember().member)).rejects.toThrow('Exclure temporairement');
    const outsider = addMember({}, [ModerateMembers]).member;
    await expect(manage({ subcommand: 'resolve', number: 1 }, outsider)).rejects.toThrow('accès');
    expect(await manage({ subcommand: 'list' }, outsider)).toContain('Aucun');
    await expect(click(0)).rejects.toThrow('te concerne');
    expect(await prisma.report.count({ where: { guildId: moderator.member.guild.id } })).toBe(1);
  });

  it('dit au modérateur que l’auteur n’a pas pu être prévenu', async () => {
    const { addMember, open, signal, click } = setup();
    await open();
    const zoe = addMember();
    zoe.send.mockRejectedValue(new Error('Messages privés fermés'));
    await signal(zoe.member, addMember().member.user);
    expect(await click(1)).toMatch(/sans suite.*0 auteur prévenu en privé sur 1 : 1 est parti/);
  });

  it('nomme le membre signalé, que Discord n’affiche plus s’il est parti', async () => {
    const { addMember, open, signal, text, manage } = setup();
    await open();
    const { member } = addMember();
    await signal(addMember().member, member.user);
    const named = `<@${member.id}> · **zoé**`;
    expect(text()).toContain(named);
    expect(await manage({ subcommand: 'list' })).toContain(named);
  });

  it('se choisit dans une liste, limitée aux signalements visibles', async () => {
    const { guild, addMember, open, signal, moderator, manage } = setup();
    await open();
    await signal(addMember().member, addMember().member.user, 'Première\nligne');
    await signal(addMember().member, addMember().member.user, 'Publicité');
    const choices = async (search: string, member = moderator.member) => {
      const respond = vi.fn((_list: { name: string; value: number }[]) => Promise.resolve());
      await reports.autocomplete?.({
        guildId: guild.id,
        client: guild.client,
        member,
        options: { getFocused: () => search },
        respond,
      } as unknown as AutocompleteInteraction<'cached'>);
      return respond.mock.calls[0]?.[0];
    };
    expect(await choices('')).toEqual([
      { name: 'n°1 · zoé · Première ligne', value: 1 },
      { name: 'n°2 · zoé · Publicité', value: 2 },
    ]);
    expect(await choices('publicite')).toHaveLength(1);
    expect(await choices('2')).toEqual([expect.objectContaining({ value: 2 })]);
    expect(await choices('', addMember({}, [ModerateMembers]).member)).toEqual([]);
    await manage({ subcommand: 'resolve', number: 1 });
    expect(await choices('')).toHaveLength(1);
  });

  it('dit à un membre comment ajouter un détail à son signalement', async () => {
    const { addMember, open, signal, message, signalMessage } = setup();
    await open();
    const { member } = addMember();
    const target = addMember().member;
    await signal(member, target.user);
    expect(await signal(member, target.user)).toMatch(/déjà signalé.*clic droit/);
    const insult = message(target);
    await signalMessage(member, insult);
    await expect(signalMessage(member, insult)).rejects.toThrow('utilise `/report`');
  });

  it('se traite par son numéro quand son message a disparu', async () => {
    const { addMember, open, signal, manage, posts } = setup();
    await open();
    await signal(addMember().member, addMember().member.user);
    expect(await manage({ subcommand: 'list' })).toContain('Il insulte en privé');
    posts.clear();
    expect(await manage({ subcommand: 'dismiss', number: 1 })).toMatch(
      /sans suite.*pas pu modifier/,
    );
    await expect(manage({ subcommand: 'resolve', number: 1 })).rejects.toThrow('déjà traité');
    await expect(manage({ subcommand: 'resolve', number: 9 })).rejects.toThrow("n'existe pas");
    expect(await manage({ subcommand: 'list' })).toContain('Aucun');
  });
});

describe('action du clic droit', () => {
  it('est déployée avec un nom français, dans les limites de Discord', () => {
    const payload = new Registry(modules).messageActionsPayload();
    expect(payload).toHaveLength(1);
    expect(payload[0]).toMatchObject({
      type: ApplicationCommandType.Message,
      name_localizations: { fr: "Signaler à l'équipe" },
      contexts: [0],
    });
  });
});
