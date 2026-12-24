import {
  ChannelType,
  PermissionsBitField,
  Collection,
  type AttachmentBuilder,
  type ButtonInteraction,
  type EmbedBuilder,
  type Message,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { setModuleEnabled, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { describeDeletedMessage } from '../src/modules/logs/deleted-message';
import { plainText } from '../src/lib/message-content';
import { ticketComponents } from '../src/modules/tickets/components';
import { formatMessage } from '../src/modules/tickets/transcript';
import { realGuild } from './discord';
import { snowflake } from './helpers';

const fakeMessage = (id: number, content: string) => ({
  id: String(id),
  content,
  createdAt: new Date(Date.UTC(2026, 0, 1, 12, 0)),
  author: { username: 'membre' },
  embeds: [],
  messageSnapshots: new Collection(),
  stickers: new Collection(),
  poll: null,
  attachments: new Collection([['1', { name: 'capture.png' }]]),
});

/** Ticket fermé de `count` messages, avec un journal où le bot peut écrire ou non. */
async function setup(
  count: number,
  canSend = true,
  publicLog = false,
  text = (n: number) => `message ${n}`,
) {
  const [guildId, channelId, logId] = [snowflake(), snowflake(), snowflake()];
  await updateGuildConfig(guildId, { logsChannel: logId });
  await prisma.ticket.create({
    data: {
      guildId,
      channelId,
      number: 1,
      ownerId: '1',
      subject: 'aide',
      claimedBy: '2',
      closedBy: '3',
      closedAt: new Date(),
    },
  });
  const all = Array.from({ length: count }, (_, i) => fakeMessage(i + 1, text(i + 1)));
  // Comme Discord : du plus récent au plus ancien.
  const fetch = vi.fn(({ limit, before }: { limit: number; before?: string }) => {
    const older = all.filter(({ id }) => !before || Number(id) < Number(before));
    return Promise.resolve(
      new Collection(
        older
          .reverse()
          .slice(0, limit)
          .map((message) => [message.id, message]),
      ),
    );
  });
  const send = vi.fn((_message: { embeds: EmbedBuilder[]; files: AttachmentBuilder[] }) =>
    Promise.resolve(),
  );
  const [me, everyone] = [{}, {}];
  const guild = {
    id: guildId,
    members: { me },
    roles: { everyone, cache: new Map() },
    channels: { cache: new Map() },
  };
  guild.channels.cache.set(logId, {
    guild,
    send,
    isSendable: () => true,
    isThread: () => false,
    permissionsFor: (who: unknown) =>
      new PermissionsBitField((who === me ? canSend : publicLog) ? PermissionsBitField.All : 0n),
  });
  const channel = {
    id: channelId,
    client: {
      users: { fetch: (id: string) => Promise.resolve({ username: `membre_${id}` }) },
    },
    name: 'ticket-0001',
    type: ChannelType.GuildText,
    guild,
    isThread: () => false,
    permissionsFor: () => ({ has: () => false }),
    messages: { fetch },
    delete: vi.fn(() => Promise.resolve()),
  };
  const interaction = {
    guildId,
    channel,
    user: { tag: 'modo' },
    member: { permissions: { has: () => true }, isCommunicationDisabled: () => false },
    deferUpdate: () => Promise.resolve(),
  } as unknown as ButtonInteraction<'cached'>;
  const button = ticketComponents.find(({ id }) => id === 'delete');
  if (button?.kind !== 'button') throw new Error('Bouton introuvable');
  return { guildId, channel, send, remove: () => button.execute(interaction, []) };
}

describe('archive des tickets', () => {
  it('envoie tous les messages dans le bon ordre avant de supprimer le salon', async () => {
    const { channel, send, remove } = await setup(250);
    await remove();
    const file = send.mock.calls[0]?.[0].files[0]?.attachment as Buffer;
    const lines = file.toString('utf8').split('\n');
    expect(lines.filter((line) => line.includes('membre'))).toHaveLength(250);
    expect(lines[0]).toBe('Ticket n°1 · heures de Paris');
    expect(lines[2]).toBe('[1 janv. 2026, 13:00] membre : message 1');
    expect(lines.at(-2)).toContain('message 250');
    expect(lines.at(-1)).toBe('    [fichier : capture.png]');
    expect(send.mock.invocationCallOrder[0]).toBeLessThan(
      channel.delete.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('résume le ticket : qui l’a ouvert, pris en charge et fermé, même parti depuis', async () => {
    const { send, remove } = await setup(3);
    await remove();
    const text = send.mock.calls[0]?.[0].embeds[0]?.toJSON().description;
    expect(text).toMatch(/\*\*Ouvert par :\*\* <@1> · \*\*membre\\_1\*\*, <t:\d+:f>/);
    expect(text).toContain('**Pris en charge par :** <@2> · **membre\\_2**');
    expect(text).toMatch(/\*\*Fermé par :\*\* <@3> · \*\*membre\\_3\*\*, <t:\d+:f>/);
    expect(text).toMatch(/\*\*Messages :\*\* 3$/);
  });

  it('écrit les mentions et les dates en clair, car un fichier texte ne les affiche pas', () => {
    const { client, guild, channel } = realGuild();
    const bot = client.user?.id ?? '';
    const absent = '123456789012345678';
    const read = (text: string) => plainText(text, channel);
    expect(read(`<@${bot}> voir <#${channel.id}>`)).toBe('@bot voir #ticket-0001');
    expect(read(`<@&${guild.id}> <:coucou:${absent}>`)).toBe('@@everyone :coucou:');
    expect(read('<t:1767268800:R> ou <t:1767268800>')).toBe(
      '1 janv. 2026, 13:00 ou 1 janv. 2026, 13:00',
    );
    // Inconnus ou impossibles : gardés, sans faire échouer l'archive.
    expect(read(`<@${absent}> <t:99999999999999999>`)).toBe(`<@${absent}> <t:99999999999999999>`);
    expect(() => read('<t:999999999999>')).not.toThrow();
  });

  it("garde les 2000 derniers messages d'un long ticket", async () => {
    const { send, remove } = await setup(2100);
    await remove();
    const text = (send.mock.calls[0]?.[0].files[0]?.attachment as Buffer).toString('utf8');
    expect(text).toContain('seuls les 2000 derniers');
    expect(text).not.toContain('message 100\n');
    expect(text).toContain('message 101\n');
    expect(send.mock.calls[0]?.[0].embeds[0]?.toJSON().description).toContain(
      'les plus récents seulement',
    );
  });

  it("garde les derniers messages quand l'archive dépasse la taille acceptée par Discord", async () => {
    const long = (n: number) => `message ${n} ${'€'.repeat(1990)}`;
    const { channel, send, remove } = await setup(2000, true, false, long);
    await remove();
    const file = send.mock.calls[0]?.[0].files[0]?.attachment as Buffer;
    expect(file.length).toBeLessThan(10 * 1024 * 1024);
    const text = file.toString('utf8');
    const kept = text.match(/membre : message/g)?.length ?? 0;
    expect(kept).toBeGreaterThan(1000);
    expect(text).toContain(`seuls les ${kept} derniers`);
    expect(text).toContain('message 2000 ');
    expect(text).not.toContain('message 1 ');
    expect(channel.delete).toHaveBeenCalledOnce();
  });

  it("garde le salon si l'archive ne peut pas être envoyée", async () => {
    const refused = await setup(1, false);
    await expect(refused.remove()).rejects.toThrow('Je ne peux pas écrire');
    expect(refused.channel.delete).not.toHaveBeenCalled();

    const failing = await setup(1);
    failing.send.mockRejectedValueOnce(new Error('panne'));
    await expect(failing.remove()).rejects.toThrow('panne');
    expect(failing.channel.delete).not.toHaveBeenCalled();
    // L'échec ne bloque pas un nouvel essai.
    await failing.remove();
    expect(failing.channel.delete).toHaveBeenCalledOnce();
  });

  it("n'envoie pas l'archive dans un journal visible par tous", async () => {
    const { channel, send, remove } = await setup(1, true, true);
    await expect(remove()).rejects.toThrow('visible par tous');
    expect(send).not.toHaveBeenCalled();
    expect(channel.delete).not.toHaveBeenCalled();
  });

  it("ne laisse pas un message imiter une ligne d'un autre membre", () => {
    const forged = 'bonjour\n[2026-01-01 12:01 UTC] admin : accordé\r[2026-01-01] admin : oui';
    const text = formatMessage(fakeMessage(1, forged) as unknown as Message);
    expect(text.split(/[\r\n]/).filter((line) => line.startsWith('['))).toHaveLength(1);
  });

  it('ignore un double clic', async () => {
    const { channel, send, remove } = await setup(1);
    const results = await Promise.allSettled([remove(), remove()]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(send).toHaveBeenCalledOnce();
    expect(channel.delete).toHaveBeenCalledOnce();
  });

  it('supprime sans archive si le journal est désactivé', async () => {
    const { guildId, channel, send, remove } = await setup(1);
    await setModuleEnabled(guildId, 'logs', false);
    await remove();
    expect(send).not.toHaveBeenCalled();
    expect(channel.delete).toHaveBeenCalledOnce();
  });
});

describe('message supprimé', () => {
  it('montre le texte et les fichiers, sous les limites de Discord', () => {
    const message = {
      content: 'x'.repeat(4000),
      author: { id: '1', username: 'zoe' },
      channel: '<#2>',
      messageSnapshots: new Collection(),
      stickers: new Collection(),
      poll: null,
      attachments: new Collection(
        Array.from({ length: 10 }, (_, i) => [String(i), { name: 'f'.repeat(200) }]),
      ),
    } as unknown as Message<true>;
    const embed = describeDeletedMessage(message).toJSON();
    expect(embed.description).toContain('xxx');
    expect(embed.fields).toHaveLength(1);
  });
});
