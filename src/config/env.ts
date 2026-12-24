import { config } from 'dotenv';
import { z } from 'zod';

config({ quiet: true });

const snowflake = z.string('est manquant').regex(/^\d{17,20}$/, 'doit être un ID Discord');
const emptyAsUndefined = (value: unknown) => (value === '' ? undefined : value);

const schema = z.object({
  DISCORD_TOKEN: z.string('est manquant').min(1, 'est vide'),
  CLIENT_ID: snowflake,
  GUILD_ID: z.preprocess(emptyAsUndefined, snowflake.optional()),
  DATABASE_URL: z
    .string('est manquant')
    .regex(/^postgres(ql)?:\/\//, {
      error: 'doit commencer par postgresql:// (ou postgres://)',
      abort: true,
    })
    // Sinon `new URL` échouerait plus loin, avec une erreur qui affiche le mot de passe.
    .refine(
      (url) => URL.canParse(url),
      'est illisible. Si son mot de passe contient /, # ou ?, écris-les %2F, %23 et %3F, ou choisis-en un avec seulement des lettres et des chiffres',
    ),
  NODE_ENV: z.preprocess(
    emptyAsUndefined,
    z.enum(['development', 'production', 'test']).default('development'),
  ),
  LOG_LEVEL: z.preprocess(
    emptyAsUndefined,
    z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  ),
});

const result = schema.safeParse(process.env);

if (!result.success) {
  // Le logger dépend de cette configuration : on écrit directement dans la console.
  // Seuls les noms et les raisons sont affichés, jamais les valeurs.
  console.error('❌ Configuration invalide, vérifie ton fichier .env :');
  for (const issue of result.error.issues) {
    console.error(`  - ${issue.path.join('.')} : ${issue.message}`);
  }
  process.exit(1);
}

export const env = result.data;
