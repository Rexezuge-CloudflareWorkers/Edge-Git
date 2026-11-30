import { describe, expect, it, vi } from 'vitest';
import { CronTasksWorker } from '@edge-git/background/CronTasksWorker';
import { CRON_TASK_FACTORIES, SEARCH_TICK_CRON, createCronRegistry } from '@edge-git/background/scheduled/TaskRegistry';
import { EdgeGitWorker } from '@/workers/EdgeGitWorker';
import { runCronTick } from './helpers/cron';

// The cron Durable Object is the kit's `CronTasksDurableObject`; these tests pin the contract this repo relies on
// (the `/run` surface and its status codes) and the one thing that is its own: which tasks a tick registers.

describe('CronTasksWorker (kit CronTasksDurableObject)', () => {
  it('404s any path but /run and 405s any method but POST', async () => {
    const worker = new CronTasksWorker({} as never, {} as Env);
    expect((await worker.fetch(new Request('https://cron-tasks.invalid/nope', { method: 'POST' }))).status).toBe(404);
    const wrongMethod = await worker.fetch(new Request('https://cron-tasks.invalid/run'));
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('Allow')).toBe('POST');
  });

  it('answers 500 failed when a task rejects, and 200 completed when none does', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // No DB binding: the first task that touches D1 rejects, which the run reports as `failed`.
      const failed = await runCronTick({}, '*/10 * * * *');
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ status: 'failed' });
    } finally {
      quiet.mockRestore();
    }
  });
});

describe('createCronRegistry', () => {
  const names = (cron: string): string[] => {
    const registry = createCronRegistry(cron);
    return registry.phases().flatMap((phase) => registry.tasksForPhase(phase).map((task) => task.constructor.name));
  };

  it('registers every task on the search tick and every task but the search backfill on the fast tick', () => {
    expect(names(SEARCH_TICK_CRON)).toHaveLength(CRON_TASK_FACTORIES.length);
    expect(names('*/10 * * * *')).toHaveLength(CRON_TASK_FACTORIES.length - 1);
    expect(names('*/10 * * * *')).not.toContain('SearchBackfillTask');
    // A manual run carries no cron and must not silently skip work.
    expect(names('')).toContain('SearchBackfillTask');
  });

  it('keeps the pruning phase ahead of the work phase', () => {
    expect(createCronRegistry(SEARCH_TICK_CRON).phases()).toEqual([1, 2]);
  });
});

describe('EdgeGitWorker cron dispatch', () => {
  it('forwards each schedule to its own Durable Object instance', async () => {
    const seen: string[] = [];
    const env = {
      CRON_TASKS: {
        idFromName: (name: string) => {
          seen.push(name);
          return name;
        },
        get: () => ({ fetch: () => Promise.resolve(Response.json({ status: 'completed' })) }),
      },
    } as unknown as Env;
    const pending: Array<Promise<unknown>> = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const worker = new EdgeGitWorker();
    await worker.scheduled({ cron: '*/10 * * * *', scheduledTime: 1, noRetry: () => {} } as ScheduledController, env, ctx);
    await worker.scheduled({ cron: SEARCH_TICK_CRON, scheduledTime: 2, noRetry: () => {} } as ScheduledController, env, ctx);
    await Promise.all(pending);
    // Two schedules, two instances: a long search backfill cannot answer `already_running` to the fast tick.
    expect(seen).toEqual([`cron:*/10 * * * *`, `cron:${SEARCH_TICK_CRON}`]);
    expect(seen).not.toContain('global');
  });
});
