import {
  ChannelType,
  Collection,
  PermissionFlagsBits,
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
import { forgetLock, lockChannel, unlockChannel } from '../src/modules/moderation/lock.service';
import { slowmode } from '../src/modules/moderation/commands/slowmode';
import { untimeout } from '../src/modules/moderation/commands/untimeout';
import { roles } from '../src/modules/roles/commands/roles';
import { securityModule } from '../src/modules/security';
import { ticket } from '../src/modules/tickets/commands/ticket';
import { tickets } from '../src/modules/tickets/commands/tickets';
import { race, snowflake } from './helpers';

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
    user: { bot: true },
    roles: { highest: {}, cache: new Collection<string, { sees: boolean }>() },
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
      members: { me: null },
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
      permissionsFor: ({ sees }: { sees?: boolean }) =>
        new PermissionsBitField(sees ? 'ViewChannel' : []),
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
    interaction.channel.permissionOverwrites.cache.set(interaction.options.getMember().id, {
      deny: new PermissionsBitField(),
    });
    if (command === unlock) {
      interaction.channel.permissionOverwrites.cache.set(guildId, {
        allow: new PermissionsBitField(),
        deny: new PermissionsBitField('SendMessages'),
      });
    }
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

describe('/lock sans la permission des fils', () => {
  // Discord refuse qu'un bot règle une permission qu'il n'a pas lui-même.
  it('dit quelle permission manque au bot', async () => {
    const { calls, interaction } = setup();
    const permissions = new PermissionsBitField(['ManageRoles', 'SendMessages']);
    Object.assign(interaction.guild, { members: { me: { permissions } } });
    await expect(
      lock.execute(interaction as unknown as ChatInputCommandInteraction<'cached'>),
    ).rejects.toThrow('Envoyer des messages dans les fils');
    expect(calls).toEqual([]);
  });
});

describe('/unlock', () => {
  const { SendMessages, SendMessagesInThreads } = PermissionFlagsBits;

  it.each([
    ['ouvert exprès', SendMessages | SendMessagesInThreads, 0n, true, true],
    ['aux fils fermés', 0n, SendMessagesInThreads, null, false],
    ['sans réglage', 0n, 0n, null, null],
  ])('rend à un salon %s ses permissions', async (_name, allow, deny, messages, threads) => {
    const { interaction, guildId } = setup();
    const edits: unknown[] = [];
    const { permissionOverwrites } = interaction.channel;
    permissionOverwrites.edit = ((_role: unknown, options: unknown) => {
      edits.push(options);
      return Promise.resolve();
    }) as typeof permissionOverwrites.edit;
    permissionOverwrites.cache.set(guildId, {
      allow: new PermissionsBitField(allow),
      deny: new PermissionsBitField(deny),
    });
    const fake = interaction as unknown as ChatInputCommandInteraction<'cached'>;
    await lock.execute(fake);
    await unlock.execute(fake);
    // Une seconde fois effacerait l'autorisation rendue.
    await expect(unlock.execute(fake)).rejects.toThrow("n'est pas verrouillé");
    expect(edits).toEqual([
      { SendMessages: false, SendMessagesInThreads: false },
      { SendMessages: messages, SendMessagesInThreads: threads },
    ]);
  });
});

describe('verrouillage enregistré', () => {
  const none = { sendMessages: null, sendMessagesInThreads: null };

  it("n'est pas gardé si Discord refuse, ni après la suppression du salon", async () => {
    const [guildId, channelId] = [snowflake(), snowflake()];
    const count = () => prisma.channelLock.count({ where: { channelId } });
    await expect(
      lockChannel(guildId, channelId, none, () => Promise.reject(new Error('Discord'))),
    ).rejects.toThrow('Discord');
    expect(await count()).toBe(0);

    await lockChannel(guildId, channelId, none, () => Promise.resolve());
    expect(await count()).toBe(1);
    await forgetLock(channelId);
    expect(await count()).toBe(0);
  });

  it('ne se rend qu’une fois, même avec des /unlock simultanés', async () => {
    const channelId = snowflake();
    const open = { sendMessages: true, sendMessagesInThreads: true };
    await lockChannel(snowflake(), channelId, open, () => Promise.resolve());
    const seen: (boolean | null)[] = [];
    let closed = true;
    const unlocked = await race(4, () =>
      unlockChannel(
        channelId,
        () => closed,
        ({ sendMessages }) => {
          seen.push(sendMessages);
          closed = false;
          return Promise.resolve();
        },
      ),
    );
    expect(unlocked).toBe(1);
    expect(seen).toEqual([true]);
  });
});

describe('/slowmode', () => {
  it('nomme la permission qui manque au bot dans un fil', async () => {
    const { calls, interaction } = setup();
    interaction.channel.isThread = () => true;
    await expect(
      slowmode.execute({
        ...interaction,
        appPermissions: new PermissionsBitField('ManageChannels'),
      } as unknown as ChatInputCommandInteraction<'cached'>),
    ).rejects.toThrow('Gérer les fils');
    expect(calls).toEqual([]);
  });
});

describe('/ticket remove', () => {
  it.each([
    ["n'a pas été ajouté", false],
    ['par son rôle', true],
  ])('explique qu’un membre %s', async (text, sees) => {
    const { calls, interaction, guildId, channelId } = setup('remove');
    const target = interaction.options.getMember();
    target.roles.cache.set('role', { sees });
    await prisma.ticket.create({
      data: { guildId, channelId, number: 1, ownerId: snowflake(), subject: 'aide' },
    });
    await expect(
      ticket.execute({
        ...interaction,
        options: { ...interaction.options, getMember: () => target },
      } as unknown as ChatInputCommandInteraction<'cached'>),
    ).rejects.toThrow(text);
    expect(calls).toEqual([]);
  });
});
