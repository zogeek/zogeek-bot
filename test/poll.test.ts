import {
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { poll } from '../src/modules/utility/commands/poll';

function setup(permissions: bigint[]) {
  const reply = vi.fn(() => Promise.resolve());
  const interaction = {
    memberPermissions: new PermissionsBitField(permissions),
    options: {
      getString: (name: string) => (name === 'choice3' ? null : name),
      getInteger: () => null,
      getBoolean: () => null,
    },
    reply,
  } as unknown as ChatInputCommandInteraction<'cached'>;
  return { reply, run: () => poll.execute(interaction) };
}

describe('/poll', () => {
  it('respecte la permission de Discord de créer des sondages', async () => {
    const allowed = setup([PermissionFlagsBits.SendPolls]);
    await allowed.run();
    expect(allowed.reply).toHaveBeenCalledOnce();

    const denied = setup([PermissionFlagsBits.SendMessages]);
    await expect(denied.run()).rejects.toThrow(UserError);
    expect(denied.reply).not.toHaveBeenCalled();
  });
});
