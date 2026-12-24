import type { Client } from 'discord.js';

import { prisma } from '../database/client';
import type { Prisma } from '../generated/prisma/client';
import { logger } from './logger';
import type { RecurringJob, TaskDefinition } from './module';

const POLL_INTERVAL_MS = 5_000;
const BATCH_SIZE = 20;
/** Au-delà, une tâche interrompue (crash) est reprise. Une tâche doit durer moins longtemps. */
const LEASE_MS = 5 * 60_000;
/** Le délai double à chaque essai : environ 4 h en tout, pour survivre à une longue panne. */
const MAX_ATTEMPTS = 10;

type Db = Prisma.TransactionClient;

/**
 * Programme une tâche, ou la déplace si `key` existe déjà pour ce type.
 * Passer `db` pour l'enregistrer dans la même transaction que les données liées.
 */
export async function scheduleTask<T extends Prisma.InputJsonValue>(
  task: TaskDefinition<T>,
  options: { key: string; runAt: Date; payload: T; guildId?: string },
  db: Db = prisma,
): Promise<void> {
  const { key, runAt, payload, guildId = null } = options;
  const data = { runAt, payload, guildId };
  await db.scheduledTask.upsert({
    where: { type_key: { type: task.type, key } },
    create: { type: task.type, key, ...data },
    update: { ...data, attempts: 0, lockedUntil: null, failedAt: null, lastError: null },
  });
}

export async function cancelTask(
  task: Pick<TaskDefinition, 'type'>,
  key: string,
  db: Db = prisma,
): Promise<boolean> {
  const { count } = await db.scheduledTask.deleteMany({ where: { type: task.type, key } });
  return count > 0;
}

/** Exécute les tâches programmées arrivées à échéance et les travaux répétés. */
export class Scheduler {
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly running = new Set<Promise<void>>();
  private readonly busy = new Set<string>();
  /** Tâches en cours ici : ne pas les reprendre, même si leur réservation est dépassée. */
  private readonly active = new Set<string>();

  constructor(
    private readonly client: Client<true>,
    private readonly tasks: ReadonlyMap<string, TaskDefinition>,
    private readonly jobs: RecurringJob[],
  ) {}

  start(): void {
    this.every(POLL_INTERVAL_MS, 'tâches programmées', async () => {
      void (await this.startDueTasks(new Date()));
    });
    for (const job of this.jobs) {
      this.every(job.everyMs, job.name, () => job.run(this.client));
    }
  }

  /** Arrête les minuteurs et attend la fin de ce qui est en cours. */
  async stop(): Promise<void> {
    for (const timer of this.timers) clearInterval(timer);
    this.timers.length = 0;
    // Un passage en cours peut encore ajouter des tâches.
    while (this.running.size > 0) await Promise.all(this.running);
  }

  /** Lance les tâches échues et attend leur fin. */
  async runDueTasks(now = new Date()): Promise<void> {
    await Promise.all(await this.startDueTasks(now));
  }

  /**
   * Lance les tâches échues sans attendre leur fin : une tâche lente (limite de débit, grand
   * giveaway) ne doit pas retarder les rappels et les débannissements suivants.
   */
  private async startDueTasks(now: Date): Promise<Promise<void>[]> {
    const free = BATCH_SIZE - this.active.size;
    if (free <= 0) return [];
    const due = await prisma.scheduledTask.findMany({
      where: {
        type: { in: [...this.tasks.keys()] },
        id: { notIn: [...this.active] },
        failedAt: null,
        runAt: { lte: now },
        OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
      },
      orderBy: { runAt: 'asc' },
      take: free,
    });
    return due.map((row) => {
      this.active.add(row.id);
      return this.track(
        this.runTask(row, now)
          .catch((error: unknown) => {
            logger.error({ err: error, type: row.type, key: row.key }, 'Tâche non enregistrée');
          })
          .finally(() => this.active.delete(row.id)),
      );
    });
  }

  private async runTask(row: Prisma.ScheduledTaskGetPayload<object>, now: Date): Promise<void> {
    const task = this.tasks.get(row.type);
    if (!task) return;

    // Réservation : échoue si la tâche a été prise, déplacée ou annulée entre-temps.
    const lockedUntil = new Date(now.getTime() + LEASE_MS);
    const claimed = await prisma.scheduledTask.updateMany({
      where: { id: row.id, runAt: row.runAt, lockedUntil: row.lockedUntil, failedAt: null },
      data: { lockedUntil, attempts: { increment: 1 } },
    });
    if (claimed.count === 0) return;

    const attempt = row.attempts + 1;
    // `run` a pu reprogrammer la même clé : ne toucher à la ligne que si elle est encore à nous.
    const ours = { id: row.id, lockedUntil };

    try {
      const payload = task.schema.parse(row.payload);
      await task.run(payload, { client: this.client, guildId: row.guildId, attempt });
    } catch (error) {
      const abandoned = attempt >= MAX_ATTEMPTS;
      logger.error(
        { err: error, type: row.type, key: row.key, attempt, abandoned },
        abandoned ? 'Tâche programmée abandonnée' : 'Échec de la tâche programmée, nouvel essai',
      );
      await prisma.scheduledTask.updateMany({
        where: ours,
        data: {
          lockedUntil: null,
          lastError: String(error).slice(0, 1000),
          ...(abandoned
            ? { failedAt: now }
            : { runAt: new Date(now.getTime() + 30_000 * 2 ** (attempt - 1)) }),
        },
      });
      return;
    }
    await prisma.scheduledTask.deleteMany({ where: ours });
  }

  /** Retient ce qui est en cours, pour que `stop` l'attende. */
  private track(work: Promise<unknown>): Promise<void> {
    const execution: Promise<void> = work.then(() => {
      this.running.delete(execution);
    });
    this.running.add(execution);
    return execution;
  }

  /** Répète `run` sans jamais lancer deux exécutions du même travail à la fois. */
  private every(ms: number, name: string, run: () => Promise<void>): void {
    const tick = () => {
      if (this.busy.has(name)) return;
      this.busy.add(name);
      void this.track(
        run()
          .catch((error: unknown) => {
            logger.error({ err: error, job: name }, 'Échec du travail répété');
          })
          .finally(() => this.busy.delete(name)),
      );
    };
    this.timers.push(setInterval(tick, ms));
    tick();
  }
}
