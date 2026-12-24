import type { ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { transfer } from '../src/modules/economy/commands/transfer';
import { createUser, findUser, snowflake } from './helpers';

describe('/transfer', () => {
  it("/transfer refuse d'envoyer des coins à quelqu'un qui n'est pas sur le serveur", async () => {
    const guildId = snowflake();
    const sender = await createUser(guildId, { coins: 100 });
    const reply = vi.fn(() => Promise.resolve());
    const interaction = {
      guildId,
      user: { id: sender.userId },
      options: {
        getUser: () => ({ id: snowflake(), bot: false }),
        getMember: () => null,
        getInteger: () => 50,
      },
      reply,
    } as unknown as ChatInputCommandInteraction<'cached'>;
    await expect(transfer.execute(interaction)).rejects.toThrow(UserError);
    expect((await findUser(guildId, sender.userId)).coins).toBe(100);
  });
});
