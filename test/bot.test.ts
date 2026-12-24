import { Client, Events } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { createBot } from '../src/core/bot';
import { defineEvent, type BotModule } from '../src/core/module';
import { prisma } from '../src/database/client';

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

  it("attend la fin des actions en cours avant de se déconnecter, et n'en commence plus", async () => {
    const steps: string[] = [];
    let finish = () => {};
    const module: BotModule = {
      name: 'essai',
      label: 'Essai',
      emoji: '🧪',
      description: 'Essai',
      core: true,
      events: [
        defineEvent({
          event: 'guildMemberAdd',
          async execute() {
            steps.push('début');
            await new Promise<void>((resolve) => (finish = resolve));
            steps.push('fin');
          },
        }),
      ],
    };
    const login = vi.spyOn(Client.prototype, 'login').mockResolvedValue('');
    const destroy = vi.spyOn(Client.prototype, 'destroy').mockImplementation(() => {
      steps.push('déconnexion');
      return Promise.resolve();
    });
    // Les autres tests du fichier gardent la connexion.
    const disconnect = vi.spyOn(prisma, '$disconnect').mockResolvedValue();
    try {
      const bot = createBot([module]);
      await bot.start();
      const client = login.mock.contexts[0] as Client;
      client.emit(Events.GuildMemberAdd, { guild: { id: '1' } } as never);
      const stopped = bot.stop();
      client.emit(Events.GuildMemberAdd, { guild: { id: '1' } } as never);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(steps).toEqual(['début']);
      finish();
      await stopped;
      expect(steps).toEqual(['début', 'fin', 'déconnexion']);
    } finally {
      for (const spy of [login, destroy, disconnect]) spy.mockRestore();
    }
  });
});
