import { Collection, type ChatInputCommandInteraction, type EmbedBuilder } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { serverinfo } from '../src/modules/utility/commands/serverinfo';
import { snowflake } from './helpers';

describe('/serverinfo', () => {
  // Discord limite la demande de la liste des membres à une toutes les 30 secondes.
  it('/serverinfo répond même si Discord refuse la liste des membres', async () => {
    const guild = {
      id: snowflake(),
      name: 'Serveur',
      memberCount: 50,
      approximatePresenceCount: 5,
      premiumTier: 0,
      premiumSubscriptionCount: 0,
      features: [],
      createdAt: new Date(),
      iconURL: () => null,
      bannerURL: () => null,
      fetchOwner: () => Promise.resolve('<@1>'),
      channels: { cache: new Collection() },
      members: {
        cache: new Collection(),
        fetch: () => Promise.reject(new Error('Request with opcode 8 was rate limited')),
      },
    };
    const editReply = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve());
    await serverinfo.execute({
      guild: { fetch: () => Promise.resolve(guild) },
      deferReply: () => Promise.resolve(),
      editReply,
    } as unknown as ChatInputCommandInteraction<'cached'>);
    const text = JSON.stringify(editReply.mock.calls[0]?.[0].embeds[0]?.toJSON());
    expect(text).toContain('**Total :** 50');
    expect(text).toContain('**Bots :** inconnu');
  });
});
