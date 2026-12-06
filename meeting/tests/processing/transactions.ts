import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { migrate } from '../../../packages/db/src/migrate';
import { pool, tx, queueDb, startQueue, queueName } from '../../../packages/db/src';
import { accountLogin, rulesId, settle } from '../../../packages/application/src/core';
import { createSession } from '../../../packages/application/src/practice';
import { callModel } from '../../../packages/application/src/model';
import { stages } from '../../../apps/worker/src/stages';
import { completeAtomically, handle } from '../../../apps/worker/src/runner';
import { storage, digest } from '../../../packages/storage/src';
import {
  reconcileUploads,
  authorizeUpload,
  confirmUpload,
} from '../../../packages/application/src/processing';

async function run() {
  if (!/^\/kkl_verify_[0-9a-f]{32}$/.test(new URL(process.env.DATABASE_URL!).pathname))
    throw Error('Requires disposable verification database');
  const checks: string[] = [];
  await migrate();
  const boss = await startQueue();
  try {
    await pool.query("INSERT INTO questions(id) VALUES ('example')");
    await pool.query(
      "WITH v AS (INSERT INTO question_versions(question_id,version,title,body,category,source,rubric,digest) VALUES ('example',0,'测试题','测试题内容','测试','{}','[]','demo') RETURNING id) INSERT INTO question_catalog SELECT 'example',id,'trial' FROM v",
    );
    const { user } = await accountLogin(
      { username: 'synthetic-tx', password: randomUUID(), deviceId: randomUUID(), client: 'mobile' },
      true,
    );
    const s = await createSession(user, {
      mode: 'single',
      thinking: 'concentrated',
      questionIds: ['example'],
      requestId: randomUUID(),
    });
    const q = async (sql: string, params: any[] = []) => (await pool.query(sql, params)).rows[0];
    const count = async (sql: string, params: any[] = []) => Number((await q(sql, params)).n);
    let abandoned: string | null = null;
    await assert.rejects(
      tx(async (c) => {
        await c.query(
          "INSERT INTO practice_events(session_id,kind,detail) VALUES($1,'should_rollback','{}')",
          [s.id],
        );
        abandoned = await boss.send(queueName, { probe: 1 }, { db: queueDb(c) });
        throw Error('deliberate rollback');
      }),
    );
    assert.ok(abandoned);
    assert.equal(await boss.getJobById(queueName, abandoned!), null);
    await assert.rejects(
      tx(async (c) => {
        await c.query(
          "INSERT INTO practice_events(session_id,kind,detail) VALUES($1,'should_rollback','{}')",
          [s.id],
        );
        await boss.send('nonexistent-verification-queue', { probe: 1 }, { db: queueDb(c) });
      }),
    );
    assert.equal(await count("SELECT count(*) n FROM practice_events WHERE kind='should_rollback'"), 0);
    checks.push(
      '业务回滚会撤销已入队任务；队列写入失败会撤销业务写入（同一连接的真实 PostgreSQL 事务）',
    );
    // Simulate object success followed by failed confirmation commit; only the receipt after decode is accepted.
    await pool.query("UPDATE practice_sessions SET state='awaiting_upload' WHERE id=$1", [s.id]);
    const bytes = Buffer.from('private synthetic content');
    const u = await authorizeUpload(user, s.id, {
      requestId: randomUUID(),
      contentType: 'audio/wav',
      sha256: digest(bytes),
      byteLength: bytes.length,
    });
    const upload = await q('select * from upload_sessions where id=$1', [u.id]);
    const st = await storage();
    const ref = await st.put(upload.object_key, bytes, 'audio/wav');
    // Make the test window close after storage acknowledged the exact bytes but before confirmation.
    await pool.query('UPDATE upload_sessions SET expires_at=$2 WHERE id=$1', [
      u.id,
      new Date(Date.parse(ref.createdAt) + 5),
    ]);
    await sleep(10);
    await pool.query(
      "CREATE FUNCTION reject_first_confirm() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'simulated database interruption'; END$$",
    );
    await pool.query(
      'CREATE TRIGGER lose_response BEFORE UPDATE ON upload_sessions FOR EACH ROW EXECUTE FUNCTION reject_first_confirm()',
    );
    await assert.rejects(confirmUpload(user, u.id));
    assert.deepEqual(await st.get(ref), bytes);
    await pool.query('DROP TRIGGER lose_response ON upload_sessions');
    await reconcileUploads();
    assert.equal((await confirmUpload(user, u.id)).status, 'uploaded_unverified');
    assert.equal((await confirmUpload(user, u.id)).receipt, null);
    assert.equal(await count("SELECT count(*) n FROM processing_runs WHERE stage='media'"), 1);
    checks.push(
      '按时上传后关闭受理窗口并注入确认事务故障。后台能按实际到达时间恢复，重复确认仍只有一个待校验任务和零收据',
    );
    await pool.query("UPDATE practice_sessions SET state='submitted' WHERE id=$1", [s.id]);
    const attempt = await q(
      "INSERT INTO attempts(session_id,item_id,account_id,question_id,source,status) VALUES($1,$2,$3,'example','practice','received') RETURNING id",
      [s.id, s.items[0].id, user.id],
    );
    const version = await q(
      "INSERT INTO transcript_versions(attempt_id,source,text,sha256,segments,reliability,engine) VALUES($1,'asr','模拟','test','[]','complete','{}') RETURNING id",
      [attempt.id],
    );
    const run = await q(
      "INSERT INTO processing_runs(session_id,generation,stage,scope_id,status) VALUES($1,1,'validating',$2,'running') RETURNING id",
      [s.id, attempt.id],
    );
    const payload = {
      stage: 'validating',
      sessionId: s.id,
      generation: 1,
      scopeId: attempt.id,
      runId: run.id,
    };
    const jobId = await boss.send(queueName, payload, { priority: 100 });
    const [job] = await boss.fetch<any>(queueName, { includeMetadata: true, batchSize: 1 });
    assert.equal(job.id, jobId);
    const save = async (c: any) => {
      await c.query(
        "INSERT INTO reports(attempt_id,transcript_id,generation,schema_version,body) VALUES($1,$2,1,'coaching.v2','{\"fixture\":true}')",
        [attempt.id, version.id],
      );
      await settle(c, s.id, 1);
      await c.query("UPDATE practice_sessions SET state='ready' WHERE id=$1", [s.id]);
      assert.ok(await boss.send(queueName, { downstream: true }, { db: queueDb(c) }));
    };
    await assert.rejects(completeAtomically(boss, { ...job, retryCount: job.retryCount + 1 }, save));
    assert.equal(await count('SELECT count(*) n FROM reports'), 0);
    assert.equal(await count("SELECT count(*) n FROM credit_ledger WHERE kind='consume'"), 0);
    assert.equal(await count("SELECT count(*) n FROM pgboss.job WHERE data ? 'downstream'"), 0);
    assert.equal(
      (await q('SELECT state FROM credit_reservations WHERE session_id=$1', [s.id])).state,
      'held',
    );
    checks.push(
      '真实 pg-boss 不匹配 retryCount，complete 影响零行；报告、消费、下游入队和预留状态全部回滚',
    );
    await completeAtomically(boss, job, save);
    await assert.rejects(completeAtomically(boss, job, save));
    assert.equal(await count('SELECT count(*) n FROM reports'), 1);
    assert.equal(await count("SELECT count(*) n FROM credit_ledger WHERE kind='consume'"), 1);
    assert.equal(await count("SELECT count(*) n FROM pgboss.job WHERE data ? 'downstream'"), 1);
    checks.push('成功提交后重放同一领取不会重复交付、再次消费或重复创建下游任务');
    const oldId = await boss.send(queueName, payload, { priority: 100 });
    const [old] = await boss.fetch<any>(queueName, { includeMetadata: true, batchSize: 1 });
    assert.equal(old.id, oldId);
    await pool.query("UPDATE practice_sessions SET state='submitted',generation=2 WHERE id=$1", [s.id]);
    let changed = false;
    await completeAtomically(boss, old, async () => {
      changed = true;
    });
    assert.equal(changed, false);
    assert.equal((await boss.getJobById(queueName, old.id))?.state, 'completed');
    checks.push('旧任务晚于业务换代回来，仅确认旧任务，不得覆盖新报告或消费');

    async function fresh() {
      const entry = await createSession(user, {
        mode: 'single',
        thinking: 'concentrated',
        questionIds: ['example'],
        requestId: randomUUID(),
      });
      await pool.query("UPDATE practice_sessions SET state='submitted' WHERE id=$1", [entry.id]);
      const attempt = await q(
        "INSERT INTO attempts(session_id,item_id,account_id,question_id,source,status) VALUES($1,$2,$3,'example','practice','received') RETURNING id",
        [entry.id, entry.items[0].id, user.id],
      );
      const v = await q(
        "INSERT INTO transcript_versions(attempt_id,source,text,sha256,segments,reliability,engine) VALUES($1,'asr','验证原音','demo','[]','complete','{}') RETURNING id",
        [attempt.id],
      );
      return { entry, attempt, version: v };
    }
    const deviceCase = await createSession(user, {
      mode: 'single', thinking: 'concentrated', questionIds: ['example'], requestId: randomUUID(),
    });
    await pool.query("UPDATE practice_sessions SET state='awaiting_upload' WHERE id=$1", [deviceCase.id]);
    const ticket = await authorizeUpload(user, deviceCase.id, {
      requestId: randomUUID(), contentType: 'audio/wav', sha256: digest(bytes),
      byteLength: bytes.length, deviceAsr: true,
    });
    const newUpload = await q('SELECT object_key FROM upload_sessions WHERE id=$1', [ticket.id]);
    await st.put(newUpload.object_key, bytes, 'audio/wav');
    await confirmUpload(user, ticket.id);
    assert.equal(await count("SELECT count(*) n FROM processing_runs WHERE session_id=$1", [deviceCase.id]), 0);
    const payloadFromDevice = {
      durationMs: 2000, items: [{itemId: deviceCase.items[0].id,text: '测试',
        segments: [{text: '测试',startMs: 100,endMs: 1500}]}],
    };
    await confirmUpload(user, ticket.id, {deviceAsrFinished: true, deviceTranscript: payloadFromDevice});
    await confirmUpload(user, ticket.id, {deviceAsrFinished: true, deviceTranscript: payloadFromDevice});
    assert.equal(await count("SELECT count(*) n FROM processing_runs WHERE session_id=$1 AND stage='media'", [deviceCase.id]), 1);
    const savedUpload = await q("SELECT device_transcript,device_asr_until FROM upload_sessions WHERE id=$1", [ticket.id]);
    assert.equal(savedUpload.device_asr_until, null);
    assert.equal(savedUpload.device_transcript.items[0].text, '测试');
    checks.push('本机转写等待期间先固定原音，提交本机文字后原音校验只入队一次');
    await pool.query("UPDATE practice_sessions SET state='interrupted' WHERE id=$1", [deviceCase.id]);
    await pool.query("UPDATE credit_reservations SET state='released' WHERE session_id=$1", [deviceCase.id]);

    // Process death is real. Only this child under the newly created test database is terminated.
    const death = await fresh();
    const dr = await q(
      "INSERT INTO processing_runs(session_id,generation,stage,scope_id,status) VALUES($1,1,'validating',$2,'running') RETURNING id",
      [death.entry.id, death.attempt.id],
    );
    const target = await boss.send(
      queueName,
      {
        stage: 'validating',
        sessionId: death.entry.id,
        generation: 1,
        runId: dr.id,
        scopeId: death.attempt.id,
        transcriptId: death.version.id,
      },
      { priority: 1000, expireInSeconds: 5, retryLimit: 2, retryDelay: 0 },
    );
    assert.ok(target);
    async function killChild(when: 'before' | 'after') {
      const done = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
        (resolve, reject) => {
          const child = spawn(
            process.execPath,
            ['--import', 'tsx', 'meeting/tests/processing/crash-child.ts'],
            { stdio: 'inherit', env: { ...process.env, CRASH_JOB: target!, CRASH_PHASE: when } },
          );
          child.once('error', reject);
          child.once('exit', (code, signal) => resolve({ code, signal }));
        },
      );
      assert.equal(done.signal, 'SIGKILL');
    }
    await killChild('before');
    assert.equal(
      await count('SELECT count(*) n FROM reports WHERE attempt_id=$1', [death.attempt.id]),
      0,
    );
    assert.equal(
      (await q('SELECT state FROM credit_reservations WHERE session_id=$1', [death.entry.id])).state,
      'held',
    );
    await sleep(5600);
    await boss.supervise(queueName);
    assert.equal((await boss.getJobById(queueName, target))?.state, 'retry');
    await killChild('after');
    assert.equal((await boss.getJobById(queueName, target))?.state, 'completed');
    assert.equal(
      await count('SELECT count(*) n FROM reports WHERE attempt_id=$1', [death.attempt.id]),
      1,
    );
    assert.equal(
      await count('SELECT count(*) n FROM credit_ledger WHERE reference=$1 AND amount=-1', [
        death.entry.id,
      ]),
      1,
    );
    checks.push(
      '真实 SIGKILL 于已写入报告及额度、尚未完成事务的子进程，PG 回滚；pg-boss 超时重领。新子进程提交后再次 SIGKILL，报告与消费各一条',
    );
    for (const phase of ['asr', 'assessing', 'rewriting', 'summary']) {
      const broken = await fresh(),
        sid = broken.entry.id;
      const scope = phase === 'summary' ? sid : broken.attempt.id;
      const row = await q(
        "INSERT INTO processing_runs(session_id,generation,stage,scope_id,status) VALUES($1,1,$2,$3,'queued') RETURNING id",
        [sid, phase, scope],
      );
      const fault = await boss.send(
        queueName,
        { stage: phase, sessionId: sid, generation: 1, scopeId: scope, runId: row.id },
        { priority: 900, retryLimit: 0 },
      );
      const [claimed] = await boss.fetch<any>(queueName, { batchSize: 1, includeMetadata: true });
      assert.equal(claimed.id, fault);
      const original = stages[phase];
      // Isolate service unavailability; database, failure arbitration and ledger are real.
      stages[phase] = async () => {
        throw Error('模拟该阶段服务不可用');
      };
      try {
        await handle(boss, claimed);
      } finally {
        stages[phase] = original;
      }
      assert.equal(
        (await q('SELECT state FROM practice_sessions WHERE id=$1', [sid])).state,
        'final_failed',
      );
      assert.equal(
        (await q('SELECT status FROM processing_runs WHERE id=$1', [row.id])).status,
        'final_failed',
      );
      assert.equal(
        (await q('SELECT state FROM credit_reservations WHERE session_id=$1', [sid])).state,
        'released',
      );
      assert.equal(
        await count("SELECT count(*) n FROM credit_ledger WHERE reference=$1 AND kind='consume'", [sid]),
        0,
      );
      assert.deepEqual(await st.get(ref), bytes);
    }
    checks.push(
      '依次在 ASR、点评、复核改写和总结注入故障，实际队列仲裁后按阶段留终态，释放预留且不扣次；原对象仍可校验读取',
    );
    // Exercise the actual finalization stage. The short-answer model verdict here is
    // a declared fixture so that this test never charges a real supplier.
    for (const reliability of ['complete', 'partial']) {
      const short = await fresh(),
        sessionId = short.entry.id,
        attemptId = short.attempt.id,
        tid = short.version.id;
      await pool.query('UPDATE transcript_versions SET reliability=$2 WHERE id=$1', [tid, reliability]);
      const proposal = {
        schemaVersion: 'coaching.v2',
        status: 'input_insufficient',
        reason: '可用原话只有开场',
        nextStep: '再说自己的处理办法',
        provenance: { transcriptVersionId: tid },
      };
      await pool.query(
        "INSERT INTO processing_runs(session_id,generation,stage,scope_id,status,output) VALUES($1,1,'assessing',$2,'ready',$3)",
        [sessionId, attemptId, proposal],
      );
      const row = await q(
        "INSERT INTO processing_runs(session_id,generation,stage,scope_id,status) VALUES($1,1,'validating',$2,'queued') RETURNING id",
        [sessionId, attemptId],
      );
      const target = await boss.send(
        queueName,
        { stage: 'validating', scopeId: attemptId, sessionId, generation: 1, runId: row.id },
        { priority: 900 },
      );
      const [claimed] = await boss.fetch<any>(queueName, {
        batchSize: 1,
        includeMetadata: true,
        minPriority: 900,
      });
      assert.equal(claimed.id, target);
      await handle(boss, claimed);
      const fairlyShort = reliability === 'complete';
      assert.equal(
        (await q('SELECT state FROM practice_sessions WHERE id=$1', [sessionId])).state,
        fairlyShort ? 'input_insufficient' : 'final_failed',
      );
      assert.equal(
        (await q('SELECT state FROM credit_reservations WHERE session_id=$1', [sessionId])).state,
        'released',
      );
      assert.equal(
        await count('SELECT count(*) n FROM reports WHERE attempt_id=$1', [attemptId]),
        fairlyShort ? 1 : 0,
      );
    }
    checks.push(
      '相同的短稿模型夹具经真实定稿任务处理。转写完整但原答太短，保存依据不足说明；转写有未识别片段，留技术失败。两种均释放预留，不收完整服务费用',
    );
    let externalArrived!: () => void, sendResponse!: () => void;
    const waiting = new Promise<void>((done) => {
      externalArrived = done;
    });
    const candidateRequests: any[] = [];
    const server = createServer(async (req, res) => {
      const route = req.url;
      if (route === '/candidate') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        candidateRequests.push(JSON.parse(Buffer.concat(chunks).toString()));
        const report = {
          status: 'ready',
          overall: '有具体做法',
          strengths: [{ id: 's1', title: '给出做法', detail: '明确说了如何核验', why: '步骤可执行', evidence: [{ quote: '验证原音' }] }],
          gaps: [],
          actions: [],
          patches: [],
        };
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ model: 'loopback-fixture', choices: [{ message: { content: JSON.stringify(report) } }] }));
        return;
      }
      if (route === '/hold') {
        sendResponse = () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model: 'loopback-fixture',
              choices: [{ message: { content: '{"ok":true}' } }],
            }),
          );
        };
        externalArrived();
        return;
      }
      if (route === '/offline') {
        req.socket.destroy();
        return;
      }
      const reply =
        route === '/bad'
          ? '{"invalid"'
          : JSON.stringify({
              model: 'loopback-fixture',
              choices: [{ message: { content: '{"ok":true}' } }],
              ...(route === '/with-usage' ? { usage: { prompt_tokens: 11, completion_tokens: 8 } } : {}),
            });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(reply);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    let calls;
    try {
      const unlocked = await fresh(),
        sessionId = unlocked.entry.id;
      const claim = await q(
        "INSERT INTO processing_runs(session_id,generation,stage,scope_id,status) VALUES($1,1,'asr',$2,'queued') RETURNING id",
        [sessionId, unlocked.attempt.id],
      );
      const testClaim = await boss.send(
        queueName,
        { sessionId, stage: 'asr', generation: 1, scopeId: unlocked.attempt.id, runId: claim.id },
        { priority: 900 },
      );
      const [pending] = await boss.fetch<any>(queueName, { batchSize: 1, includeMetadata: true });
      assert.equal(pending.id, testClaim);
      const original = stages.asr;
      process.env.MEETING_MODEL_URL = 'http://127.0.0.1:' + (server.address() as any).port + '/hold';
      stages.asr = async () => {
        await callModel({
          purpose: 'transaction_probe',
          sessionId,
          runId: claim.id,
          instruction: '验证等待',
          input: { simulation: true },
          promptVersion: 'verify.1',
        });
        return async () => {};
      };
      try {
        const working = handle(boss, pending);
        await waiting;
        try {
          await tx(async (c) => {
            await c.query('SELECT id FROM practice_sessions WHERE id=$1 FOR UPDATE NOWAIT', [sessionId]);
            await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE NOWAIT', [user.id]);
            await c.query('SELECT id FROM credit_reservations WHERE session_id=$1 FOR UPDATE NOWAIT', [
              sessionId,
            ]);
            await c.query('SELECT id FROM processing_runs WHERE id=$1 FOR UPDATE NOWAIT', [claim.id]);
          });
        } finally {
          sendResponse();
          await working;
        }
      } finally {
        stages.asr = original;
      }
      checks.push(
        '让外部响应保持等待；另一个连接能立即通过 NOWAIT 锁住场次、账号、预留和处理记录，Worker 等外部模型时不持有这些业务锁',
      );
      for (const path of ['/with-usage', '/no-usage', '/bad', '/offline']) {
        process.env.MEETING_MODEL_URL = 'http://127.0.0.1:' + (server.address() as any).port + path;
        const called = callModel({
          purpose: 'fixture' + path.replace('-', '_'),
          instruction: '只返回 JSON',
          input: { simulation: true },
          promptVersion: 'verify.1',
        });
        if (['/bad', '/offline'].includes(path)) await assert.rejects(called);
        else await called;
      }
      const learner = await fresh();
      const assessRun = await q(
        "INSERT INTO processing_runs(session_id,generation,stage,scope_id,status) VALUES($1,1,'assessing',$2,'running') RETURNING id",
        [learner.entry.id, learner.attempt.id],
      );
      process.env.MEETING_MODEL_URL = 'http://127.0.0.1:' + (server.address() as any).port + '/candidate';
      const work = {
        stage: 'assessing', sessionId: learner.entry.id, generation: 1,
        scopeId: learner.attempt.id, runId: assessRun.id,
      };
      const saveProposal = await stages.assessing(work);
      assert.equal(candidateRequests.length, 1);
      assert.deepEqual(candidateRequests[0].thinking, { type: 'disabled' });
      await tx(async (c) => {
        await saveProposal(c);
        await c.query("UPDATE processing_runs SET status='ready' WHERE id=$1", [assessRun.id]);
      });
      assert.equal(await count("SELECT count(*) n FROM processing_runs WHERE session_id=$1 AND stage='rewriting'", [work.sessionId]), 0);
      const validation = await q("SELECT id FROM processing_runs WHERE session_id=$1 AND stage='validating'", [work.sessionId]);
      const finalize = await stages.validating({ ...work, stage: 'validating', runId: validation.id });
      await tx(finalize);
      assert.equal((await q("SELECT state FROM practice_sessions WHERE id=$1", [work.sessionId])).state, 'ready');
      assert.equal((await q("SELECT body FROM reports WHERE attempt_id=$1", [work.scopeId])).body.strengths[0].evidence[0].quote, '验证原音');
      assert.equal(candidateRequests.length, 1);
      checks.push('考生模型请求关闭推理，一次生成后仍经过定稿校验，保存原话证据');

      calls = (
        await pool.query(
          `SELECT purpose,status,usage,http_status AS "httpStatus",response_object IS NOT NULL AS "hasResponse",request_object IS NOT NULL AS "hasRequest" FROM model_calls WHERE purpose LIKE 'fixture%' ORDER BY started_at`,
        )
      ).rows;
      assert.deepEqual(
        calls.map((c) => c.status),
        ['success', 'success', 'invalid_output', 'outcome_unknown'],
      );
      assert.deepEqual(
        calls.slice(1).map((c) => c.usage),
        [null, null, null],
      );
      assert.equal(calls[3].hasResponse, false);
      assert.ok(calls.every((c) => c.hasRequest));
      checks.push(
        '本机供应商故障夹具覆盖成功/无 usage/无效 JSON/连接中断；未知用量和未知供应商结果分别留存',
      );
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
    await writeFile(
      'meeting/evidence/processing/transaction-checks.json',
      JSON.stringify(
        {
          checkedAt: new Date().toISOString(),
          environment:
            '一次性独立 PostgreSQL 17，pg-boss 12.41.0，本地私有对象；模型协议故障使用 loopback 夹具',
          checks,
          fixtureModelCalls: calls,
        },
        null,
        2,
      ) + '\n',
    );
    console.log('事务、代次、媒体补查、模型调用轨迹通过，检查数', checks.length);
  } finally {
    await boss.stop();
    await pool.end();
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
