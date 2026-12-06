import type { PoolClient } from 'pg';
import type { JobWithMetadata, PgBoss } from 'pg-boss' with { 'resolution-mode': 'import' };
import { pool, tx, queueName, queueDb } from '../../../packages/db/src';
import { event } from '../../../packages/application/src/processing';
import { release } from '../../../packages/application/src/core';
import { stages, type Work, type Save } from './stages';

type Job = JobWithMetadata<Work>;
class LostLease extends Error {}
const activeStates = new Set(['running', 'awaiting_upload', 'submitted', 'processing', 'retrying']);
async function eligible(c: PoolClient, p: Work) {
  const s = (
    await c.query('SELECT generation,state FROM practice_sessions WHERE id=$1 FOR UPDATE', [p.sessionId])
  ).rows[0];
  if (!s || s.generation !== p.generation) return false;
  return (
    activeStates.has(s.state) ||
    (p.stage === 'media' &&
      ['cancelled', 'interrupted', 'incomplete', 'receive_failed'].includes(s.state))
  );
}
async function stageFailed(c: PoolClient, p: Work, message: string, terminal: boolean) {
  const valid = await eligible(c, p);
  await c.query('UPDATE processing_runs SET status=$2,error=$3,updated_at=now() WHERE id=$1', [
    p.runId,
    valid ? (terminal ? 'final_failed' : 'retryable_failed') : 'superseded',
    message,
  ]);
  await event(
    c,
    p.sessionId,
    p.generation,
    p.stage,
    valid ? (terminal ? 'final_failed' : 'retryable_failed') : 'superseded',
    p.runId,
    message,
  );
  if (!terminal || !valid) return;
  if (p.stage === 'media') {
    await c.query(
      "UPDATE upload_sessions SET status='invalid',error=$2,device_transcript=NULL,device_asr_until=NULL WHERE id=$1 AND status<>'accepted'",
      [p.scopeId, message],
    );
  } else if (p.stage !== 'summary') {
    await c.query("UPDATE attempts SET status='final_failed' WHERE id=$1 AND status<>'ready'", [
      p.scopeId,
    ]);
  }
  await c.query(
    "UPDATE practice_sessions SET state='final_failed' WHERE id=$1 AND state NOT IN ('interrupted','incomplete','cancelled','receive_failed','input_insufficient','ready')",
    [p.sessionId],
  );
  await release(c, p.sessionId, p.generation, message);
}
export async function completeAtomically(boss: PgBoss, job: Job, save: Save) {
  await tx(async (c) => {
    const p = job.data;
    if (p.stage === 'research') await save(c);
    else if (await eligible(c, p)) {
      const run = (await c.query('SELECT status FROM processing_runs WHERE id=$1 FOR UPDATE', [p.runId]))
        .rows[0];
      if (run && run.status !== 'ready') {
        await save(c);
        await c.query(
          "UPDATE processing_runs SET status='ready',error=NULL,updated_at=now() WHERE id=$1",
          [p.runId],
        );
        await event(c, p.sessionId, p.generation, p.stage, 'ready', p.runId);
      }
    } else {
      await c.query(
        "UPDATE processing_runs SET status='superseded',updated_at=now() WHERE id=$1 AND status<>'ready'",
        [p.runId],
      );
      await event(c, p.sessionId, p.generation, p.stage, 'superseded', p.runId);
    }
    const result = await boss.complete(
      queueName,
      { id: job.id, retryCount: job.retryCount },
      { stage: p.stage },
      { db: queueDb(c) },
    );
    if (result.affected !== 1) throw new LostLease('任务代次已变化');
  });
}
export async function handle(boss: PgBoss, job: Job) {
  const p = job.data;
  try {
    if (p.stage === 'research') {
      const research = require('../../../packages/application/src/research-worker') as {
        prepareResearch: (payload: any) => Promise<Save>;
      };
      const save = await research.prepareResearch(p);
      await completeAtomically(boss, job, save);
      return;
    }
    const active = await tx(async (c) => {
      if (!(await eligible(c, p))) return false;
      const r = await c.query(
        "UPDATE processing_runs SET status='running',updated_at=now() WHERE id=$1 AND status<>'ready'",
        [p.runId],
      );
      if (!r.rowCount) return false;
      if (['asr', 'assessing', 'rewriting', 'validating'].includes(p.stage))
        await c.query("UPDATE attempts SET status=$2 WHERE id=$1 AND status<>'ready'", [
          p.scopeId,
          p.stage === 'asr' ? 'transcribing' : p.stage,
        ]);
      await event(c, p.sessionId, p.generation, p.stage, 'running', p.runId);
      return true;
    });
    if (!active) {
      await completeAtomically(boss, job, async () => {});
      return;
    }
    const prepare = stages[p.stage];
    if (!prepare) throw Error('未知处理阶段');
    // Long external ASR/model/object I/O runs outside the result transaction.
    const save = await prepare(p);
    await completeAtomically(boss, job, save);
  } catch (e) {
    if (e instanceof LostLease) return;
    const message = (e instanceof Error ? e.message : '处理失败').slice(0, 600);
    await tx(async (c) => {
      const terminal = job.retryCount >= job.retryLimit;
      const ack = await boss.fail(
        queueName,
        { id: job.id, retryCount: job.retryCount },
        { stage: p.stage, message },
        { db: queueDb(c) },
      );
      if (ack.affected !== 1) throw new LostLease();
      if (p.stage === 'research')
        await require('../../../packages/application/src/research-worker').failResearch(
          c,
          p,
          message,
          terminal,
        );
      else await stageFailed(c, p, message, terminal);
    }).catch((f) => {
      if (!(f instanceof LostLease)) throw f;
    });
  }
}
// pg-boss can expire its last attempt after the OS kills a Worker. Resolve the
// durable business status even though that particular process never saw an error.
export async function reconcileRuns(boss: PgBoss) {
  const { rows } = await pool.query(
    "SELECT * FROM processing_runs WHERE status IN ('queued','running','retryable_failed') AND updated_at<now()-interval '5 minutes' ORDER BY updated_at LIMIT 50",
  );
  for (const r of rows) {
    const j = await boss.getJobById(queueName, r.job_id);
    if (j?.state !== 'failed' && j?.state !== 'cancelled') continue;
    await tx((c) =>
      stageFailed(
        c,
        {
          sessionId: r.session_id,
          generation: r.generation,
          runId: r.id,
          scopeId: r.scope_id,
          stage: r.stage,
        },
        '任务已耗尽可用的运行代次',
        true,
      ),
    );
  }
}
