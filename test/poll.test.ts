import {
  MessageFlags,
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { poll } from '../src/modules/utility/commands/poll';

function setup(permissions: bigint[], thread = false) {
  const reply = vi.fn((_message: { content?: string; flags?: number; poll?: unknown }) =>
    Promise.resolve(),
  );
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
  const run = async () => {
    await poll.execute(interaction);
    return reply.mock.lastCall?.[0];
  };
  return { reply, run };
}

describe('/poll', () => {
  it('respecte la permission de Discord de créer des sondages', async () => {
    const allowed = setup([PermissionFlagsBits.SendPolls, PermissionFlagsBits.SendMessages]);
    expect((await allowed.run())?.poll).toBeDefined();
    expect(allowed.reply).toHaveBeenCalledOnce();

    const denied = setup([PermissionFlagsBits.SendMessages]);
    expect((await denied.run())?.poll).toBeUndefined();
    expect(denied.reply).toHaveBeenCalledOnce();
  });

  it('refuse un sondage là où le membre ne peut pas écrire', async () => {
    const { SendPolls, SendMessages, SendMessagesInThreads } = PermissionFlagsBits;
    const refusal = async (...options: Parameters<typeof setup>) =>
      (await setup(...options).run())?.content;
    expect(await refusal([SendPolls])).toContain('Envoyer des messages');
    expect(await refusal([SendPolls, SendMessages], true)).toContain('dans les fils');
    expect((await setup([SendPolls, SendMessagesInThreads], true).run())?.poll).toBeDefined();
  });

  it('rend en privé la question et les réponses, avec le délai avant de réessayer', async () => {
    const message = await setup([]).run();
    expect(message?.flags).toBe(MessageFlags.Ephemeral);
    expect(message?.content).toContain('30s');
    expect(JSON.stringify(message)).toContain('question\\nchoice1\\nchoice2\\nchoice4');
  });
});
