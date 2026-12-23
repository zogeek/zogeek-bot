import { PrismaPg } from '@prisma/adapter-pg';

import { env } from '../config/env';
import { PrismaClient } from '../generated/prisma/client';

// L'adaptateur ignore le paramètre `?schema=` de l'URL : il faut le lui donner à part.
const schema = new URL(env.DATABASE_URL).searchParams.get('schema') ?? undefined;

export const prisma = new PrismaClient({
  adapter: new PrismaPg(
    // Sans délai maximum, le bot resterait bloqué si la base ne répond pas.
    { connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5_000 },
    { schema },
  ),
  transactionOptions: { maxWait: 5_000, timeout: 10_000 },
});
