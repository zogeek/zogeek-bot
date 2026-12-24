import {
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { poll } from '../src/modules/utility/commands/poll';

function setup(permissions: bigint[], thread = false) {
  const reply = vi.fn(() => Promise.resolve());
  const interaction = {
    channel: { isThread: () => thread },
    member: { permissions: new PermissionsBitField(PermissionFlagsBits.ManageGuild) },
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
    const allowed = setup([PermissionFlagsBits.SendPolls, PermissionFlagsBits.SendMessages]);
    await allowed.run();
    expect(allowed.reply).toHaveBeenCalledOnce();

    const denied = setup([PermissionFlagsBits.SendMessages]);
    await expect(denied.run()).rejects.toThrow(UserError);
    expect(denied.reply).not.toHaveBeenCalled();
  });

  it('refuse un sondage là où le membre ne peut pas écrire', async () => {
    const { SendPolls, SendMessages, SendMessagesInThreads } = PermissionFlagsBits;
    await expect(setup([SendPolls]).run()).rejects.toThrow('Envoyer des messages');
    await expect(setup([SendPolls, SendMessages], true).run()).rejects.toThrow('dans les fils');
    await setup([SendPolls, SendMessagesInThreads], true).run();
  });
});
