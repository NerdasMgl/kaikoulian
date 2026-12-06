import { setTimeout as wait } from 'node:timers/promises';
import { startQueue, queueName } from '../../../packages/db/src';
import { settle } from '../../../packages/application/src/core';
import { completeAtomically } from '../../../apps/worker/src/runner';

async function run() {
  const target = process.env.CRASH_JOB!,
    when = process.env.CRASH_PHASE;
  if (
    !/^\/kkl_verify_[a-f0-9]{32}$/.test(new URL(process.env.DATABASE_URL!).pathname) ||
    !['before', 'after'].includes(when || '')
  )
    throw Error('Expected an isolated process-death test');
  const boss = await startQueue();
  let job;
  for (let poll = 0; poll < 100 && !job; poll++) {
    [job] = await boss.fetch<any>(queueName, { batchSize: 1, includeMetadata: true, minPriority: 1000 });
    if (!job) await wait(100);
  }
  if (job?.id !== target) throw Error('Synthetic process did not claim its registered crash-test job');
  await completeAtomically(boss, job, async (c) => {
    const d = job.data;
    await c.query(
      "INSERT INTO reports(attempt_id,transcript_id,generation,schema_version,body) VALUES($1,$2,1,'coaching.v2','{\"processDeathFixture\":true}')",
      [d.scopeId, d.transcriptId],
    );
    await settle(c, d.sessionId, 1);
    await c.query("UPDATE practice_sessions SET state='ready' WHERE id=$1", [d.sessionId]);
    if (when === 'before') process.kill(process.pid, 'SIGKILL');
  });
  if (when === 'after') process.kill(process.pid, 'SIGKILL');
}
run().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
