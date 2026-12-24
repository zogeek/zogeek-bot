import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  ApplicationCommandOptionType,
  AuditLogEvent,
  EmbedBuilder,
  PermissionFlagsBits,
  PermissionsBitField,
  type AnySelectMenuInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildAuditLogsEntry,
  type PermissionsString,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import type { Command } from '../src/core/module';
import { Registry } from '../src/core/registry';
import { prisma } from '../src/database/client';
import { SanctionType, TransactionType } from '../src/generated/prisma/client';
import { formatCoins, plural, rankLabel, truncate } from '../src/lib/format';
import { requireMember } from '../src/lib/members';
import { pageButton, pagedMessage, paginate } from '../src/lib/pagination';
import { missingPermissions, permissionChanges, permissionNames } from '../src/lib/permissions';
import { modules } from '../src/modules';
import { modulesCommand } from '../src/modules/admin/commands/modules';
import { history } from '../src/modules/economy/commands/history';
import { inventory } from '../src/modules/economy/commands/inventory';
import { richest } from '../src/modules/economy/commands/richest';
import { settleBet } from '../src/modules/economy/game.service';
import { buyItem, sellItem } from '../src/modules/economy/shop.service';
import { leaderboard } from '../src/modules/levels/commands/leaderboard';
import { logsModule } from '../src/modules/logs';
import { describeEntry } from '../src/modules/logs/audit-entry';
import { sanctions } from '../src/modules/moderation/commands/sanctions';
import { FIRST_STEPS, SETUP_STEPS, help, helpMenu } from '../src/modules/utility/commands/help';
import { createUser, snowflake } from './helpers';

const registry = new Registry(modules);
const payload = registry.commandsPayload();

interface Sent {
  embeds: EmbedBuilder[];
  components: { toJSON(): { components: unknown[] } }[];
}
const embedOf = (message: Sent) => message.embeds[0]?.toJSON() ?? {};
const buttonsOf = (message: Sent) =>
  message.components.flatMap(
    (row) => row.toJSON().components as { custom_id: string; disabled?: boolean }[],
  );

describe('textes des commandes', () => {
  interface Described {
    name: string;
    description?: string;
    options?: Described[];
  }
  const describeAll = (item: Described, path = ''): { path: string; description: string }[] => [
    { path: `${path}/${item.name}`, description: item.description ?? '' },
    ...(item.options ?? []).flatMap((option) => describeAll(option, `${path}/${item.name}`)),
  ];

  it('décrit chaque commande et option par une phrase courte, sans point final', () => {
    const wrong = payload
      .flatMap((command) => describeAll(command))
      .filter(({ description }) => !/^[^a-z].{9,98}[^.\s]$/u.test(description));
    expect(wrong).toEqual([]);
  });

  it('ne conseille que des commandes qui existent', () => {
    const known = new Set(
      payload.flatMap(({ name, options = [] }) => [
        name,
        ...options
          .filter(({ type }) => type === ApplicationCommandOptionType.Subcommand)
          .map((sub) => `${name} ${sub.name}`),
      ]),
    );
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(
      (file) => file.endsWith('.ts') && !file.startsWith('generated'),
    );
    const cited = files.flatMap((file) =>
      [...readFileSync(join('src', file), 'utf8').matchAll(/`\/([a-z]+(?: [a-z-]+)?)\\?`/g)].map(
        ([, command = '']) => command,
      ),
    );
    expect(cited.length).toBeGreaterThan(30);
    expect(cited.filter((command) => !known.has(command))).toEqual([]);
  });
});

describe('aides de texte', () => {
  it('accorde les nombres et montre les coupures', () => {
    expect([0, 1, 2].map((count) => plural(count, 'rôle'))).toEqual([
      '0 rôle',
      '1 rôle',
      '2 rôles',
    ]);
    expect([0, 1, 2, -1].map(formatCoins)).toEqual(['0 coin', '1 coin', '2 coins', '-1 coin']);
    expect(plural(3, 'mot interdit', 'mots interdits')).toBe('3 mots interdits');
    expect(truncate('abcdef', 6)).toBe('abcdef');
    expect(truncate('abcdefg', 6)).toBe('abcde…');
    expect([0, 2, 3].map(rankLabel)).toEqual(['🥇', '🥉', '**4.**']);
  });

  it('traduit toutes les permissions demandées par les commandes', () => {
    const used = [...registry.commands.values()].flatMap(({ item }) => [
      ...new PermissionsBitField(item.botPermissions ?? []).toArray(),
      ...new PermissionsBitField(BigInt(item.data.default_member_permissions ?? 0)).toArray(),
    ]);
    const untranslated = (name: PermissionsString) => permissionNames([name]) === `**${name}**`;
    expect(used.filter(untranslated)).toEqual([]);
    expect(missingPermissions(['BanMembers'])).toContain('**Bannir des membres**');
    expect(missingPermissions(['BanMembers'])).toContain('Paramètres du serveur');
  });

  it("dit quoi faire quand un membre n'est pas sur le serveur", () => {
    expect(requireMember('membre')).toBe('membre');
    expect(() => requireMember(null)).toThrow(UserError);
  });
});

describe('/modules disable', () => {
  it('dit ce qui continue ou se bloque, dans la limite de Discord', async () => {
    const disable = async (name: string) => {
      const reply = vi.fn((_message: { content: string }) => Promise.resolve());
      await modulesCommand.execute({
        guildId: snowflake(),
        client: { registry },
        options: { getSubcommand: () => 'disable', getString: () => name },
        reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
      return reply.mock.calls[0]?.[0].content ?? '';
    };
    expect(await disable('security')).toContain('AutoMod');
    expect(await disable('roles')).toContain('quand même retirés');
    expect(await disable('levels')).not.toContain('ℹ️');
    for (const { disabledNote = '' } of modules) expect(disabledNote.length).toBeLessThan(500);
  });
});

describe('pagination', () => {
  const list = { module: 'economy', id: 'history', viewerId: snowflake() };

  it('reste dans les limites, même si la liste a raccourci', () => {
    expect(paginate(0, 10, 0)).toEqual({ page: 0, pages: 1, skip: 0 });
    expect(paginate(21, 10, 1)).toEqual({ page: 1, pages: 3, skip: 10 });
    expect(paginate(21, 10, 99)).toEqual({ page: 2, pages: 3, skip: 20 });
    expect(paginate(21, 10, -1).page).toBe(0);
    expect(paginate(21, 10, Number.NaN).page).toBe(0);
  });

  it("n'ajoute des boutons qu'à partir de deux pages, et bloque les bouts", () => {
    expect(pagedMessage(new EmbedBuilder(), paginate(3, 10, 0), list).components).toEqual([]);
    const disabled = (page: number) =>
      buttonsOf(pagedMessage(new EmbedBuilder(), paginate(30, 10, page), list)).map(
        (button) => button.disabled,
      );
    expect(disabled(0)).toEqual([true, false]);
    expect(disabled(1)).toEqual([false, false]);
    expect(disabled(2)).toEqual([false, true]);
  });

  it('réserve les boutons à la personne qui a lancé la commande', async () => {
    const render = vi.fn(() =>
      Promise.resolve(pagedMessage(new EmbedBuilder(), paginate(30, 10, 1), list)),
    );
    const component = pageButton('demo', render);
    if (component.kind !== 'button') throw new Error('Bouton attendu');
    const [deferUpdate, editReply] = [vi.fn(), vi.fn()];
    const click = (id: string) =>
      component.execute(
        { user: { id }, deferUpdate, editReply } as unknown as ButtonInteraction<'cached'>,
        [list.viewerId, '1', 'x'],
      );
    await expect(click(snowflake())).rejects.toThrow(UserError);
    expect(deferUpdate).not.toHaveBeenCalled();
    await click(list.viewerId);
    expect(render).toHaveBeenCalledExactlyOnceWith(expect.anything(), 1, ['x']);
    expect(editReply).toHaveBeenCalledOnce();
    // Lire les noms des membres chez Discord peut dépasser les 3 secondes accordées.
    expect(deferUpdate).toHaveBeenCalledBefore(render);
  });
});

/** Lance une commande, puis clique sur « Suivant » jusqu'à la dernière page. */
async function readPages(
  command: Command,
  guildId: string,
  viewerId: string,
  permissions = PermissionsBitField.All,
): Promise<Sent[]> {
  const pages: Sent[] = [];
  const record = (message: Sent) => Promise.resolve(void pages.push(message));
  const user = { id: viewerId, username: 'zoé' };
  const interaction = {
    guildId,
    guild: { id: guildId, members: { cache: { has: () => true } } },
    user,
    member: {
      permissions: new PermissionsBitField(permissions),
      isCommunicationDisabled: () => false,
    },
    client: { users: { fetch: () => Promise.resolve(user) } },
    options: { getUser: () => user },
    reply: record,
    deferReply: () => Promise.resolve(),
    deferUpdate: () => Promise.resolve(),
    editReply: record,
  };
  await command.execute(interaction as unknown as ChatInputCommandInteraction<'cached'>);
  for (let turn = 0; turn < 20; turn++) {
    const next = buttonsOf(pages.at(-1) ?? { embeds: [], components: [] })[1];
    if (!next || next.disabled) return pages;
    const [module = '', id = '', ...args] = next.custom_id.split(':');
    const component = registry.getComponent(module, 'button', id);
    if (!component) throw new Error(`Bouton non déclaré : ${next.custom_id}`);
    await component.item.execute(interaction as unknown as ButtonInteraction<'cached'>, args);
  }
  throw new Error('Pagination sans fin');
}
const textOf = (pages: Sent[]) => pages.map((page) => embedOf(page).description).join('\n');

describe('longues listes', () => {
  it('montre chaque membre une seule fois dans les classements, même à égalité', async () => {
    const guildId = snowflake();
    const ids = Array.from({ length: 23 }, () => snowflake());
    await prisma.user.createMany({
      data: ids.map((userId) => ({ userId, guildId, xp: 100, level: 1, coins: 50 })),
    });
    for (const command of [leaderboard, richest]) {
      const pages = await readPages(command, guildId, snowflake());
      expect(pages).toHaveLength(3);
      const shown = [...textOf(pages).matchAll(/<@(\d+)>/g)].map(([, id]) => id);
      expect(shown.sort()).toEqual([...ids].sort());
      expect(textOf(pages)).toContain('**23.**');
      expect(embedOf(pages[1] as Sent).footer?.text).toBe('Page 2/3 · 23 membres classés');
    }
  });

  it('montre sa place au lecteur, sauf sur la page où il est déjà', async () => {
    const guildId = snowflake();
    await prisma.user.createMany({
      data: Array.from({ length: 14 }, () => ({
        userId: snowflake(),
        guildId,
        xp: 900,
        coins: 90,
      })),
    });
    const viewer = snowflake();
    await prisma.user.create({ data: { userId: viewer, guildId, xp: 400, level: 2, coins: 40 } });
    for (const command of [leaderboard, richest]) {
      const [first, second] = await readPages(command, guildId, viewer);
      expect(textOf([first as Sent])).toContain('📍 Ta place : **15** · ');
      expect(textOf([second as Sent])).not.toContain('📍');
      expect(textOf(await readPages(command, guildId, snowflake()))).not.toContain('📍');
    }
  });

  it('nomme les objets et les jeux dans l’historique de coins, même retirés de la vente', async () => {
    const guildId = snowflake();
    const { userId } = await createUser(guildId, { coins: 100 });
    const category = 'COLLECTIBLE' as const;
    const item = await prisma.item.create({
      data: { guildId, name: 'Épée', price: 30, sellPrice: 10, category },
    });
    await buyItem(userId, guildId, item.id, 2);
    await prisma.item.update({ where: { id: item.id }, data: { available: false } });
    await sellItem(userId, guildId, item.id, 1);
    await settleBet(userId, guildId, 5, 0, 'slots');
    await settleBet(userId, guildId, 5, 10, 'coinflip');
    const text = textOf(await readPages(history, guildId, userId));
    expect(text).toMatch(/\+10 coins\*\* · 💸 Vente · 📦 \*\*Épée/);
    expect(text).toMatch(/-60 coins\*\* · 🛒 Achat · 📦 \*\*Épée/);
    expect(text).toContain('Jeu perdu · machine à sous');
    expect(text).toContain('Jeu gagné · pile ou face');
  });

  it("donne accès à tout l'historique de coins et à tout l'inventaire", async () => {
    const guildId = snowflake();
    const { id, userId } = await createUser(guildId);
    await prisma.transaction.createMany({
      data: Array.from({ length: 21 }, (_, i) => ({
        userId: id,
        type: TransactionType.ADMIN,
        amount: 1000 + i,
        createdAt: new Date(1_700_000_000_000),
      })),
    });
    const lines = textOf(await readPages(history, guildId, userId)).split('\n');
    expect(new Set(lines.map((line) => line.split(' · ')[0])).size).toBe(21);

    const names = Array.from({ length: 31 }, (_, i) => `objet-${i}-`);
    for (const name of names) {
      const data = { guildId, name, price: 1, sellPrice: 0, category: 'COLLECTIBLE' as const };
      const item = await prisma.item.create({ data });
      await prisma.inventoryItem.create({ data: { userId: id, itemId: item.id } });
    }
    const pages = await readPages(inventory, guildId, userId);
    expect(pages).toHaveLength(3);
    for (const name of names) expect(textOf(pages)).toContain(name);
  });

  it('montre toutes les sanctions avec leur raison, et revérifie la permission', async () => {
    const guildId = snowflake();
    const viewerId = snowflake();
    await prisma.sanction.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({
        guildId,
        userId: viewerId,
        moderatorId: snowflake(),
        type: SanctionType.WARN,
        reason: `raison-${i}-${'x'.repeat(385)}`,
      })),
    });
    const pages = await readPages(sanctions, guildId, viewerId);
    expect(pages).toHaveLength(3);
    for (let i = 0; i < 12; i++) expect(textOf(pages)).toContain(`raison-${i}-${'x'.repeat(385)}`);
    await expect(readPages(sanctions, guildId, viewerId, 0n)).rejects.toThrow(
      'Exclure temporairement',
    );
  });

  it('explique une liste vide au lieu de la laisser blanche', async () => {
    const [guildId, userId] = [snowflake(), snowflake()];
    expect(textOf(await readPages(inventory, guildId, userId))).toContain('/shop');
    expect(textOf(await readPages(history, guildId, userId))).toContain('/daily');
    await expect(readPages(leaderboard, guildId, userId)).rejects.toThrow('Écris des messages');
  });
});

describe('/help', () => {
  async function open(options: { module?: string; permissions?: bigint; guildId?: string } = {}) {
    const { module = null, permissions = 0n, guildId = snowflake() } = options;
    const [reply, update] = [vi.fn(), vi.fn()];
    const interaction = {
      guildId,
      client: { registry },
      memberPermissions: new PermissionsBitField(permissions),
      options: { getString: () => module },
      values: [module ?? 'accueil'],
      reply,
      update,
    };
    await help.execute(interaction as unknown as ChatInputCommandInteraction<'cached'>);
    if (helpMenu.kind !== 'select') throw new Error('Menu attendu');
    await helpMenu.execute(interaction as unknown as AnySelectMenuInteraction<'cached'>, []);
    const sent = reply.mock.calls[0]?.[0] as Sent;
    // Le menu mène au même contenu que l'option de la commande.
    expect(embedOf(update.mock.calls[0]?.[0] as Sent)).toEqual(embedOf(sent));
    return sent;
  }
  const ADMIN = PermissionsBitField.All;

  it('guide un nouveau membre sans lui montrer les réglages', async () => {
    const text = JSON.stringify(embedOf(await open()));
    expect(text).toContain('Pour commencer');
    expect(text).toContain('/daily');
    expect(text).not.toContain('Pour installer le bot');
    expect(text).not.toContain('Sauvegardes');
    expect(JSON.stringify(embedOf(await open({ permissions: ADMIN })))).toContain(
      'Pour installer le bot',
    );
  });

  it('décrit chaque module dans les limites de Discord, avec ses sous-commandes', async () => {
    const visible = modules.filter(({ commands = [] }) => commands.length > 0);
    for (const { name } of visible) {
      const message = await open({ module: name, permissions: ADMIN });
      expect(embedOf(message).description?.length).toBeLessThanOrEqual(4096);
      for (const row of message.components) row.toJSON();
    }
    const voice = embedOf(await open({ module: 'voice', permissions: ADMIN })).description;
    expect(voice).toContain('`/voice claim`');
    expect(voice).toMatch(/Pour l'équipe[^]*`\/voicehub set`/);
  });

  it('refuse un module désactivé et ne le propose plus', async () => {
    const guildId = snowflake();
    await setModuleEnabled(guildId, 'economy', false);
    await expect(open({ guildId, module: 'economy' })).rejects.toThrow('/help');
    const text = JSON.stringify(embedOf(await open({ guildId })));
    expect(text).not.toContain('/daily');
    expect(text).toContain('/rank');
  });

  it('ne propose que des étapes dont la commande existe', () => {
    for (const [name] of [...FIRST_STEPS, ...SETUP_STEPS]) {
      expect(registry.commands.has(name)).toBe(true);
    }
  });
});

describe('journal lisible', () => {
  const describeChanges = (changes: unknown[]) =>
    describeEntry(
      {
        action: AuditLogEvent.RoleUpdate,
        executorId: '1',
        targetId: '2',
        targetType: 'Role',
        changes,
      } as unknown as GuildAuditLogsEntry,
      'bot',
    )?.data.description;

  it('traduit les changements et nomme les permissions', () => {
    const { BanMembers, KickMembers } = PermissionFlagsBits;
    const text = describeChanges([
      { key: 'name', old: 'a', new: 'b' },
      { key: 'hoist', old: false, new: true },
      { key: 'permissions', old: String(BanMembers), new: String(KickMembers) },
      { key: 'inconnu', old: 1, new: 2 },
      { key: '$add', new: [{ id: '3', name: 'VIP' }] },
    ]);
    expect(text).toContain('Nom : a → b');
    expect(text).toContain('Affiché à part : non → oui');
    expect(text).toContain('➕ **Expulser des membres** ➖ **Bannir des membres**');
    expect(text).toContain('inconnu : 1 → 2');
    expect(text).toContain('Rôles ajoutés : VIP');
  });

  it('montre des valeurs lisibles au lieu des codes de Discord', () => {
    const text = describeChanges([
      { key: 'color', old: 0, new: 0x00ff80 },
      { key: 'rate_limit_per_user', old: 0, new: 90 },
      { key: 'owner_id', old: '11', new: '22' },
      { key: 'verification_level', old: 1, new: 3 },
      { key: 'icon_hash', old: 'a1b2', new: 'c3d4' },
    ]);
    expect(text).toContain('Couleur : aucune → #00ff80');
    expect(text).toContain('Mode lent : aucun → 1m 30s');
    expect(text).toContain('Propriétaire : <@11> → <@22>');
    expect(text).toContain('Niveau de vérification : faible → élevé');
    expect(text).toContain('Icône : image changée');
    expect(describeChanges([{ key: 'afk_channel_id', new: '33' }])).toContain('*rien* → <#33>');
    expect(describeChanges([{ key: 'icon_hash', old: 'a1b2' }])).toContain('image retirée');
  });

  it('dit où un modérateur a supprimé des messages, et combien', () => {
    const deletion = (extra: unknown) =>
      describeEntry(
        {
          action: AuditLogEvent.MessageDelete,
          executorId: '1',
          targetId: '2',
          targetType: 'User',
          changes: [],
          extra,
        } as unknown as GuildAuditLogsEntry,
        'bot',
      )?.data.description;
    expect(deletion({ channel: { id: '9' }, count: 3 })).toContain(
      '**Salon :** <#9>\n**Messages :** 3',
    );
    expect(deletion(null)).not.toContain('Salon');
  });

  it('nomme un membre parti, que Discord ne sait plus afficher', async () => {
    const entry = {
      action: AuditLogEvent.MemberKick,
      executorId: '1',
      targetId: '2',
      targetType: 'User',
      changes: [],
    };
    const describeKick = (target: unknown) =>
      describeEntry({ ...entry, target } as unknown as GuildAuditLogsEntry, 'bot')?.data
        .description;
    expect(describeKick({ username: 'zoé' })).toContain('<@2> · **zoé**');
    // Membre absent du cache : son nom est inconnu.
    expect(describeKick({ username: null })).toMatch(/<@2>$/m);
    expect(describeKick(null)).toMatch(/<@2>$/m);

    const journal = { id: snowflake(), isSendable: () => true, send: vi.fn() };
    const guildId = snowflake();
    await updateGuildConfig(guildId, { logsChannel: journal.id });
    const left = logsModule.events?.find(({ event }) => event === 'guildMemberRemove');
    await (left?.execute as (member: unknown) => Promise<void>)({
      id: '2',
      user: { username: '_zoé_' },
      guild: { id: guildId, channels: { cache: new Map([[journal.id, journal]]) } },
      toString: () => '<@2>',
    });
    expect(embedOf(journal.send.mock.calls[0]?.[0] as Sent).description).toBe(
      '<@2> · **\\_zoé\\_** (`2`)',
    );
  });

  it('montre la fin ou la levée d’une exclusion', () => {
    const key = 'communication_disabled_until';
    expect(describeChanges([{ key, new: '2027-01-01T00:00:00.000Z' }])).toContain('<t:1798761600');
    expect(describeChanges([{ key, old: '2027-01-01T00:00:00.000Z' }])).toContain('levée');
    expect(permissionChanges('0', '0')).toBe('aucun changement connu');
  });
});
