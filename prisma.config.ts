import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  engine: 'classic',
  datasource: {
    // Vide pendant `npm install` : `prisma generate` n'a pas besoin de la base.
    url: process.env.DATABASE_URL ?? '',
  },
});
