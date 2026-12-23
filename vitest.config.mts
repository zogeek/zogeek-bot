import { defineConfig } from 'vitest/config';

// Base réservée aux tests : elle est vidée à chaque lancement.
const databaseUrl =
  process.env.TEST_DATABASE_URL ?? 'postgresql://zogeek:zogeek@localhost:5433/zogeek_test';

if (!new URL(databaseUrl).pathname.includes('test')) {
  throw new Error('Le nom de la base de TEST_DATABASE_URL doit contenir « test »');
}

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: 'test/global-setup.mts',
    // Remplace les valeurs de .env : les tests ne voient jamais le vrai token ni la vraie base.
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      DATABASE_URL: databaseUrl,
      DISCORD_TOKEN: 'test',
      CLIENT_ID: '100000000000000000',
      GUILD_ID: '',
    },
    provide: { databaseUrl },
  },
});

declare module 'vitest' {
  interface ProvidedContext {
    databaseUrl: string;
  }
}
