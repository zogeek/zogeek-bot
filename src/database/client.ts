import { PrismaPg } from '@prisma/adapter-pg';

import { env } from '../config/env';
import { PrismaClient, type Prisma } from '../generated/prisma/client';
import { Semaphore } from '../lib/semaphore';

// L'adaptateur ignore le paramètre `?schema=` de l'URL : il faut le lui donner à part.
const schema = new URL(env.DATABASE_URL).searchParams.get('schema') ?? undefined;

/** Connexions à la base ouvertes en même temps au maximum. */
const POOL_SIZE = 10;
/** Transactions qui attendent Discord : le reste du bot garde les autres connexions. */
const MAX_DISCORD_TRANSACTIONS = 5;

export const prisma = new PrismaClient({
  adapter: new PrismaPg(
    // Sans délai maximum, le bot resterait bloqué si la base ne répond pas.
    { connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5_000, max: POOL_SIZE },
    { schema },
  ),
  transactionOptions: { maxWait: 5_000, timeout: 10_000 },
});

const discordSlots = new Semaphore(MAX_DISCORD_TRANSACTIONS);

/**
 * Transaction qui appelle Discord. Une limite de débit peut le faire attendre : si la transaction
 * expirait avant lui, l'action serait faite mais pas enregistrée. Leur nombre est limité, sinon
 * quelques appels lents occuperaient toutes les connexions et plus aucune commande ne répondrait.
 */
export function discordTransaction<T>(
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return discordSlots.run(() => prisma.$transaction(run, { timeout: 60_000 }));
}
