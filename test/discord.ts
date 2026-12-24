import {
  ChannelType,
  Client,
  GatewayIntentBits,
  OverwriteType,
  Status,
  type Guild,
  type Partials,
  type TextChannel,
} from 'discord.js';
import { vi } from 'vitest';

import { snowflake } from './helpers';

interface Internals {
  guilds: { _add(data: unknown): Guild };
  users: { _add(data: unknown): unknown };
  actions: Record<string, { handle(data: unknown, shard: unknown): unknown }>;
}

/**
 * Vrai client discord.js, jamais connecté : seuls les appels à l'API sont remplacés.
 * À préférer à un objet simulé quand le comportement de la bibliothèque compte (cache, types).
 * Le salon a une permission pour `ownerId`, un membre absent du cache.
 */
export function realGuild(partials: Partials[] = []) {
  const client = new Client({ intents: [GatewayIntentBits.Guilds], partials });
  const internals = client as unknown as Internals;
  const put = vi.fn((_route: string, _options?: unknown) => Promise.resolve({}));
  client.rest.put = put;
  client.user = internals.users._add({
    id: snowflake(),
    username: 'bot',
    discriminator: '0',
    bot: true,
  }) as typeof client.user;

  const [guildId, channelId, ownerId] = [snowflake(), snowflake(), snowflake()];
  const guild = internals.guilds._add({
    id: guildId,
    name: 'Serveur',
    owner_id: snowflake(),
    member_count: 3,
    roles: [
      { id: guildId, name: '@everyone', permissions: '0', position: 0, color: 0, colors: {} },
    ],
    members: [],
    channels: [
      {
        id: channelId,
        guild_id: guildId,
        name: 'ticket-0001',
        type: ChannelType.GuildText,
        position: 0,
        permission_overwrites: [
          { id: ownerId, type: OverwriteType.Member, allow: '1024', deny: '0' },
        ],
      },
    ],
  });
  /** Joue un événement reçu de Discord. */
  const receive = (action: string, data: unknown) =>
    internals.actions[action]?.handle(
      data,
      // Pour cette action, un second argument veut dire « appel interne » : rien ne serait émis.
      action === 'MessageReactionAdd' ? undefined : { status: Status.Ready },
    );
  const channel = guild.channels.cache.get(channelId) as TextChannel;
  return { client, guild, channel, ownerId, put, receive };
}
