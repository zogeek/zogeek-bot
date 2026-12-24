import { Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { createBot } from '../src/core/bot';

describe('client Discord', () => {
  // Discord oublie l'activité à chaque nouvelle session : elle doit partir avec l'identification.
  it('garde son activité après une reconnexion', async () => {
    const login = vi.spyOn(Client.prototype, 'login').mockResolvedValue('');
    const bot = createBot([]);
    await bot.start();
    const client = login.mock.contexts[0] as Client;
    login.mockRestore();
    expect(client.options.presence?.activities?.[0]?.name).toContain('/help');
    await bot.stop();
  });
});
