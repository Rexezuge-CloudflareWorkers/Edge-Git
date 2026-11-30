import { CronTasksWorker } from '@edge-git/background/CronTasksWorker';

/**
 * One cron tick through the Durable Object, the way the entry worker's dispatcher drives it: `POST /run` with the
 * schedule that fired. Answers the DO's response (`200` completed, `202` already running, `500` a task failed).
 */
function runCronTick(env: unknown, cron = '', scheduledTime = Date.now()): Promise<Response> {
  const worker = new CronTasksWorker({} as never, env as Env);
  return worker.fetch(new Request('https://cron-tasks.invalid/run', { method: 'POST', body: JSON.stringify({ cron, scheduledTime }) }));
}

export { runCronTick };
