import { PrismaPg } from '@prisma/adapter-pg';

import { env } from '../config/env';
import { PrismaClient } from '../generated/prisma/client';

// L'adaptateur ignore le paramètre `?schema=` de l'URL : il faut le lui donner à part.
const schema = new URL(env.DATABASE_URL).searchParams.get('schema') ?? undefined;

/**
 * Options d'une transaction qui appelle Discord : une limite de débit peut le faire attendre.
 * Si la transaction expirait avant lui, l'action serait faite mais pas enregistrée.
 */
export const DISCORD_TRANSACTION = { timeout: 60_000 };

export const prisma = new PrismaClient({
  adapter: new PrismaPg(
    // Sans délai maximum, le bot resterait bloqué si la base ne répond pas.
    { connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5_000 },
    { schema },
  ),
  transactionOptions: { maxWait: 5_000, timeout: 10_000 },
});
