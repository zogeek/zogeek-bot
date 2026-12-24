import {
  ChannelType,
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { describe, expect, it } from 'vitest';

import { UserError } from '../src/core/errors';
import { updateGuildConfig } from '../src/core/guild-settings';
import type { Command } from '../src/core/module';
import { prisma } from '../src/database/client';
import { lock, unlock } from '../src/modules/moderation/commands/lock';
import { slowmode } from '../src/modules/moderation/commands/slowmode';
import { untimeout } from '../src/modules/moderation/commands/untimeout';
import { roles } from '../src/modules/roles/commands/roles';
import { securityModule } from '../src/modules/security';
import { ticket } from '../src/modules/tickets/commands/ticket';
import { tickets } from '../src/modules/tickets/commands/tickets';
import { snowflake } from './helpers';

/** Note l'ordre des réponses et des appels à l'API Discord. */
function setup(subcommand = '') {
  const calls: string[] = [];
  const record = (name: string) => () => {
    calls.push(name);
    return Promise.resolve();
  };
  const [guildId, channelId] = [snowflake(), snowflake()];
  const role = {
    id: snowflake(),
    name: 'Membre',
    guild: { id: guildId, ownerId: 'proprio' },
    managed: false,
    editable: true,
    permissions: new PermissionsBitField(),
  };
  const target = {
    id: snowflake(),
    roles: { highest: {} },
    moderatable: true,
    isCommunicationDisabled: () => true,
    timeout: record('discord'),
  };
  const interaction = {
    guildId,
    channelId,
    user: { id: 'proprio', tag: 'proprio' },
    client: { user: { id: 'bot' } },
    guild: {
      id: guildId,
      ownerId: 'proprio',
      roles: { everyone: {}, cache: new Map([[role.id, role]]) },
    },
    memberPermissions: new PermissionsBitField(PermissionsBitField.All),
    member: {
      id: 'proprio',
      permissions: new PermissionsBitField(PermissionsBitField.All),
      roles: { highest: {}, cache: new Map(), add: record('discord') },
    },
    channel: {
      id: channelId,
      type: ChannelType.GuildText,
      isThread: () => false,
      guild: { members: { me: null } },
      send: record('discord'),
      setRateLimitPerUser: record('discord'),
      permissionOverwrites: {
        cache: new Map<string, unknown>(),
        edit: record('discord'),
        delete: record('discord'),
      },
    },
    options: {
      getSubcommand: () => subcommand,
      getMember: () => target,
      getInteger: () => 5,
      getString: () => null as string | null,
      getRole: (name: string) => (name === 'role1' ? role : null),
    },
    deferReply: record('defer'),
    reply: record('reply'),
    editReply: record('edit'),
  };
  return { calls, interaction, guildId, channelId, role };
}
const ORDER = ['defer', 'discord', 'edit'];

/** Un appel à Discord peut attendre une limite de débit : répondre avant, sous 3 secondes. */
describe('réponse sous 3 secondes', () => {
  it.each<[string, Command, string]>([
    ['/lock', lock, ''],
    ['/unlock', unlock, ''],
    ['/slowmode', slowmode, ''],
    ['/untimeout', untimeout, ''],
    ['/roles', roles, ''],
    ['/tickets panel', tickets, 'panel'],
    ['/ticket add', ticket, 'add'],
    ['/ticket remove', ticket, 'remove'],
  ])('%s répond avant d’appeler Discord', async (_name, command, subcommand) => {
    const { calls, interaction, guildId, channelId } = setup(subcommand);
    interaction.options.getString = () => 'texte';
    await prisma.ticket.create({
      data: { guildId, channelId, number: 1, ownerId: snowflake(), subject: 'aide' },
    });
    await command.execute(interaction as unknown as ChatInputCommandInteraction<'cached'>);
    expect(calls).toEqual(ORDER);
  });

  it('le bouton de vérification répond avant de donner le rôle', async () => {
    const { calls, interaction, guildId, role } = setup();
    await updateGuildConfig(guildId, { verifiedRole: role.id });
    const verify = securityModule.components?.find(({ id }) => id === 'verify');
    if (verify?.kind !== 'button') throw new Error('Bouton introuvable');
    await verify.execute(interaction as unknown as ButtonInteraction<'cached'>, []);
    expect(calls).toEqual(ORDER);
  });
});

describe('/lock', () => {
  it('refuse un salon déjà en lecture seule, que /unlock ouvrirait ensuite à tous', async () => {
    const { calls, interaction, guildId } = setup();
    interaction.channel.permissionOverwrites.cache.set(guildId, {
      deny: new PermissionsBitField('SendMessages'),
    });
    await expect(
      lock.execute(interaction as unknown as ChatInputCommandInteraction<'cached'>),
    ).rejects.toThrow(UserError);
    expect(calls).toEqual([]);
  });
});
