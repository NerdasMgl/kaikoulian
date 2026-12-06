// Isolated simultaneous submissions through the real HTTP, storage, queue, decoder and ASR.
const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const { createServer } = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: sleep } = require('node:timers/promises');
const { Pool } = require('pg');
const exec = promisify(execFile);
const ROOT = path.resolve(__dirname, '../../..');
const count = 10,
  concurrency = 2,
  sampleEveryMs = 200;
const round = (n) => Math.round(n * 100) / 100;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const clock = () => performance.now();
const fixtureName = 'fixed-local-load-fixture';
function range(values) {
  const a = [...values].sort((x, y) => x - y);
  return {
    min: round(a[0]),
    median: round((a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2),
    p95NearestRank: round(a[Math.ceil(a.length * 0.95) - 1]),
    max: round(a.at(-1)),
  };
}
async function freePort() {
  const s = createServer();
  await new Promise((resolve, reject) => s.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = s.address();
  await new Promise((resolve) => s.close(resolve));
  return port;
}
async function waitFor(ready, timeout = 30000) {
  const end = clock() + timeout;
  while (clock() < end) {
    if (await ready()) return;
    await sleep(100);
  }
  throw Error('Timed out waiting for isolated process');
}
function isolatedChild(bin, args, env) {
  const child = spawn(bin, args, { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (buf) => {
    stderr = (stderr + buf.toString()).slice(-1800);
  });
  child.on('error', (e) => {
    stderr = e.message;
  });
  return {
    child,
    check() {
      if (child.exitCode !== null || child.signalCode || !child.pid)
        throw Error(bin + ' stopped: ' + stderr);
    },
  };
}
async function stop(proc) {
  if (!proc?.child.pid || proc.child.exitCode !== null || proc.child.signalCode) return;
  proc.child.kill('SIGTERM');
  try {
    await waitFor(() => proc.child.exitCode !== null || !!proc.child.signalCode, 8000);
  } catch {
    proc.child.kill('SIGKILL');
    await waitFor(() => proc.child.exitCode !== null || !!proc.child.signalCode, 4000);
  }
}
async function modelFixture() {
  let requests = 0;
  const host = createServer(async (req, res) => {
    try {
      assert.equal(req.url, '/fixture');
      assert.equal(req.method, 'POST');
      assert.equal(req.headers.authorization, undefined);
      const chunks = [];
      for await (const part of req) chunks.push(part);
      const message = JSON.parse(Buffer.concat(chunks));
      assert.equal(message.model, fixtureName);
      const q = JSON.parse(message.messages[1].content);
      const quote = Array.from(q.answer).slice(0, 6).join('');
      assert.ok(quote);
      const fixed = {
        status: 'ready',
        overall: '本机固定负载夹具。',
        strengths: [
          {
            id: 'f1',
            title: '负载夹具',
            detail: '此为固定回复。',
            why: '仅核对本地队列。',
            evidence: [{ quote, occurrence: 1 }],
          },
        ],
        gaps: [],
        actions: [],
        patches: [],
      };
      requests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: fixtureName,
          choices: [{ message: { content: JSON.stringify(fixed) } }],
        }),
      );
    } catch (e) {
      res.writeHead(500);
      res.end('Local fixture received invalid input');
    }
  });
  await new Promise((resolve, reject) => host.once('error', reject).listen(0, '127.0.0.1', resolve));
  return {
    url: 'http://127.0.0.1:' + host.address().port + '/fixture',
    count: () => requests,
    close: () => {
      host.closeAllConnections();
      return new Promise((resolve) => host.close(resolve));
    },
  };
}
async function fingerprint() {
  const files = [
    'dist/apps/api/src/main.js',
    'dist/apps/api/src/core.controller.js',
    'dist/apps/api/src/media.controller.js',
    'dist/apps/worker/src/main.js',
    'dist/apps/worker/src/stages.js',
    'dist/apps/worker/src/runner.js',
    'dist/packages/application/src/practice.js',
    'dist/packages/application/src/processing.js',
    'dist/packages/application/src/media-tools.js',
    'dist/packages/application/src/model.js',
    'dist/packages/db/src/index.js',
    'dist/packages/storage/src/index.js',
    'services/processing-python/consume.py',
  ];
  const h = createHash('sha256');
  for (const f of files) {
    h.update(f);
    h.update(await fs.readFile(path.join(ROOT, f)));
  }
  return {
    sourceCommit: (await exec('git', ['rev-parse', 'HEAD'], { cwd: ROOT })).stdout.trim(),
    executedFileSetSha256: h.digest('hex'),
    files,
  };
}
async function rss(roots) {
  const { stdout } = await exec('ps', ['-axo', 'pid=,ppid=,rss='], { maxBuffer: 8 * 1024 * 1024 });
  const tree = new Map(),
    sizes = new Map();
  for (const line of stdout.trim().split('\n')) {
    const [pid, parent, kib] = line.trim().split(/\s+/).map(Number);
    sizes.set(pid, kib);
    if (!tree.has(parent)) tree.set(parent, []);
    tree.get(parent).push(pid);
  }
  const measured = {};
  for (const [group, pid] of Object.entries(roots)) {
    const descendants = [pid];
    for (let i = 0; i < descendants.length; i++) descendants.push(...(tree.get(descendants[i]) || []));
    measured[group + 'MiB'] = round(descendants.reduce((n, p) => n + (sizes.get(p) || 0), 0) / 1024);
    measured[group + 'Processes'] = descendants.length;
    if (group === 'worker') measured.workerNodeMiB = round((sizes.get(pid) || 0) / 1024);
  }
  measured.combinedMiB = round(measured.apiMiB + measured.workerMiB + measured.postgresMiB);
  return measured;
}
async function observe(pool, roots, t0) {
  const [resources, q] = await Promise.all([
    rss(roots),
    pool.query(
      "select data->>'stage' stage,state,count(*)::int n from pgboss.job where name='meeting-process' group by 1,2",
    ),
  ]);
  const queue = { waiting: 0, active: 0, mediaWaiting: 0, asrWaiting: 0 };
  for (const s of q.rows) {
    if (s.state === 'created' || s.state === 'retry') {
      queue.waiting += s.n;
      if (s.stage === 'media') queue.mediaWaiting += s.n;
      if (s.stage === 'asr') queue.asrWaiting += s.n;
    } else if (s.state === 'active') queue.active += s.n;
  }
  return { offsetMs: round(clock() - t0), rss: resources, queue };
}
function maxKeys(rows) {
  return Object.fromEntries(Object.keys(rows[0]).map((k) => [k, Math.max(...rows.map((x) => x[k]))]));
}
async function study(temp) {
  const binary = process.env.MEETING_PG_BIN || path.join(ROOT, '.meeting/pg-tools/package/native/bin');
  const python = process.env.MEETING_PYTHON;
  if (!python) throw Error('Set MEETING_PYTHON to the verified sherpa-onnx environment');
  const data = path.join(temp, 'db'),
    obj = path.join(temp, 'objects');
  await fs.mkdir(obj, { mode: 0o700 });
  const dbPass = randomBytes(24).toString('hex'),
    pwFile = path.join(temp, 'pg-password');
  await fs.writeFile(pwFile, dbPass, { mode: 0o600 });
  const safeEnv = Object.fromEntries(
    ['HOME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'SLIPCASE_ASR_MODELS']
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  );
  await exec(
    path.join(binary, 'initdb'),
    [
      '-D',
      data,
      '-U',
      'kkl_burst',
      '--pwfile',
      pwFile,
      '-A',
      'scram-sha-256',
      '--no-locale',
      '--encoding=UTF8',
    ],
    { env: safeEnv },
  );
  const pgPort = await freePort(),
    conn = 'postgres://kkl_burst:' + dbPass + '@127.0.0.1:' + pgPort + '/postgres';
  let postgres,
    api,
    worker,
    pool,
    fixture,
    monitor,
    measuring = false;
  try {
    postgres = isolatedChild(
      path.join(binary, 'postgres'),
      ['-D', data, '-h', '127.0.0.1', '-p', String(pgPort), '-c', 'unix_socket_directories='],
      safeEnv,
    );
    pool = new Pool({ connectionString: conn, connectionTimeoutMillis: 1000, max: 3 });
    await waitFor(async () => {
      postgres.check();
      return pool.query('select 1').then(
        () => true,
        () => false,
      );
    });
    const pgConfig = (
      await pool.query(
        "select current_setting('data_directory') d,current_setting('server_version') version,current_setting('shared_buffers') buffers,current_setting('fsync') fsync",
      )
    ).rows[0];
    assert.equal(await fs.realpath(pgConfig.d), await fs.realpath(data));
    fixture = await modelFixture();
    const apiPort = await freePort(),
      base = 'http://127.0.0.1:' + apiPort;
    const env = {
      ...safeEnv,
      API_LISTEN: '127.0.0.1',
      PORT: String(apiPort),
      MEETING_ENV: 'meeting',
      DATABASE_URL: conn,
      MEETING_PRIVATE_DIR: temp,
      MEETING_OBJECT_DIR: obj,
      MEETING_STORAGE: 'local',
      MEETING_WORKERS: String(concurrency),
      MEETING_PYTHON: python,
      MEETING_ASR_THREADS: '2',
      MEETING_MODEL: fixtureName,
      MEETING_MODEL_URL: fixture.url,
      MEETING_ALLOW_TEST_MODEL: '1',
      DEEPSEEK_API_KEY_FILE: '/dev/null',
    };
    await exec(process.execPath, ['dist/infra/seed.js'], { cwd: ROOT, env });
    api = isolatedChild(process.execPath, ['dist/apps/api/src/main.js'], env);
    await waitFor(async () => {
      api.check();
      return fetch(base + '/api/health', { signal: AbortSignal.timeout(1500) }).then(
        (r) => r.ok,
        () => false,
      );
    });
    worker = isolatedChild(process.execPath, ['dist/apps/worker/src/main.js'], env);
    const audit = await fingerprint();
    const files = [];
    for (const name of ['phone-a', 'phone-b']) {
      const f = path.join(ROOT, 'work/review-notebook/samples', name + '.m4a'),
        bytes = await fs.readFile(f);
      const { stdout } = await exec(python, ['services/processing-python/consume.py', 'media', f], {
        cwd: ROOT,
        env,
      });
      files.push({ name, bytes, durationMs: JSON.parse(stdout).durationMs, sha256: sha(bytes) });
    }
    async function http(route, body, token) {
      const opts = {
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        signal: AbortSignal.timeout(30000),
      };
      if (body !== undefined) {
        opts.method = 'POST';
        opts.body = JSON.stringify(body);
      }
      const r = await fetch(base + '/api/' + route, opts);
      if (!r.ok)
        throw Error(
          'Isolated ' +
            route.split('?')[0] +
            ' returned ' +
            r.status +
            ' ' +
            (await r.text()).slice(0, 200),
        );
      return r.json();
    }
    const candidates = await Promise.all(
      Array.from({ length: count }, async (_, i) => {
        const login = await http('auth/register', {
          client: 'mobile',
          username: 'load-' + i,
          password: randomUUID(),
          deviceId: randomUUID(),
        });
        const session = await http(
          'sessions',
          { mode: 'single', thinking: 'concentrated', questionIds: ['xj0489'], requestId: randomUUID() },
          login.token,
        );
        return {
          index: i + 1,
          session,
          token: login.token,
          accountId: login.user.id,
          file: files[i % files.length],
        };
      }),
    );
    await pool.query('update users set simulated=true where id=any($1::uuid[])', [
      candidates.map((c) => c.accountId),
    ]);
    // Exercise wall-clock recording boundaries and heartbeats before releasing the common upload gate.
    await Promise.all(
      candidates.map(async (c) => {
        const url = 'sessions/' + c.session.id + '/';
        const event = (type, positionMs, extra = {}) =>
          http(url + 'events', { type, positionMs, requestId: randomUUID(), ...extra }, c.token);
        await event('recording_ready', 0);
        await event('answer_start', 0, { itemId: c.session.items[0].id });
        const began = clock(),
          duration = c.file.durationMs;
        while (true) {
          const left = duration - (clock() - began);
          if (left <= 0) break;
          await sleep(Math.min(left, 4500));
          if (clock() - began < duration - 100) await event('heartbeat', Math.round(clock() - began));
        }
        await http(
          url + 'finish',
          { reason: 'submit', positionMs: duration, requestId: randomUUID() },
          c.token,
        );
      }),
    );
    const roots = { api: api.child.pid, worker: worker.child.pid, postgres: postgres.child.pid };
    const baseline = await rss(roots),
      samples = [],
      startedAt = new Date().toISOString(),
      start = clock();
    measuring = true;
    monitor = (async () => {
      while (measuring) {
        samples.push(await observe(pool, roots, start));
        await sleep(sampleEveryMs);
      }
    })();
    // Record failures through the promise unless polling already returned, with no unhandled rejection.
    monitor.catch(() => {});
    await Promise.all(
      candidates.map(async (c) => {
        const t = clock(),
          u = await http(
            'sessions/' + c.session.id + '/uploads',
            {
              requestId: randomUUID(),
              contentType: 'audio/mp4',
              byteLength: c.file.bytes.length,
              sha256: c.file.sha256,
            },
            c.token,
          ),
          a = clock();
        assert.ok(u.putUrl.startsWith('/api/media-put/'));
        const p = await fetch(new URL(u.putUrl, base), {
          method: 'PUT',
          headers: u.headers,
          body: c.file.bytes,
          redirect: 'error',
          signal: AbortSignal.timeout(30000),
        });
        assert.ok(p.ok);
        await p.arrayBuffer();
        const b = clock();
        const confirmation = await http('uploads/' + u.id + '/confirm', {}, c.token),
          d = clock();
        assert.ok(['uploaded_unverified', 'accepted'].includes(confirmation.status));
        c.httpMs = {
          startOffset: round(t - start),
          authorize: round(a - t),
          put: round(b - a),
          confirm: round(d - b),
          registerThroughConfirm: round(d - t),
        };
        await waitFor(async () => {
          const row = await http('uploads/' + u.id, undefined, c.token);
          if (row.status === 'invalid') throw Error('Fixture audio rejected');
          if (row.status !== 'accepted') return false;
          assert.ok(row.receipt);
          c.receipt = row.receipt;
          return true;
        }, 180000);
        c.httpMs.registerThroughObservedReceipt = round(clock() - t);
      }),
    );
    await waitFor(async () => {
      api.check();
      worker.check();
      postgres.check();
      const r = await pool.query(
        "select count(*) filter(where state='ready')::int ready,count(*) filter(where state in ('final_failed','receive_failed','input_insufficient','interrupted','incomplete'))::int failed from practice_sessions",
      );
      if (r.rows[0].failed) throw Error('A submission failed');
      return r.rows[0].ready === count;
    }, 240000);
    const totalObservedMs = round(clock() - start);
    measuring = false;
    await monitor;
    monitor = null;
    const { rows: jobs } =
      await pool.query(`select r.session_id, r.stage, r.status, j.state, j.retry_count,
      (extract(epoch from j.created_on)*1000)::float8 enqueued,
      (extract(epoch from j.started_on)*1000)::float8 started,
      (extract(epoch from j.completed_on)*1000)::float8 finished
      from processing_runs r join pgboss.job j on j.id=r.job_id and j.name='meeting-process' order by j.created_on,r.stage`);
    const { rows: observed } =
      await pool.query(`select s.id session,m.duration_ms,m.sha256,length(t.text) as chars,u.receipt,
      (select count(*) from reports where attempt_id=a.id)::int reports
      from practice_sessions s join media_assets m on m.session_id=s.id join upload_sessions u on u.id=m.upload_id
      join attempts a on a.session_id=s.id join transcript_versions t on t.attempt_id=a.id and t.source='asr'`);
    const { rows: calls } = await pool.query(
      'select actual_model as model, status,count(*)::int n from model_calls group by 1,2',
    );
    assert.equal(observed.length, count);
    assert.deepEqual(calls, [{ model: fixtureName, status: 'success', n: 2 * count }]);
    assert.equal(fixture.count(), 2 * count);
    assert.equal(jobs.length, 5 * count);
    assert.ok(jobs.every((j) => j.status === 'ready' && j.state === 'completed' && j.retry_count === 0));
    const grouped = Object.fromEntries(
      ['media', 'asr', 'assessing', 'rewriting', 'validating'].map((stage) => [
        stage,
        jobs.filter((j) => j.stage === stage),
      ]),
    );
    const firstMedia = Math.min(...grouped.media.map((j) => j.enqueued)),
      lastMedia = Math.max(...grouped.media.map((j) => j.finished)),
      lastAsr = Math.max(...grouped.asr.map((j) => j.finished)),
      firstAsr = Math.min(...grouped.asr.map((j) => j.started));
    // At equal database timestamps apply transitions together. Intervals measure queue residency, not CPU time.
    function queuePeak(rows) {
      const times = new Map();
      for (const j of rows) {
        times.set(j.enqueued, (times.get(j.enqueued) || 0) + 1);
        times.set(j.started, (times.get(j.started) || 0) - 1);
      }
      let waiting = 0,
        peak = 0;
      for (const [, delta] of [...times].sort(([a], [b]) => a - b)) {
        waiting += delta;
        peak = Math.max(peak, waiting);
      }
      return peak;
    }
    const stageDetails = {};
    for (const [stage, rows] of Object.entries(grouped)) {
      assert.equal(rows.length, count);
      stageDetails[stage] = {
        completed: rows.length,
        queuedPeak: queuePeak(rows),
        queueWaitMs: range(rows.map((j) => j.started - j.enqueued)),
        executionMs: range(rows.map((j) => j.finished - j.started)),
      };
    }
    const seconds = (t) => round(t / 1000),
      rate = (ms) => round((count * 60000) / ms);
    for (const c of candidates) {
      const row = observed.find((r) => r.session === c.session.id);
      assert.equal(row.duration_ms, c.file.durationMs);
      assert.equal(row.sha256, c.file.sha256);
      assert.equal(row.receipt, c.receipt);
      assert.ok(row.chars > 0 && row.reports === 1);
      const completed = grouped.asr.find((j) => j.session_id === c.session.id);
      c.asrMsFromFirstMediaEnqueue = round(completed.finished - firstMedia);
    }
    const buckets = new Map();
    for (const s of samples) {
      const k = Math.floor(s.offsetMs / 1000);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(s);
    }
    return {
      startedAt,
      endedAt: new Date().toISOString(),
      scope:
        '10 个独立模拟考生集中提交单题。回放真实合成音频，真实 Nest HTTP、私有版本材料本地目录、pg-boss、FFmpeg、SenseVoice 和 PostgreSQL。两个点评阶段均由本机固定响应夹具完成。',
      build: audit,
      host: {
        os: os.platform(),
        kernel: os.release(),
        arch: os.arch(),
        cpu: os.cpus()[0].model,
        logicalCpus: os.cpus().length,
        physicalMemoryGiB: round(os.totalmem() / 2 ** 30),
        node: process.version,
        postgresql: pgConfig.version,
        sharedBuffers: pgConfig.buffers,
        fsync: pgConfig.fsync,
        pgBoss: JSON.parse(
          await fs.readFile(path.join(ROOT, 'node_modules/pg-boss/package.json'), 'utf8'),
        ).version,
        workerProcesses: 1,
        workerConcurrentJobs: concurrency,
        asrThreadsPerJob: 2,
      },
      isolation:
        '全新 initdb 数据目录、独立 PostgreSQL 进程和端口、独立 API 和 Worker、独立临时对象目录。模型只能连接本机回环夹具，未读取会议库或旧库。成功结束后回收本轮进程与文件。',
      input: {
        participants: count,
        network: '同机 HTTP 回环',
        storage: 'meeting-local 版本化私有目录',
        sources: files.map((f) => ({
          clip: f.name,
          accounts: count / 2,
          bytes: f.bytes.length,
          durationMs: f.durationMs,
          sha256: f.sha256,
        })),
        audioSecondsTotal: round(candidates.reduce((sum, c) => sum + c.file.durationMs, 0) / 1000),
      },
      results: {
        accepted: observed.length,
        originalTranscripts: observed.length,
        privateObjectHashesMatched: count,
        simulatedReports: observed.reduce((n, r) => n + r.reports, 0),
        inferenceCallsOverInternet: 0,
        fixedLocalModelCalls: fixture.count(),
        queueRetries: jobs.reduce((n, j) => n + j.retry_count, 0),
        maxArrivalSpreadMs: round(
          Math.max(...candidates.map((c) => c.httpMs.startOffset)) -
            Math.min(...candidates.map((c) => c.httpMs.startOffset)),
        ),
        httpMs: Object.fromEntries(
          Object.keys(candidates[0].httpMs)
            .filter((k) => k !== 'startOffset')
            .map((k) => [k, range(candidates.map((c) => c.httpMs[k]))]),
        ),
        queue: {
          allStagesJobs: jobs.length,
          waitingPeakFromPgBossIntervals: queuePeak(jobs),
          timeSource:
            'pgboss.job.created_on、started_on、completed_on。排队按入队至领取区间重建，执行耗时按领取至完成记录计算。HTTP 受理回执由客户端每 100 毫秒查询一次。',
          observedPeak: maxKeys(samples.map((s) => s.queue)),
          stageDetails,
        },
        drain: {
          firstMediaEnqueueToLastMediaCommitSeconds: seconds(lastMedia - firstMedia),
          mediaValidatedPerMinute: rate(lastMedia - firstMedia),
          firstAsrClaimToLastAsrCommitSeconds: seconds(lastAsr - firstAsr),
          transcriptsPerMinuteFromFirstAsrClaim: rate(lastAsr - firstAsr),
          firstMediaEnqueueToAllTranscriptsSeconds: seconds(lastAsr - firstMedia),
          transcriptsPerMinuteFromFirstMediaEnqueue: rate(lastAsr - firstMedia),
          allIncludingLocalFixtureObservedSeconds: seconds(totalObservedMs),
        },
        rssMiB: {
          sampleMethod:
            'ps RSS KiB 转 MiB，聚合每棵独立进程树，监测间隔约 200 毫秒加查询耗时。进程共享页可能重复计入，瞬时峰值可能在采样间隙。排除客户端、监测器及本地模型夹具。',
          sampleCount: samples.length,
          maxIntervalMs: round(
            Math.max(...samples.slice(1).map((s, i) => s.offsetMs - samples[i].offsetMs)),
          ),
          baseline,
          sampledPeaks: maxKeys(samples.map((s) => s.rss)),
        },
      },
      perSubmission: candidates.map((c) => ({
        candidate: c.index,
        clip: c.file.name,
        httpMs: c.httpMs,
        asrCommitOffsetMsFromFirstMediaEnqueue: c.asrMsFromFirstMediaEnqueue,
        rawTranscriptCharacters: observed.find((r) => r.session === c.session.id).chars,
        jobOffsetsMs: jobs
          .filter((j) => j.session_id === c.session.id)
          .map((j) => ({
            stage: j.stage,
            queued: round(j.enqueued - firstMedia),
            started: round(j.started - firstMedia),
            completed: round(j.finished - firstMedia),
          })),
      })),
      timeline: [...buckets].map(([second, group]) => ({
        second,
        queuePeaks: maxKeys(group.map((x) => x.queue)),
        rssPeakMiB: Math.max(...group.map((x) => x.rss.combinedMiB)),
      })),
      limits:
        '单轮短音频 M4A，同机回环，无公网、真机上行、OSS、真实模型、长音频或真实考生。使用相同两种材料会受文件缓存影响。耗时和速率直接由该批任务计算，不能作为生产容量或服务承诺。',
    };
  } finally {
    measuring = false;
    if (monitor) await monitor.catch(() => {});
    await Promise.all([stop(worker), stop(api)]);
    if (pool) await pool.end();
    if (fixture) await fixture.close();
    await stop(postgres);
  }
}
(async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'kkl-burst-'));
  let receipt;
  try {
    receipt = await study(tmp);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
  const output = process.argv[2] || path.join(os.tmpdir(), 'kaikoulian-burst-' + randomUUID() + '.json');
  await fs.writeFile(output, JSON.stringify(receipt, null, 2) + '\n');
  console.log(
    'Isolated simultaneous submissions',
    JSON.stringify({
      n: receipt.results.accepted,
      output,
      drain: receipt.results.drain,
      waiting: receipt.results.queue.waitingPeakFromPgBossIntervals,
      rssMiB: receipt.results.rssMiB.sampledPeaks.combinedMiB,
    }),
  );
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
