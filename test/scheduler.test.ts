import type { Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { defineTask, type TaskDefinition } from '../src/core/module';
import { Scheduler, cancelTask, scheduleTask } from '../src/core/scheduler';
import { prisma } from '../src/database/client';
import { snowflake } from './helpers';

const PAST = new Date(Date.now() - 1000);
const client = {} as Client<true>;
const later = (ms: number) => new Date(Date.now() + ms);

function setup(run: TaskDefinition<{ value: number }>['run']) {
  const task = defineTask({
    type: `test-${snowflake()}`,
    schema: z.object({ value: z.number() }),
    run,
  });
  const tasks = new Map<string, TaskDefinition>([[task.type, task]]);
  const create = () => new Scheduler(client, tasks, []);
  const find = () => prisma.scheduledTask.findFirst({ where: { type: task.type } });
  return { task, create, find };
}

describe('Scheduler', () => {
  it('exécute une tâche échue une seule fois, même avec deux instances', async () => {
    const run = vi.fn(() => Promise.resolve());
    const { task, create, find } = setup(run);
    await scheduleTask(task, { key: 'a', runAt: PAST, payload: { value: 1 }, guildId: 'g' });

    await Promise.all([create().runDueTasks(), create().runDueTasks()]);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ value: 1 }, { client, guildId: 'g', attempt: 1 });
    expect(await find()).toBeNull();
  });

  it('attend la date, déplace la tâche existante et sait annuler', async () => {
    const run = vi.fn(() => Promise.resolve());
    const { task, create } = setup(run);
    await scheduleTask(task, { key: 'a', runAt: PAST, payload: { value: 1 } });
    await scheduleTask(task, { key: 'a', runAt: later(60_000), payload: { value: 2 } });
    await create().runDueTasks();
    expect(run).not.toHaveBeenCalled();

    expect(await cancelTask(task, 'a')).toBe(true);
    await create().runDueTasks(later(120_000));
    expect(run).not.toHaveBeenCalled();
  });

  it("réessaie après un échec, puis abandonne en gardant l'erreur", async () => {
    const run = vi.fn(() => Promise.reject(new Error('Discord en panne')));
    const { task, create, find } = setup(run);
    await scheduleTask(task, { key: 'a', runAt: PAST, payload: { value: 1 } });

    const scheduler = create();
    await scheduler.runDueTasks();
    await scheduler.runDueTasks();
    expect(run).toHaveBeenCalledTimes(1);

    for (let hour = 1; hour <= 11; hour++) await scheduler.runDueTasks(later(hour * 5 * 3_600_000));
    expect(run).toHaveBeenCalledTimes(10);
    expect(await find()).toMatchObject({ attempts: 10, lastError: 'Error: Discord en panne' });
    expect((await find())?.failedAt).not.toBeNull();
  });

  it('reprend une tâche interrompue par un crash', async () => {
    const run = vi.fn(() => Promise.resolve());
    const { task, create } = setup(run);
    await scheduleTask(task, { key: 'a', runAt: PAST, payload: { value: 1 } });
    await prisma.scheduledTask.updateMany({
      where: { type: task.type },
      data: { lockedUntil: later(60_000), attempts: 1 },
    });

    await create().runDueTasks();
    expect(run).not.toHaveBeenCalled();
    await create().runDueTasks(later(61_000));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('conserve une tâche qui se reprogramme elle-même', async () => {
    const nextRun = later(3_600_000);
    const { task, create, find } = setup(async () => {
      await scheduleTask(task, { key: 'a', runAt: nextRun, payload: { value: 2 } });
    });
    await scheduleTask(task, { key: 'a', runAt: PAST, payload: { value: 1 } });

    await create().runDueTasks();
    expect(await find()).toMatchObject({ runAt: nextRun, payload: { value: 2 }, attempts: 0 });
  });

  it("attend la fin des travaux en cours à l'arrêt", async () => {
    let finished = false;
    const job = {
      name: 'lent',
      everyMs: 60_000,
      run: async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        finished = true;
      },
    };
    const scheduler = new Scheduler(client, new Map(), [job]);
    scheduler.start();
    await scheduler.stop();
    expect(finished).toBe(true);
  });

  it('ne retient pas les autres tâches derrière une tâche lente', async () => {
    let release = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    const run = vi.fn(({ value }: { value: number }) => (value === 1 ? slow : Promise.resolve()));
    const { task, create, find } = setup(run);
    await scheduleTask(task, { key: 'lente', runAt: PAST, payload: { value: 1 } });
    // Seul l'intervalle est simulé : la base garde ses vrais délais.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const scheduler = create();
    scheduler.start();
    const tick = async () => {
      vi.advanceTimersByTime(5_000);
      await new Promise((resolve) => setTimeout(resolve, 200));
    };
    try {
      await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
      await scheduleTask(task, { key: 'suivante', runAt: PAST, payload: { value: 2 } });
      // Deux passages, pour vérifier aussi que la tâche lente n'est pas relancée, même
      // si sa réservation est dépassée.
      await prisma.scheduledTask.updateMany({
        where: { type: task.type, key: 'lente' },
        data: { lockedUntil: PAST },
      });
      await tick();
      await tick();
      expect(run.mock.calls.map(([{ value }]) => value)).toEqual([1, 2]);
    } finally {
      release();
      await scheduler.stop();
      vi.useRealTimers();
    }
    expect(await find()).toMatchObject({ key: 'lente' });
  });

  it('résiste à une panne de deux heures', async () => {
    const outageEnd = later(2 * 3_600_000);
    let now = new Date();
    const { task, create, find } = setup(() =>
      now < outageEnd ? Promise.reject(new Error('Discord en panne')) : Promise.resolve(),
    );
    await scheduleTask(task, { key: 'a', runAt: PAST, payload: { value: 1 } });
    const scheduler = create();
    for (let minute = 0; minute <= 300; minute++) {
      now = later(minute * 60_000);
      await scheduler.runDueTasks(now);
    }
    expect(await find()).toBeNull();
  });
});
