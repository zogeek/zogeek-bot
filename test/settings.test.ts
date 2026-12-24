import {
  ChannelType,
  Collection,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import type { Command } from '../src/core/module';
import { prisma } from '../src/database/client';
import { SanctionType } from '../src/generated/prisma/client';
import { fillVariables, variableWarning } from '../src/lib/template';
import { configCommand } from '../src/modules/admin/commands/config';
import { birthdays } from '../src/modules/birthdays/commands/birthdays';
import { rewards } from '../src/modules/levels/commands/rewards';
import { MAX_REWARDS, setReward } from '../src/modules/levels/reward.service';
import { autosanction } from '../src/modules/moderation/commands/autosanction';
import { MAX_WARNS, MIN_WARNS } from '../src/modules/moderation/warn.service';
import { WORDS_RULE } from '../src/modules/security/automod';
import { security } from '../src/modules/security/commands/security';
import { suggestions } from '../src/modules/suggestions/commands/suggestions';
import { tickets } from '../src/modules/tickets/commands/tickets';
import { voicehub } from '../src/modules/voice/commands/voicehub';
import { welcome } from '../src/modules/welcome/commands/welcome';
import { snowflake } from './helpers';

/** Serveur avec un salon où le bot peut écrire, un salon fermé, un rôle sûr et un rôle trop haut. */
function fakeServer() {
  const guildId = snowflake();
  const me = { permissions: new PermissionsBitField(PermissionsBitField.All) };
  const guild = {
    id: guildId,
    name: 'Serveur',
    memberCount: 1234,
    members: { me },
    autoModerationRules: { fetch: () => Promise.resolve(new Collection()) },
    channels: { cache: new Map<string, unknown>() },
    roles: { cache: new Map<string, unknown>() },
  };
  const addChannel = (permissions: bigint) => {
    const id = snowflake();
    const channel = {
      id,
      type: ChannelType.GuildText,
      guild,
      isThread: () => false,
      permissionsFor: () => new PermissionsBitField(permissions),
      toString: () => `<#${id}>`,
    };
    guild.channels.cache.set(id, channel);
    return channel;
  };
  const addRole = (editable: boolean) => {
    const id = snowflake();
    guild.roles.cache.set(id, {
      id,
      guild,
      managed: false,
      editable,
      permissions: new PermissionsBitField(),
      toString: () => `<@&${id}>`,
    });
    return id;
  };

  const run = async (
    command: Command,
    subcommand: string,
    values: Record<string, unknown> = {},
    channel?: unknown,
  ) => {
    const get = (name: string) => values[name] ?? null;
    const reply = vi.fn((_message: string | { content?: string; embeds: EmbedBuilder[] }) =>
      Promise.resolve(),
    );
    await command.execute({
      guildId,
      guild,
      channel,
      user: { id: snowflake() },
      member: {
        id: snowflake(),
        user: { username: 'zoé' },
        guild,
        permissions: new PermissionsBitField(PermissionsBitField.All),
        roles: { highest: { comparePositionTo: () => 1 } },
      },
      options: {
        getSubcommand: () => subcommand,
        getString: get,
        getInteger: get,
        getRole: get,
        getChannel: get,
      },
      client: { registry: { modules: new Map([['logs', { label: 'Journal' }]]) } },
      deferReply: () => Promise.resolve(),
      editReply: reply,
      reply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    const [answer] = reply.mock.calls[0] ?? [];
    const message = typeof answer === 'string' ? { content: answer, embeds: [] } : answer;
    // `toJSON` applique les limites de Discord.
    const embed = message?.embeds[0]?.toJSON();
    return { content: message?.content ?? '', embed, text: JSON.stringify(embed) };
  };
  return { guildId, guild, me, addChannel, addRole, run };
}

describe('réglages devenus inutilisables', () => {
  const VIEWS: [string, Command, string][] = [
    ['/config view', configCommand, 'view'],
    ['/welcome view', welcome, 'view'],
    ['/birthdays view', birthdays, 'view'],
    ['/tickets settings', tickets, 'settings'],
    ['/voicehub view', voicehub, 'view'],
  ];

  it.each(VIEWS)('%s signale un salon supprimé', async (_name, command, subcommand) => {
    const server = fakeServer();
    expect((await server.run(command, subcommand)).text).not.toContain('⚠️');
    const id = snowflake();
    await updateGuildConfig(server.guildId, {
      logsChannel: id,
      welcomeChannel: id,
      birthdayChannel: id,
      ticketCategory: id,
      voiceHub: id,
    });
    const { text } = await server.run(command, subcommand);
    expect(text).toContain("Ce salon n'existe plus");
    expect(text).not.toContain(id);
  });

  it('signale un salon où le bot ne peut plus écrire, et rien si tout va bien', async () => {
    const server = fakeServer();
    const [open, closed] = [
      server.addChannel(PermissionsBitField.All),
      server.addChannel(PermissionsBitField.Flags.ViewChannel),
    ];
    await updateGuildConfig(server.guildId, { levelUpChannel: open.id, welcomeChannel: open.id });
    for (const command of [configCommand, welcome]) {
      const { text } = await server.run(command, 'view');
      expect(text).toContain(`<#${open.id}>`);
      expect(text).not.toContain('⚠️');
    }
    await updateGuildConfig(server.guildId, { levelUpChannel: closed.id });
    expect((await server.run(configCommand, 'view')).text).toContain('**Envoyer des messages**');
  });

  it('signale un rôle supprimé ou que le bot ne peut plus donner', async () => {
    const server = fakeServer();
    await updateGuildConfig(server.guildId, { autoRole: snowflake() });
    expect((await server.run(welcome, 'view')).text).toContain("Ce rôle n'existe plus");
    await updateGuildConfig(server.guildId, { autoRole: server.addRole(false) });
    expect((await server.run(welcome, 'view')).text).toContain('mon rôle est trop bas');
    await updateGuildConfig(server.guildId, { autoRole: server.addRole(true) });
    expect((await server.run(welcome, 'view')).text).not.toContain('⚠️');
  });

  it('/security view signale un rôle de vérification supprimé', async () => {
    const guildId = snowflake();
    await updateGuildConfig(guildId, { verifiedRole: snowflake() });
    const editReply = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
    await security.execute({
      guildId,
      guild: {
        id: guildId,
        members: { me: null },
        roles: { cache: new Map() },
        autoModerationRules: { fetch: () => Promise.resolve(new Collection()) },
      },
      options: { getSubcommand: () => 'view' },
      deferReply: () => Promise.resolve(),
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    expect(JSON.stringify(editReply.mock.calls[0]?.[0].embeds[0]?.toJSON())).toContain(
      "Ce rôle n'existe plus",
    );
  });

  it('signale un rôle de vérification que chaque nouveau membre reçoit déjà', async () => {
    const { guildId, guild, addRole, run } = fakeServer();
    const [verifiedRole, other] = [addRole(true), addRole(true)];
    await updateGuildConfig(guildId, { verifiedRole });
    const give = (id: string) => run(welcome, 'role', { role: guild.roles.cache.get(id) });
    expect((await give(other)).content).not.toContain('⚠️');
    expect((await run(security, 'view')).text).not.toContain('⚠️');

    expect((await give(verifiedRole)).content).toContain('/security verification');
    expect((await run(security, 'view')).text).toContain('/welcome role');
    // Module coupé : le rôle n'est plus donné à l'arrivée.
    await setModuleEnabled(guildId, 'welcome', false);
    expect((await run(security, 'view')).text).not.toContain('⚠️');
  });

  it('/rewards set dit quand les membres déjà au-dessus du niveau auront le rôle', async () => {
    const { guild, addRole, run } = fakeServer();
    const role = guild.roles.cache.get(addRole(true));
    const { content } = await run(rewards, 'set', { level: 5, role });
    expect(content).toContain('prochain passage de niveau');
  });

  it('/security view signale une expulsion devenue impossible, et montre les mots', async () => {
    const guildId = snowflake();
    await updateGuildConfig(guildId, { raidJoins: 10, minAccountAgeDays: 7 });
    const botId = snowflake();
    const edit = vi.fn(() => Promise.resolve());
    const rule = {
      name: WORDS_RULE,
      creatorId: botId,
      enabled: true,
      triggerMetadata: { keywordFilter: ['un', 'deux*'] },
      edit,
      delete: () => Promise.resolve(),
    };
    const run = async (subcommand: string, permissions: bigint, list: string | null = null) => {
      const editReply = vi.fn((_message: { content?: string; embeds: EmbedBuilder[] }) =>
        Promise.resolve(),
      );
      await security.execute({
        guildId,
        guild: {
          id: guildId,
          client: { user: { id: botId } },
          members: { me: { permissions: new PermissionsBitField(permissions) } },
          roles: { cache: new Map() },
          autoModerationRules: {
            fetch: () => Promise.resolve(new Collection([['1', rule]])),
          },
        },
        options: { getSubcommand: () => subcommand, getString: () => list },
        deferReply: () => Promise.resolve(),
        editReply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      const message = editReply.mock.calls[0]?.[0];
      return { content: message?.content, embed: message?.embeds[0]?.toJSON() };
    };
    const { KickMembers, ManageGuild } = PermissionsBitField.Flags;
    const healthy = await run('view', KickMembers);
    expect(JSON.stringify(healthy)).not.toContain('⚠️');
    expect(healthy.embed?.description).toContain('**🚫 2 mots interdits**\n||un, deux\\*||');
    const broken = JSON.stringify(await run('view', ManageGuild));
    expect(broken.match(/Expulser des membres/g)).toHaveLength(2);

    // Un mot oublié en refaisant la liste se voit tout de suite.
    const { content } = await run('words', KickMembers, 'un, trois');
    expect(content).toContain('Ne sont plus interdits : ||deux\\*||');
    expect(edit).toHaveBeenCalledOnce();

    // Liste la plus longue possible : `toJSON` applique les limites de Discord.
    rule.triggerMetadata.keywordFilter = Array.from({ length: 1000 }, (_, i) => `*${i}`);
    expect((await run('view', KickMembers)).embed?.description).toMatch(/…\|\|/);
    expect((await run('words', KickMembers)).content?.length).toBeLessThan(2000);
  });

  it('/config view dit quels réglages sont sans effet, car leur module est désactivé', async () => {
    const server = fakeServer();
    expect((await server.run(configCommand, 'view')).embed?.description).toBeUndefined();
    await setModuleEnabled(server.guildId, 'logs', false);
    await setModuleEnabled(server.guildId, 'tickets', false);
    const { embed } = await server.run(configCommand, 'view');
    expect(embed?.description).toContain('désactivé : **Journal**. ');
    expect(embed?.description).toContain('/modules enable');
  });

  it('/suggestions list montre le salon choisi, fermé ou supprimé', async () => {
    const server = fakeServer();
    expect((await server.run(suggestions, 'list')).text).toContain('les suggestions sont fermées');
    await updateGuildConfig(server.guildId, { suggestionsChannel: snowflake() });
    expect((await server.run(suggestions, 'list')).text).toContain("Ce salon n'existe plus");
  });

  it('/rewards list montre les rôles à corriger, dans les limites de Discord', async () => {
    const server = fakeServer();
    await setReward(server.guildId, 1, server.addRole(true));
    expect((await server.run(rewards, 'list')).text).not.toContain('⚠️');
    await setReward(server.guildId, 2, snowflake());
    expect((await server.run(rewards, 'list')).text).toContain('rôle supprimé');
    for (let level = 3; level <= MAX_REWARDS; level++) {
      await setReward(server.guildId, level, server.addRole(false));
    }
    expect((await server.run(rewards, 'list')).text).toContain('Rôles non donnés');
  });
});

it('/autosanction view affiche tous les paliers possibles', async () => {
  const server = fakeServer();
  await prisma.warnRule.createMany({
    data: Array.from({ length: MAX_WARNS - MIN_WARNS + 1 }, (_, i) => ({
      guildId: server.guildId,
      warns: MIN_WARNS + i,
      action: SanctionType.TIMEOUT,
      durationSeconds: 27 * 86_400 + 23 * 3600 + 59 * 60 + 59,
    })),
  });
  const { embed } = await server.run(autosanction, 'view');
  expect(embed?.description).toContain(`**${MIN_WARNS} avertissements**`);
  expect(embed?.description).toContain(`**${MAX_WARNS} avertissements**`);
});

describe('variables des messages', () => {
  it('remplace en une passe et laisse les inconnues', () => {
    expect(fillVariables('{a} {b} {c}', { a: '{b}', b: '2' })).toBe('{b} 2 {c}');
  });

  it('nomme chaque variable inconnue une fois, et celles qui existent', () => {
    expect(variableWarning(null, ['membre'])).toBe('');
    expect(variableWarning('Salut {membre} { } {}', ['membre'])).toBe('');
    const warning = variableWarning('{member} {member} {prénom}', ['membre']);
    expect(warning).toContain('2 variables inconnues : `{member}`, `{prénom}`');
    expect(warning).toContain('Tu peux utiliser {membre}');
  });

  it('prévient au moment du réglage, sans refuser le texte', async () => {
    const server = fakeServer();
    const channel = server.addChannel(PermissionsBitField.All);
    const wrong = await server.run(welcome, 'message', { channel, text: 'Salut {member}' });
    expect(wrong.content).toContain('`{member}`');
    const right = await server.run(welcome, 'message', { channel, text: '{membre}, {nombre}' });
    expect(right.content).not.toContain('⚠️');
    expect(right.text).toMatch(/1\s234/);
    const party = await server.run(birthdays, 'settings', { channel, message: 'Bravo {membre}' });
    expect(party.content).toContain('`{membre}`');
  });
});

describe('/welcome', () => {
  it('confirme ce qui vient de changer, et ce qui continue après un arrêt', async () => {
    const server = fakeServer();
    const channel = server.addChannel(PermissionsBitField.All);
    await server.run(welcome, 'message', { channel });
    const goodbye = await server.run(welcome, 'goodbye', { text: '{membre} est parti' });
    expect(goodbye.content).toContain('Utilise plutôt `{pseudo}`');
    const better = await server.run(welcome, 'goodbye', { text: '{pseudo} est parti' });
    expect(better.content).toBe('✅ Message de départ enregistré.');
    expect((await server.run(welcome, 'goodbye')).content).toContain('Plus aucun message');

    expect((await server.run(welcome, 'disable')).content).not.toContain('ℹ️');
    await updateGuildConfig(server.guildId, { autoRole: server.addRole(true) });
    const stopped = await server.run(welcome, 'disable');
    expect(stopped.content).toContain('arrêtés');
    expect(stopped.content).toContain('Le rôle automatique est toujours donné');
    expect((await server.run(welcome, 'role')).content).toContain('Plus aucun rôle');
    expect((await server.run(welcome, 'view')).content).toBe('');
  });
});

describe('/tickets settings', () => {
  const { All, Flags } = PermissionsBitField;

  // Discord affiche alors la mention, mais ne notifie personne.
  it("prévient si l'équipe ne sera pas notifiée des nouveaux tickets", async () => {
    const server = fakeServer();
    const role = server.addRole(true);
    const view = async () => (await server.run(tickets, 'settings')).text;
    await updateGuildConfig(server.guildId, { ticketRole: role });
    expect(await view()).not.toContain('mention');
    server.me.permissions = new PermissionsBitField(
      All & ~Flags.MentionEveryone & ~Flags.Administrator,
    );
    expect(await view()).toContain('ne sera pas notifiée');
    server.guild.roles.cache.set(role, {
      ...(server.guild.roles.cache.get(role) as object),
      mentionable: true,
    });
    expect(await view()).not.toContain('ne sera pas notifiée');
  });

  it('signale une permission qui empêche d’ouvrir des tickets', async () => {
    const server = fakeServer();
    server.me.permissions = new PermissionsBitField(All & ~Flags.EmbedLinks & ~Flags.Administrator);
    expect((await server.run(tickets, 'settings')).text).toContain('Intégrer des liens');
  });
});

describe('catégorie pleine', () => {
  it('dit que les nouveaux tickets et salons vocaux iront ailleurs', async () => {
    const server = fakeServer();
    const category = Object.assign(server.addChannel(PermissionsBitField.All), {
      type: ChannelType.GuildCategory,
      children: { cache: { size: 49 } },
    });
    const hub = Object.assign(server.addChannel(PermissionsBitField.All), {
      type: ChannelType.GuildVoice,
      parent: category,
      permissionOverwrites: { cache: new Collection() },
    });
    await updateGuildConfig(server.guildId, { ticketCategory: category.id, voiceHub: hub.id });
    const views = async () => [
      (await server.run(tickets, 'settings')).text,
      (await server.run(voicehub, 'view')).text,
    ];
    for (const text of await views()) expect(text).not.toContain('⚠️');
    category.children.cache.size = 50;
    for (const text of await views()) expect(text).toContain('est pleine');
  });
});

describe('/tickets panel', () => {
  it('prévient tout de suite si le bouton ne peut pas marcher', async () => {
    const server = fakeServer();
    const channel = Object.assign(server.addChannel(PermissionsBitField.All), {
      send: vi.fn(() => Promise.resolve()),
    });
    const panel = async () => (await server.run(tickets, 'panel', {}, channel)).content;
    expect(await panel()).not.toContain('⚠️');
    server.me.permissions = new PermissionsBitField(['ViewChannel', 'SendMessages']);
    expect(await panel()).toMatch(/ne marchera pas encore[^]*Gérer les salons/);
    expect(channel.send).toHaveBeenCalledTimes(2);
  });
});
