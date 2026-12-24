import { inspect } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

/** Charge le client de la base avec cette adresse, et renvoie tout ce que Node afficherait. */
async function startWith(databaseUrl: string): Promise<string> {
  const shown: unknown[] = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => void shown.push(...args));
  vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('Arrêt du bot');
  });
  vi.stubEnv('DATABASE_URL', databaseUrl);
  vi.resetModules();
  await import('../src/database/client.js').catch((error: unknown) => shown.push(error));
  return shown.map((value) => inspect(value)).join('\n');
}

describe('adresse de la base', () => {
  it.each(['Faux/Secret', 'Faux#Secret', 'Faux?Secret'])(
    "n'affiche pas un mot de passe qui la rend illisible : %s",
    async (password) => {
      const shown = await startWith(`postgresql://zogeek:${password}@localhost:5433/zogeek_test`);
      expect(shown).not.toContain('Secret');
      expect(shown).toContain('DATABASE_URL');
    },
  );

  it('accepte ce mot de passe une fois ses caractères encodés', async () => {
    expect(
      await startWith('postgresql://zogeek:Faux%2FSecret@localhost:5433/zogeek_test?schema=public'),
    ).toBe('');
  });

  it("ne donne qu'une raison pour une adresse d'un autre type", async () => {
    const shown = await startWith('mysql//zogeek:FauxSecret@localhost');
    expect(shown).toContain('doit commencer par postgresql://');
    expect(shown).not.toContain('illisible');
    expect(shown).not.toContain('Secret');
  });
});
