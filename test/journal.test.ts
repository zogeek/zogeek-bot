import {
  AuditLogEvent,
  ChannelType,
  Collection,
  PermissionFlagsBits,
  PermissionsBitField,
  type EmbedBuilder,
  type Guild,
  type GuildAuditLogsEntry,
  type GuildBasedChannel,
  type Message,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { updateGuildConfig } from '../src/core/guild-settings';
import { logsModule } from '../src/modules/logs';
import { isPublic } from '../src/modules/logs/log.service';
import { snowflake } from './helpers';

const VERIFIED = 'verifie';

/** `visibleTo` : rôles qui voient le salon. */
const makeChannel = (visibleTo: string[], extra: Record<string, unknown> = {}) => ({
  id: snowflake(),
  type: ChannelType.GuildText,
  isSendable: () => true,
  permissionsFor: ({ id }: { id: string }) =>
    new PermissionsBitField(visibleTo.includes(id) ? PermissionFlagsBits.ViewChannel : 0n),
  send: vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve()),
  ...extra,
});

/** Supprime un message dans un salon et renvoie ce que le journal affiche. */
async function logged(source: string[], journal: string[], type = ChannelType.GuildText) {
  const guildId = snowflake();
  const everyone = { id: 'everyone' };
  const log = makeChannel(journal);
  const deletedFrom = makeChannel(source, { type, toString: () => '<#2>' });
  const guild = {
    id: guildId,
    roles: { everyone, cache: new Map([[VERIFIED, { id: VERIFIED }]]) },
    channels: { cache: new Map([[log.id, log]]) },
  };
  Object.assign(log, { guild });
  Object.assign(deletedFrom, { guild });
  await updateGuildConfig(guildId, { logsChannel: log.id, verifiedRole: VERIFIED });
  const message = {
    guild,
    partial: false,
    inGuild: () => true,
    content: 'texte-prive',
    author: { id: '1', username: 'zoe', bot: false },
    channel: deletedFrom,
    messageSnapshots: new Collection(),
    stickers: new Collection(),
    poll: null,
    attachments: new Collection([['1', { name: 'piece-jointe.png' }]]),
  } as unknown as Message<true>;
  const listener = logsModule.events?.find(({ event }) => event === 'messageDelete');
  await (listener?.execute as (message: Message) => Promise<void>)(message);
  expect(log.send).toHaveBeenCalledOnce();
  return JSON.stringify(log.send.mock.calls[0]?.[0].embeds[0]?.toJSON());
}

describe('messages supprimés au journal', () => {
  it("cache le texte d'un salon privé quand le journal est visible par tous", async () => {
    for (const output of [
      await logged([], ['everyone']),
      // Serveur à vérification : ce que voient les membres vérifiés est public aussi.
      await logged([], [VERIFIED]),
      // Un fil privé a les permissions de son salon, mais pas ses lecteurs.
      await logged(['everyone'], ['everyone'], ChannelType.PrivateThread),
    ]) {
      expect(output).toContain('<@1>');
      expect(output).not.toContain('texte-prive');
      expect(output).not.toContain('piece-jointe');
    }
  });

  it("cache le texte d'un salon réservé aux vérifiés quand tout le monde lit le journal", async () => {
    const output = await logged([VERIFIED], ['everyone', VERIFIED]);
    expect(output).toContain('<@1>');
    expect(output).not.toContain('texte-prive');
  });

  it("garde le texte si le journal est réservé à l'équipe ou si le salon était public", async () => {
    expect(await logged([], [])).toContain('texte-prive');
    // Une mention seule deviendrait un numéro après le départ de l'auteur.
    expect(await logged([], [])).toContain('<@1> · **zoe**');
    expect(await logged(['everyone'], ['everyone'])).toContain('texte-prive');
    expect(await logged([VERIFIED], [VERIFIED])).toContain('piece-jointe');
  });

  it('reconnaît un salon public', async () => {
    const guild = {
      id: snowflake(),
      roles: { everyone: { id: 'everyone' }, cache: new Map() },
    };
    const check = (visibleTo: string[]) =>
      isPublic(makeChannel(visibleTo, { guild }) as unknown as GuildBasedChannel);
    expect(await check(['everyone'])).toBe(true);
    expect(await check([])).toBe(false);
  });

  it('traite un salon vocal verrouillé comme privé, même si tous le voient', async () => {
    const { ViewChannel, Connect } = PermissionFlagsBits;
    const guild = { id: snowflake(), roles: { everyone: { id: 'everyone' }, cache: new Map() } };
    const check = (permissions: bigint) =>
      isPublic(
        makeChannel([], {
          guild,
          type: ChannelType.GuildVoice,
          permissionsFor: () => new PermissionsBitField(permissions),
        }) as unknown as GuildBasedChannel,
      );
    expect(await check(ViewChannel | Connect)).toBe(true);
    expect(await check(ViewChannel)).toBe(false);
  });
});

describe("journal d'audit recopié", () => {
  /** Joue une action sur un salon et renvoie ce que le journal affiche. */
  async function audited(source: string[] | null, journal: string[], action: AuditLogEvent) {
    const guildId = snowflake();
    const [log, target] = [makeChannel(journal), makeChannel(source ?? [])];
    const channels = source ? [log, target] : [log];
    const guild = {
      id: guildId,
      client: { user: { id: 'bot' } },
      roles: { everyone: { id: 'everyone' }, cache: new Map() },
      channels: { cache: new Map(channels.map((channel) => [channel.id, channel])) },
    };
    for (const channel of [log, target]) Object.assign(channel, { guild });
    await updateGuildConfig(guildId, { logsChannel: log.id });
    const entry = {
      action,
      executorId: '1',
      executor: { username: 'modo_1' },
      targetId: target.id,
      targetType: 'Channel',
      reason: 'raison-privee',
      changes: [
        { key: 'name', old: 'nom-prive' },
        { key: 'topic', old: 'sujet-prive' },
      ],
    } as unknown as GuildAuditLogsEntry;
    const listener = logsModule.events?.find(({ event }) => event === 'guildAuditLogEntryCreate');
    await (
      listener?.execute as unknown as (entry: GuildAuditLogsEntry, guild: Guild) => Promise<void>
    )(entry, guild as unknown as Guild);
    return JSON.stringify(log.send.mock.calls[0]?.[0].embeds[0]?.toJSON());
  }
  const { ChannelUpdate, ChannelDelete } = AuditLogEvent;

  it("tait le nom et le sujet d'un salon privé quand le journal est visible par tous", async () => {
    for (const output of [
      await audited([], ['everyone'], ChannelUpdate),
      await audited([], ['everyone'], ChannelDelete),
      // Déjà retiré du cache : on ne sait plus qui le voyait.
      await audited(null, ['everyone'], ChannelDelete),
    ]) {
      expect(output).toContain('<@1>');
      expect(output).not.toMatch(/(nom|sujet|raison)-prive/);
    }
  });

  it("garde les détails si le journal est réservé à l'équipe ou si le salon est public", async () => {
    expect(await audited([], [], ChannelUpdate)).toContain('sujet-prive');
    expect(await audited([], [], ChannelUpdate)).toContain('**Par :** <@1> · **modo');
    expect(await audited(null, [], ChannelDelete)).toContain('nom-prive');
    expect(await audited(['everyone'], ['everyone'], ChannelUpdate)).toContain('sujet-prive');
  });
});
