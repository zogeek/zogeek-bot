import {
  ChannelType,
  Collection,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { serverinfo } from '../src/modules/utility/commands/serverinfo';
import { snowflake } from './helpers';

describe('/serverinfo', () => {
  // Discord limite la demande de la liste des membres à une toutes les 30 secondes.
  it('/serverinfo répond même si Discord refuse la liste des membres', async () => {
    const guild = {
      id: snowflake(),
      name: 'Les _amis_',
      memberCount: 50,
      approximatePresenceCount: 5,
      premiumTier: 0,
      premiumSubscriptionCount: 0,
      features: [],
      createdAt: new Date(),
      iconURL: () => null,
      bannerURL: () => null,
      fetchOwner: () => Promise.resolve('<@1>'),
      channels: {
        cache: new Collection(
          [
            ChannelType.GuildText,
            ChannelType.GuildAnnouncement,
            ChannelType.GuildForum,
            ChannelType.GuildVoice,
            ChannelType.GuildStageVoice,
          ].map((type) => [snowflake(), { type }]),
        ),
      },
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
    const embed = editReply.mock.calls[0]?.[0].embeds[0]?.toJSON();
    const text = JSON.stringify(embed);
    expect(text).toContain('**Total :** 50');
    expect(text).toContain('**Bots :** inconnu');
    // Un salon d'annonces ou un forum manquait au total.
    expect(text).toContain('**Textuels :** 2\\n**Forums :** 1\\n**Vocaux :** 2');
    expect(embed?.title).toBe('📊 Informations sur Les \\_amis\\_');
  });
});
