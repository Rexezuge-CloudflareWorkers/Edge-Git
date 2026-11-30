import { CronTasksDurableObject } from '@edge-git/backend-runtime/base';
import type { CronRunContext } from '@edge-git/backend-runtime/base';
import type { TaskRegistry } from '@edge-git/backend-runtime/scheduled';
import { createCronRegistry } from './scheduled/TaskRegistry';

/**
 * The cron Durable Object: the kit's `CronTasksDurableObject` (the `POST /run` contract, the expiring in-flight
 * guard, phase order under `allSettled`) with this repo's task table. Only `createRegistry` is ours.
 */
class CronTasksWorker extends CronTasksDurableObject<Env> {
  protected createRegistry(_env: Env, run: CronRunContext): TaskRegistry {
    return createCronRegistry(run.cron);
  }
}

export { CronTasksWorker };
export type { Env };
