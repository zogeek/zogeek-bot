import {
  MessageFlags,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
  type PermissionResolvable,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { getGuildSettings, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { SanctionType } from '../src/generated/prisma/client';
import { DAY_MS } from '../src/lib/duration';
import { autosanction } from '../src/modules/moderation/commands/autosanction';
import { sanctions } from '../src/modules/moderation/commands/sanctions';
import { unwarn } from '../src/modules/moderation/commands/unwarn';
import { warn } from '../src/modules/moderation/commands/warn';
import { getSanctions } from '../src/modules/moderation/sanction.service';
import { unbanKey, unbanTask } from '../src/modules/moderation/unban.task';
import {
  addWarning,
  getWarnRules,
  revokeLastWarning,
  setWarnRule,
} from '../src/modules/moderation/warn.service';
import { race, snowflake } from './helpers';

const HOUR = 3600;
const ids = () => ({ guildId: snowflake(), userId: snowflake() });
const warning = (target: { guildId: string; userId: string }) => ({
  ...target,
  moderatorId: snowflake(),
  reason: 'spam',
});
const types = async ({ guildId, userId }: { guildId: string; userId: string }) =>
  (await getSanctions(guildId, userId, 50)).sanctions.map(({ type }) => type);

/** Modérateur de rang 5 face à un membre de rang 1 ; `botCan` : le bot peut agir sur ce membre. */
function moderation({ botCan = true, excludedUntil = null as Date | null } = {}) {
  const target = ids();
  const role = (position: number) => ({
    highest: {
      position,
      comparePositionTo: (other: { position: number }) => position - other.position,
    },
  });
  const client = { user: { id: snowflake() } };
  const guild = {
    id: target.guildId,
    name: 'Serveur',
    ownerId: snowflake(),
    channels: { cache: new Map() },
    bans: { create: vi.fn(() => Promise.resolve()) },
  };
  const member = {
    id: target.userId,
    guild,
    client,
    username: '_cible_',
    user: { bot: false, username: '_cible_' },
    roles: role(1),
    moderatable: botCan,
    kickable: botCan,
    bannable: botCan,
    communicationDisabledUntil: excludedUntil,
    send: vi.fn((_message: unknown) => Promise.resolve({ delete: () => Promise.resolve() })),
    timeout: vi.fn((_ms: number, _reason: string) => Promise.resolve()),
    kick: vi.fn(() => Promise.resolve()),
    toString: () => `<@${target.userId}>`,
  };
  const editReply = vi.fn((_text: string) => Promise.resolve());
  const followUp = vi.fn((_message: { content: string; flags: number }) => Promise.resolve());
  const interaction = {
    guildId: target.guildId,
    guild,
    client,
    user: { id: snowflake(), username: 'modo', tag: 'modo' },
    member: { roles: role(5) },
    options: {
      getMember: () => member,
      getUser: () => member,
      getString: () => 'spam',
    },
    deferReply: () => Promise.resolve(),
    editReply,
    followUp,
  } as unknown as ChatInputCommandInteraction<'cached'>;
  return {
    target,
    guild,
    member,
    botId: client.user.id,
    followUp,
    lastReply: () => editReply.mock.lastCall?.[0],
    warn: () => warn.execute(interaction),
    unwarn: () => unwarn.execute(interaction),
    rule: (warns: number, action: SanctionType, durationSeconds: number | null = null) =>
      setWarnRule({ guildId: target.guildId, warns, action, durationSeconds }),
  };
}

describe('avertissements : accès simultanés', () => {
  it('donne un total différent à chacun et ne déclenche un palier qu’une fois', async () => {
    const target = ids();
    await setWarnRule({
      guildId: target.guildId,
      warns: 3,
      action: SanctionType.KICK,
      durationSeconds: null,
    });
    const results = await Promise.all(Array.from({ length: 6 }, () => addWarning(warning(target))));
    expect(results.map(({ total }) => total).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(results.filter(({ rule }) => rule).map(({ total }) => total)).toEqual([3]);
  });

  it('n’annule jamais deux fois le même', async () => {
    const target = ids();
    for (let i = 0; i < 3; i++) await addWarning(warning(target));
    const revoke = () => revokeLastWarning(target.guildId, target.userId, 'modo');
    expect(await race(5, revoke)).toBe(3);
    await expect(revoke()).rejects.toThrow(UserError);
    expect(await types(target)).toHaveLength(3);
    expect((await addWarning(warning(target))).total).toBe(1);
  });

  it('garde un seul palier par nombre', async () => {
    const { guildId } = ids();
    const rule = { guildId, warns: 3, action: SanctionType.BAN, durationSeconds: null };
    expect(await race(5, () => setWarnRule(rule))).toBe(5);
    expect(await getWarnRules(guildId)).toEqual([rule]);
  });
});

describe('total des avertissements', () => {
  it('ignore les autres sanctions, les autres serveurs et les avertissements expirés', async () => {
    const target = ids();
    const { userId } = target;
    const old = new Date(Date.now() - 31 * DAY_MS);
    await prisma.sanction.createMany({
      data: [
        { ...warning(target), type: SanctionType.WARN, createdAt: old },
        { ...warning(target), type: SanctionType.TIMEOUT },
        { ...warning({ guildId: snowflake(), userId }), type: SanctionType.WARN },
      ],
    });
    expect((await addWarning(warning(target))).total).toBe(2);
    await updateGuildConfig(target.guildId, { warnExpiryDays: 30 });
    expect((await addWarning(warning(target))).total).toBe(2);
  });
});

describe('total montré au modérateur', () => {
  it('annonce le prochain palier, à lui seul, et suit une annulation', async () => {
    const bot = moderation();
    await bot.rule(3, SanctionType.TIMEOUT, HOUR);
    await bot.warn();
    await bot.warn();
    const last = () => bot.followUp.mock.lastCall?.[0];
    expect(last()?.flags).toBe(MessageFlags.Ephemeral);
    expect(last()?.content).toContain('**2 avertissements comptés**');
    expect(last()?.content).toContain('À **3 avertissements** : 🔇 Exclusion temporaire');
    await bot.unwarn();
    expect(last()?.content).toContain('**1 avertissement compté**');
    await bot.warn();
    await bot.warn();
    // Plus aucun palier au-dessus.
    expect(last()?.content).toContain('**3 avertissements comptés**');
    expect(last()?.content).not.toContain('🤖');
  });

  it('ne fait pas échouer un avertissement déjà enregistré', async () => {
    const bot = moderation();
    bot.followUp.mockRejectedValue(new Error('réseau'));
    await bot.warn();
    expect(await types(bot.target)).toEqual([SanctionType.WARN]);
  });

  it('/sanctions distingue ceux qui ne comptent plus', async () => {
    const target = ids();
    const createdAt = new Date(Date.now() - 31 * DAY_MS);
    await prisma.sanction.create({
      data: { ...warning(target), type: SanctionType.WARN, createdAt },
    });
    await addWarning(warning(target));
    await updateGuildConfig(target.guildId, { warnExpiryDays: 30 });
    const reply = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
    await sanctions.execute({
      guild: { id: target.guildId, members: { cache: { has: () => true } } },
      user: { id: snowflake(), username: 'modo' },
      options: { getUser: () => ({ id: target.userId, username: 'zoé' }) },
      deferReply: () => Promise.resolve(),
      editReply: reply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    expect(reply.mock.calls[0]?.[0].embeds[0]?.data.footer?.text).toBe(
      '2 sanctions · 1 avertissement compté',
    );
  });
});

describe('/warn avec des paliers', () => {
  it('ne fait rien de plus sans palier', async () => {
    const bot = moderation();
    for (let i = 0; i < 4; i++) await bot.warn();
    expect(await types(bot.target)).toEqual(Array(4).fill(SanctionType.WARN));
    expect(bot.lastReply()).toBe(
      `⚠️ <@${bot.target.userId}>, tu as reçu un avertissement.\n📝 spam`,
    );
  });

  it('exclut, puis bannit pour une durée, et enregistre chaque sanction au nom du bot', async () => {
    const bot = moderation();
    await bot.rule(2, SanctionType.TIMEOUT, HOUR);
    await bot.rule(3, SanctionType.BAN, 24 * HOUR);
    await bot.warn();
    expect(bot.member.timeout).not.toHaveBeenCalled();

    await bot.warn();
    expect(bot.member.timeout).toHaveBeenCalledExactlyOnceWith(
      HOUR * 1000,
      'modo : Sanction automatique : 2 avertissements. Dernier : spam',
    );
    expect(bot.lastReply()).toContain('Exclusion temporaire pendant **1h**');

    await bot.warn();
    expect(bot.member.timeout).toHaveBeenCalledOnce();
    expect(bot.guild.bans.create).toHaveBeenCalledOnce();
    const { guildId, userId } = bot.target;
    const { sanctions } = await getSanctions(guildId, userId);
    const automatic = sanctions.filter(({ type }) => type !== SanctionType.WARN);
    expect(automatic.map(({ moderatorId }) => moderatorId)).toEqual([bot.botId, bot.botId]);
    // Le débannissement est programmé comme avec /ban.
    const key = { type: unbanTask.type, key: unbanKey(guildId, userId) };
    expect(await prisma.scheduledTask.findUnique({ where: { type_key: key } })).not.toBeNull();
  });

  it('garde l’avertissement et prévient le modérateur si le bot ne peut pas agir', async () => {
    const weak = moderation({ botCan: false });
    await weak.rule(2, SanctionType.KICK);
    await weak.warn();
    await weak.warn();
    expect(weak.member.kick).not.toHaveBeenCalled();
    expect(weak.lastReply()).toContain("n'a pas été appliquée");

    const refused = moderation();
    refused.member.kick.mockRejectedValueOnce(new Error('panne'));
    await refused.rule(2, SanctionType.KICK);
    await refused.warn();
    await refused.warn();
    expect(refused.lastReply()).toContain("n'a pas été appliquée");
    for (const bot of [weak, refused]) {
      expect(await types(bot.target)).toEqual([SanctionType.WARN, SanctionType.WARN]);
    }
  });

  it('dit une seule fois que le membre n’a pas pu être prévenu', async () => {
    const { member, lastReply, rule, ...run } = moderation();
    member.send.mockRejectedValue(new Error('Messages privés fermés'));
    const count = () => lastReply()?.match(/pas pu prévenir/g)?.length;
    await run.warn();
    expect(count()).toBe(1);
    await rule(2, SanctionType.TIMEOUT, HOUR);
    await run.warn();
    expect(lastReply()).toContain('sanction automatique');
    expect(count()).toBe(1);
  });

  it('ne raccourcit pas une exclusion plus longue déjà en cours', async () => {
    const bot = moderation({ excludedUntil: new Date(Date.now() + 7 * DAY_MS) });
    await bot.rule(2, SanctionType.TIMEOUT, HOUR);
    await bot.warn();
    await bot.warn();
    expect(bot.member.timeout).not.toHaveBeenCalled();
    expect(bot.lastReply()).toContain('déjà exclu');
  });

  it('ne compte plus un avertissement annulé par /unwarn', async () => {
    const bot = moderation();
    await bot.rule(2, SanctionType.KICK);
    await bot.warn();
    await bot.unwarn();
    expect(bot.lastReply()).toContain('annulé');
    // Il avait reçu l'avertissement en privé.
    expect(bot.member.send).toHaveBeenLastCalledWith(expect.stringContaining('ne compte plus'));
    await bot.warn();
    expect(bot.member.kick).not.toHaveBeenCalled();
    await bot.warn();
    expect(bot.member.kick).toHaveBeenCalledOnce();
  });
});

describe('/autosanction', () => {
  function configure(guildId: string, mine: PermissionResolvable, bot: PermissionResolvable) {
    const reply = vi.fn((_message: { content?: string }) => Promise.resolve());
    const run = (subcommand: string, values: Record<string, string | number | undefined> = {}) => {
      const get = (name: string) => values[name] ?? null;
      return autosanction.execute({
        guildId,
        guild: { members: { me: { permissions: new PermissionsBitField(bot) } } },
        member: { permissions: new PermissionsBitField(mine) },
        options: { getSubcommand: () => subcommand, getString: get, getInteger: get },
        reply,
      } as unknown as ChatInputCommandInteraction<'cached'>);
    };
    return { run, reply };
  }

  it('règle, remplace et retire un palier', async () => {
    const guildId = snowflake();
    const { run, reply } = configure(guildId, 'Administrator', 'Administrator');
    await run('set', { warns: 3, action: 'TIMEOUT', duration: '2h' });
    await run('set', { warns: 3, action: 'BAN' });
    expect(await getWarnRules(guildId)).toEqual([
      { guildId, warns: 3, action: SanctionType.BAN, durationSeconds: null },
    ]);
    expect(reply.mock.lastCall?.[0].content).toContain('Bannissement définitif');
    await run('remove', { warns: 3 });
    await expect(run('remove', { warns: 3 })).rejects.toThrow(UserError);
    await run('expiry', { days: 30 });
    expect((await getGuildSettings(guildId)).config.warnExpiryDays).toBe(30);
    await run('expiry');
    expect((await getGuildSettings(guildId)).config.warnExpiryDays).toBe(0);
  });

  it('signale un palier que le bot ne peut plus appliquer', async () => {
    const guildId = snowflake();
    await configure(guildId, 'Administrator', 'Administrator').run('set', {
      warns: 3,
      action: 'BAN',
    });
    const view = async (bot: PermissionResolvable) => {
      const { run, reply } = configure(guildId, 'Administrator', bot);
      await run('view');
      return JSON.stringify(reply.mock.lastCall);
    };
    expect(await view('BanMembers')).not.toContain('⚠️');
    expect(await view('KickMembers')).toMatch(/Paliers sans effet.*Bannir des membres/);
  });

  it('refuse une durée absente, en trop ou trop longue', async () => {
    const guildId = snowflake();
    const { run } = configure(guildId, 'Administrator', 'Administrator');
    for (const values of [
      { action: 'TIMEOUT' },
      { action: 'TIMEOUT', duration: '29j' },
      { action: 'KICK', duration: '1h' },
      { action: 'BAN', duration: '366j' },
    ]) {
      await expect(run('set', { warns: 3, ...values })).rejects.toThrow(UserError);
    }
    expect(await getWarnRules(guildId)).toEqual([]);
  });

  it('demande la permission de la sanction, au membre et au bot', async () => {
    const guildId = snowflake();
    const values = { warns: 3, action: 'BAN' };
    await expect(
      configure(guildId, 'ManageGuild', 'Administrator').run('set', values),
    ).rejects.toThrow('Il te faut');
    await expect(
      configure(guildId, 'BanMembers', 'ManageGuild').run('set', values),
    ).rejects.toThrow('Il me manque');
    expect(await getWarnRules(guildId)).toEqual([]);
  });
});
