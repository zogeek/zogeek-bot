import {
  AutoModerationActionType,
  AutoModerationRuleTriggerType,
  Collection,
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type GuildBasedChannel,
  type GuildMember,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import type { Command } from '../src/core/module';
import { updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { FILTERS } from '../src/modules/security/automod';
import { assertAllowedText, matchesKeyword } from '../src/modules/security/blocked-text';
import { suggest } from '../src/modules/suggestions/commands/suggest';
import { poll } from '../src/modules/utility/commands/poll';
import { reminder } from '../src/modules/utility/commands/reminder';
import { snowflake } from './helpers';

const { ManageGuild } = PermissionFlagsBits;

const makeRule = (metadata: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  enabled: true,
  triggerType: AutoModerationRuleTriggerType.Keyword,
  triggerMetadata: { keywordFilter: [], regexPatterns: [], allowList: [], ...metadata },
  actions: [{ type: AutoModerationActionType.BlockMessage }],
  exemptRoles: new Collection(),
  exemptChannels: new Collection(),
  ...extra,
});

function setup(rules: ReturnType<typeof makeRule>[], { canRead = true, manager = false } = {}) {
  const fetch = vi.fn(() => Promise.resolve(new Collection(rules.map((rule, i) => [i, rule]))));
  const guild = {
    id: snowflake(),
    members: { me: { permissions: new PermissionsBitField(canRead ? ManageGuild : 0n) } },
    autoModerationRules: { fetch },
    channels: { cache: new Map() },
  };
  const member = {
    id: snowflake(),
    guild,
    permissions: new PermissionsBitField(manager ? ManageGuild : 0n),
    roles: { cache: new Collection([['vip', {}]]) },
  } as unknown as GuildMember;
  const channel = {
    id: 'salon',
    parentId: 'categorie',
    guild,
    isThread: () => false,
    isSendable: () => true,
    permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
    send: vi.fn(() => Promise.resolve({ id: snowflake(), delete: () => Promise.resolve() })),
  };
  const check = (...texts: string[]) =>
    assertAllowedText(member, channel as unknown as GuildBasedChannel, texts);
  return { guild, member, channel, fetch, check };
}

describe('commande qui ne peut pas répondre avant la lecture des règles', () => {
  it('refuse clairement si Discord est trop lent, au lieu de laisser expirer la commande', async () => {
    const { member, channel, fetch } = setup([makeRule({ keywordFilter: ['chat'] })]);
    const check = () =>
      assertAllowedText(member, channel as unknown as GuildBasedChannel, ['bonjour'], {
        maxWaitMs: 20,
      });
    await expect(check()).resolves.toBeUndefined();
    fetch.mockReturnValueOnce(new Promise(() => {}));
    await expect(check()).rejects.toThrow('trop de temps');
  });
});

describe('mots interdits par AutoMod', () => {
  it.each([
    ['chat', 'Un CHAT noir', true],
    ['chat', 'un chaton', false],
    ['chat', 'achat', false],
    ['chat', 'achat du chat', true],
    ['chat*', 'un chaton', true],
    ['chat*', 'achat', false],
    ['*chat', 'un achat', true],
    ['*chat', 'un chaton', false],
    ['*chat*', 'des achats', true],
    ['gros mot', 'un gros mot !', true],
    ['été', "l'été dernier", true],
    ['t', 'été', false],
    ['*', 'nimporte', false],
  ])('« %s » dans « %s » : %s', (keyword, text, expected) => {
    expect(matchesKeyword(keyword, text)).toBe(expected);
  });

  it("refuse un mot interdit et une invitation, dans n'importe lequel des textes", async () => {
    const { check } = setup([
      makeRule({ keywordFilter: ['*arnaque*'] }),
      makeRule(FILTERS.invitations.trigger.triggerMetadata),
    ]);
    await check('Un salon musique', 'Oui');
    await expect(check('Oui', 'Super Arnaque')).rejects.toThrow('interdit');
    await expect(check('viens sur Discord.gg/abc')).rejects.toThrow('interdit');
    await expect(check('https://discord.com/invite/abc')).rejects.toThrow('interdit');
  });

  it('suit les exceptions de la règle', async () => {
    const words = { keywordFilter: ['*chat*'] };
    const allowed = [
      setup([makeRule(words, { enabled: false })]),
      setup([makeRule(words, { actions: [{ type: AutoModerationActionType.SendAlertMessage }] })]),
      setup([makeRule(words, { exemptRoles: new Collection([['vip', undefined]]) })]),
      setup([makeRule(words, { exemptChannels: new Collection([['salon', undefined]]) })]),
      setup([makeRule({ ...words, allowList: ['achat'] })]),
      setup([makeRule(words)], { manager: true }),
      setup([makeRule(words)], { canRead: false }),
    ];
    for (const { check } of allowed) await check('un achat');
    // Une exception ne couvre pas le reste du texte.
    await expect(
      setup([makeRule({ ...words, allowList: ['achat'] })]).check('achat de chat'),
    ).rejects.toThrow('interdit');
  });

  it('laisse passer si Discord ne donne pas les règles', async () => {
    const { fetch, check } = setup([]);
    fetch.mockRejectedValueOnce(new Error('panne'));
    await check('texte');
  });

  it.each<[string, Command, string]>([
    ['/suggest', suggest, ''],
    ['/poll', poll, ''],
    ['/reminder create', reminder, 'create'],
  ])("%s ne publie pas un texte qu'AutoMod bloquerait", async (_name, command, subcommand) => {
    const { guild, member, channel } = setup([makeRule({ keywordFilter: ['arnaque'] })]);
    guild.channels.cache.set(channel.id, channel);
    await updateGuildConfig(guild.id, { suggestionsChannel: channel.id });
    const reply = vi.fn((_message: unknown) => Promise.resolve());
    const run = (text: string) =>
      command.execute({
        guild,
        guildId: guild.id,
        member,
        user: { id: member.id },
        channel,
        channelId: channel.id,
        memberPermissions: new PermissionsBitField(PermissionsBitField.All),
        options: {
          getSubcommand: () => subcommand,
          getString: (name: string) => (name === 'in' ? '1h' : text),
          getInteger: () => null,
          getBoolean: () => null,
        },
        reply,
        deferReply: () => Promise.resolve(),
        editReply: reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
    const saved = async () =>
      (await prisma.suggestion.count({ where: { guildId: guild.id } })) +
      (await prisma.scheduledTask.count({ where: { guildId: guild.id } }));

    if (command === suggest) {
      // Le refus s'affiche avec le texte, pour que le membre puisse le corriger.
      await run('une arnaque géniale');
      expect(JSON.stringify(reply.mock.lastCall)).toMatch(/interdit.*une arnaque géniale/);
      reply.mockClear();
    } else {
      await expect(run('une arnaque géniale')).rejects.toThrow('interdit');
    }
    expect(reply).not.toHaveBeenCalled();
    expect(await saved()).toBe(0);
    await run('une idée géniale');
    expect(reply).toHaveBeenCalledOnce();
  });

  it('/reminder create répond à Discord avant de lire les règles, qui peuvent tarder', async () => {
    const { guild, member, channel, fetch } = setup([]);
    const deferReply = vi.fn(() => Promise.resolve());
    const editReply = vi.fn((_message: unknown) => Promise.resolve());
    await reminder.execute({
      guild,
      guildId: guild.id,
      member,
      user: { id: member.id },
      channel,
      channelId: channel.id,
      options: {
        getSubcommand: () => 'create',
        getString: (name: string) => (name === 'in' ? '1h' : 'boire'),
      },
      reply: () => Promise.reject(new Error('Interaction expirée')),
      deferReply,
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    expect(deferReply.mock.invocationCallOrder[0]).toBeLessThan(
      fetch.mock.invocationCallOrder[0] ?? 0,
    );
    expect(JSON.stringify(editReply.mock.lastCall)).toContain("C'est noté");
  });
});
