import {
  Collection,
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { getGuildSettings } from '../src/core/guild-settings';
import type { Command } from '../src/core/module';
import { prisma } from '../src/database/client';
import { birthdays } from '../src/modules/birthdays/commands/birthdays';
import { item } from '../src/modules/economy/commands/item';
import { rewards } from '../src/modules/levels/commands/rewards';
import { security } from '../src/modules/security/commands/security';
import { welcome } from '../src/modules/welcome/commands/welcome';
import { snowflake } from './helpers';

const { ManageGuild, ManageRoles } = PermissionFlagsBits;

/** Lance une commande qui fait donner un rôle par le bot, avec ces permissions sur le serveur. */
function setup(command: Command, subcommand: string, permissions: bigint[]) {
  const guildId = snowflake();
  const all = new PermissionsBitField(PermissionsBitField.All);
  const guild = {
    id: guildId,
    ownerId: 'proprio',
    name: 'Serveur',
    memberCount: 2,
    client: { user: { id: 'bot' } },
    members: { me: { permissions: all } },
    channels: { cache: new Map() },
    roles: { cache: new Map<string, unknown>() },
    autoModerationRules: { fetch: () => Promise.resolve(new Collection()) },
  };
  const role = {
    id: snowflake(),
    guild,
    managed: false,
    editable: true,
    permissions: new PermissionsBitField(),
  };
  guild.roles.cache.set(role.id, role);
  const interaction = {
    guild,
    guildId,
    user: { id: 'membre', username: 'zoé' },
    member: {
      id: 'membre',
      guild,
      user: { username: 'zoé' },
      permissions: new PermissionsBitField(permissions),
      roles: { highest: { comparePositionTo: () => 1 } },
    },
    channel: {
      guild,
      isThread: () => false,
      permissionsFor: () => all,
      send: vi.fn(() => Promise.resolve()),
    },
    options: {
      getSubcommand: () => subcommand,
      getRole: () => role,
      getInteger: (name: string) => (name === 'sell-price' ? null : 5),
      getString: (name: string) => (name === 'name' ? 'Accès' : null),
    },
    reply: () => Promise.resolve(),
    deferReply: () => Promise.resolve(),
    editReply: () => Promise.resolve(),
  } as unknown as ChatInputCommandInteraction<'cached'>;
  /** Le bot donnerait-il maintenant ce rôle ? */
  const distributed = async () => {
    const { config } = await getGuildSettings(guildId);
    const where = { guildId, roleId: role.id };
    return (
      [config.autoRole, config.birthdayRole, config.verifiedRole].includes(role.id) ||
      (await prisma.levelReward.count({ where })) + (await prisma.item.count({ where })) > 0
    );
  };
  return { run: async () => command.execute(interaction), distributed };
}

describe('rôle donné par le bot, choisi dans un réglage', () => {
  it.each([
    ['/item set', item, 'set'],
    ['/rewards set', rewards, 'set'],
    ['/welcome role', welcome, 'role'],
    ['/birthdays role', birthdays, 'role'],
    ['/security verification', security, 'verification'],
  ])('%s demande aussi de pouvoir gérer les rôles', async (_name, command, subcommand) => {
    const refused = setup(command, subcommand, [ManageGuild]);
    await expect(refused.run()).rejects.toThrow('**Gérer les rôles**');
    expect(await refused.distributed()).toBe(false);

    const accepted = setup(command, subcommand, [ManageGuild, ManageRoles]);
    await accepted.run();
    expect(await accepted.distributed()).toBe(true);
  });
});
