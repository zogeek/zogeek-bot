import {
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { roles } from '../src/modules/roles/commands/roles';

/** Lance `/roles` avec ces permissions dans le salon et sur le serveur. */
function setup(inChannel: bigint, onServer: bigint) {
  const send = vi.fn(() => Promise.resolve());
  const role = {
    id: '1',
    name: 'Membre',
    guild: { id: 'serveur', ownerId: 'proprio' },
    managed: false,
    editable: true,
    permissions: new PermissionsBitField(),
  };
  const interaction = {
    memberPermissions: new PermissionsBitField(inChannel),
    member: {
      id: 'membre',
      permissions: new PermissionsBitField(onServer),
      roles: { highest: { comparePositionTo: () => 1 } },
    },
    channel: { guild: { members: { me: null } }, isThread: () => false, send },
    options: {
      getRole: (name: string) => (name === 'role1' ? role : null),
      getString: (name: string) => (name === 'title' ? 'Titre' : null),
    },
    deferReply: () => Promise.resolve(),
    editReply: () => Promise.resolve(),
  } as unknown as ChatInputCommandInteraction<'cached'>;
  return { send, run: () => roles.execute(interaction) };
}

describe('/roles', () => {
  const { ManageRoles } = PermissionFlagsBits;

  it('refuse un membre qui gère les permissions de ce salon seulement', async () => {
    const { send, run } = setup(ManageRoles, 0n);
    await expect(run()).rejects.toThrow('sur tout le serveur');
    expect(send).not.toHaveBeenCalled();
  });

  it('accepte qui gère les rôles, ou à qui la commande a été ouverte dans Intégrations', async () => {
    for (const { send, run } of [setup(ManageRoles, ManageRoles), setup(0n, 0n)]) {
      await run();
      expect(send).toHaveBeenCalledOnce();
    }
  });
});
