import { setTimeout as delay } from 'node:timers/promises';
import { pool, startQueue, queueName } from '../../../packages/db/src';
import { reconcileUploads } from '../../../packages/application/src/processing';
import { recoverInterruptedCalls } from '../../../packages/application/src/model';
import { handle, reconcileRuns } from './runner';
import type { Work } from './stages';

async function main() {
  const boss = await startQueue();
  let running = true;
  process.once('SIGTERM', () => {
    running = false;
  });
  process.once('SIGINT', () => {
    running = false;
  });
  async function tasks() {
    while (running) {
      try {
        const jobs = await boss.fetch<Work>(queueName, { batchSize: 1, includeMetadata: true });
        if (jobs.length) await handle(boss, jobs[0]);
        else await delay(450);
      } catch (e) {
        console.error('worker', e instanceof Error ? e.name : 'error');
        await delay(1500);
      }
    }
  }
  async function repair() {
    while (running) {
      try {
        await reconcileUploads();
        await reconcileRuns(boss);
        await recoverInterruptedCalls();
      } catch (e) {
        console.error('recovery', e instanceof Error ? e.name : 'error');
      }
      for (let i = 0; i < 10 && running; i++) await delay(500);
    }
  }
  const concurrency = Math.min(6, Math.max(1, Number(process.env.MEETING_WORKERS || 2)));
  await Promise.all([repair(), ...Array.from({ length: concurrency }, tasks)]);
  await boss.stop();
  await pool.end();
}
main().catch((e) => {
  console.error('worker-start', e.name);
  process.exitCode = 1;
});
