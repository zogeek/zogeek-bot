import { randomInt } from 'node:crypto';

import { prisma } from '../src/database/client';

/** ID unique : chaque test travaille sur ses propres serveurs et membres. */
export function snowflake(): string {
  return `1${String(randomInt(1e8)).padStart(8, '0')}${String(randomInt(1e9)).padStart(9, '0')}`;
}

export async function createUser(guildId: string, data: { coins?: number; bank?: number } = {}) {
  return prisma.user.create({ data: { userId: snowflake(), guildId, ...data } });
}

export function findUser(guildId: string, userId: string) {
  return prisma.user.findUniqueOrThrow({ where: { userId_guildId: { userId, guildId } } });
}

/** Lance `count` fois l'action en même temps et compte les réussites. */
export async function race(count: number, action: () => Promise<unknown>): Promise<number> {
  const results = await Promise.allSettled(Array.from({ length: count }, action));
  return results.filter((result) => result.status === 'fulfilled').length;
}
