import { cancelTask, scheduleTask } from '../../core/scheduler';
import { discordTransaction, prisma } from '../../database/client';
import { SanctionType, type Sanction } from '../../generated/prisma/client';
import { unbanKey, unbanTask } from './unban.task';

export interface NewSanction {
  guildId: string;
  userId: string;
  moderatorId: string;
  type: SanctionType;
  reason: string | null;
  expiresAt?: Date;
}

/**
 * Enregistre une sanction, programme ou annule le débannissement, puis appelle Discord.
 * `apply` est lancé en dernier dans la transaction : si Discord refuse, rien n'est enregistré.
 */
export async function applySanction(
  sanction: NewSanction,
  apply?: () => Promise<unknown>,
): Promise<void> {
  const { guildId, userId, type, expiresAt } = sanction;
  await discordTransaction(
    async (tx) => {
      await tx.sanction.create({ data: sanction });
      if (type === SanctionType.BAN && expiresAt) {
        await scheduleTask(
          unbanTask,
          { key: unbanKey(guildId, userId), runAt: expiresAt, payload: { userId }, guildId },
          tx,
        );
      } else if (type === SanctionType.BAN || type === SanctionType.UNBAN) {
        // Un ancien bannissement temporaire ne doit pas lever un bannissement définitif.
        await cancelTask(unbanTask, unbanKey(guildId, userId), tx);
      }
      await apply?.();
    },
    { moderation: true },
  );
}

export async function getSanctions(
  guildId: string,
  userId: string,
  limit = 10,
  skip = 0,
): Promise<{ total: number; sanctions: Sanction[] }> {
  const where = { guildId, userId };
  const [total, sanctions] = await Promise.all([
    prisma.sanction.count({ where }),
    prisma.sanction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
  ]);
  return { total, sanctions };
}
