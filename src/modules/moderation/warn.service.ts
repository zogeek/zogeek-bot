import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { prisma } from '../../database/client';
import {
  SanctionType,
  type Prisma,
  type Sanction,
  type WarnRule,
} from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';
import type { NewSanction } from './sanction.service';

export const MIN_WARNS = 2;
export const MAX_WARNS = 20;

/** Un avertissement à la fois par membre : deux à la suite ne donnent jamais le même total. */
async function lockWarnings(tx: Prisma.TransactionClient, guildId: string, userId: string) {
  const key = `warn:${guildId}:${userId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/** Avertissements qui comptent encore : ni annulés, ni trop anciens selon `/autosanction expiry`. */
async function stillCounted(guildId: string, userId: string): Promise<Prisma.SanctionWhereInput> {
  const { config } = await getGuildSettings(guildId);
  const since =
    config.warnExpiryDays > 0 ? new Date(Date.now() - config.warnExpiryDays * DAY_MS) : undefined;
  return {
    guildId,
    userId,
    type: SanctionType.WARN,
    revokedAt: null,
    createdAt: { gte: since },
  };
}

export async function countWarnings(guildId: string, userId: string): Promise<number> {
  return prisma.sanction.count({ where: await stillCounted(guildId, userId) });
}

/**
 * Enregistre un avertissement et renvoie le total de ceux qui comptent encore, celui-ci compris,
 * avec la sanction prévue à ce total exact : un palier ne se déclenche donc qu'une fois.
 */
export async function addWarning(
  warning: Omit<NewSanction, 'type' | 'expiresAt'>,
): Promise<{ total: number; rule: WarnRule | null }> {
  const { guildId, userId } = warning;
  const where = await stillCounted(guildId, userId);
  return prisma.$transaction(async (tx) => {
    await lockWarnings(tx, guildId, userId);
    await tx.sanction.create({ data: { ...warning, type: SanctionType.WARN } });
    const total = await tx.sanction.count({ where });
    const rule = await tx.warnRule.findUnique({
      where: { guildId_warns: { guildId, warns: total } },
    });
    return { total, rule };
  });
}

/** Annule le dernier avertissement encore valable. Il reste dans l'historique, mais ne compte plus. */
export async function revokeLastWarning(
  guildId: string,
  userId: string,
  revokedBy: string,
): Promise<Sanction> {
  return prisma.$transaction(async (tx) => {
    await lockWarnings(tx, guildId, userId);
    const last = await tx.sanction.findFirst({
      where: { guildId, userId, type: SanctionType.WARN, revokedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (!last) {
      throw new UserError(
        "Ce membre n'a aucun avertissement à annuler. Regarde son historique avec `/sanctions`.",
      );
    }
    return tx.sanction.update({
      where: { id: last.id },
      data: { revokedAt: new Date(), revokedBy },
    });
  });
}

export function getWarnRules(guildId: string): Promise<WarnRule[]> {
  return prisma.warnRule.findMany({ where: { guildId }, orderBy: { warns: 'asc' } });
}

/** Crée ou remplace la sanction prévue à ce nombre d'avertissements. */
export async function setWarnRule({ guildId, warns, ...rule }: WarnRule): Promise<void> {
  await prisma.warnRule.upsert({
    where: { guildId_warns: { guildId, warns } },
    create: { guildId, warns, ...rule },
    update: rule,
  });
}

export async function removeWarnRule(guildId: string, warns: number): Promise<void> {
  const { count } = await prisma.warnRule.deleteMany({ where: { guildId, warns } });
  if (count === 0) {
    throw new UserError(
      `Rien n'est prévu à ${warns} avertissements. Regarde les paliers réglés avec \`/autosanction view\`.`,
    );
  }
}
