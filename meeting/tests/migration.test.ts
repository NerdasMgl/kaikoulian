import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { pool } from '../../packages/db/src';
import { seed } from '../../infra/seed';
import { migrateLegacy } from '../../tools/migration/migrate';
import { accountLogin, balance, hash } from '../../packages/application/src/core';
import { bindLegacy, legacyDetail, legacyHistory } from '../../packages/application/src/legacy';
import { storage } from '../../packages/storage/src';

test('B25/B30 two SQLite files, final delta, identity, payloads and exact original audio', async (t) => {
  assert.equal(process.env.MEETING_ISOLATED_CHECK, '1');
  await seed();
  t.after(() => pool.end());
  const dir = process.env.MEETING_PRIVATE_DIR!;
  const desk = join(dir, 'desk.db'),
    workflow = join(dir, 'workflow.db'),
    media = join(dir, 'media');
  const old = new DatabaseSync(desk),
    notebook = new DatabaseSync(workflow);
  t.after(() => {
    old.close();
    notebook.close();
  });
  const aliceToken = 'kk1_' + randomBytes(32).toString('hex');
  const bobToken = 'kk1_' + randomBytes(32).toString('hex');
  old.exec(
    'create table app_attempts(id integer primary key,device_id text,attempt_id text,app_key text,release_version integer,rubric_version text,transcript text,transcript_stage integer,report_json text,title text,question text,rubric_snapshot text,audio text,recorded_at integer);create table editorial_videos(key text primary key,content blob);',
  );
  notebook.exec(
    'create table versions(q text,v integer,rubric text,hash text,primary key(q,v));create table approvals(q text,v integer,answer text,primary key(q,v,answer));',
  );
  notebook.prepare('insert into versions values(?,?,?,?)').run('q', 0, '旧细则', 'old-rubric-hash');
  notebook.prepare('insert into approvals values(?,?,?)').run('q', 0, 'sample');
  old
    .prepare('insert into editorial_videos values(?,?)')
    .run('clip', Buffer.from('synthetic-embedded-material'));
  await mkdir(media);
  await copyFile('work/review-notebook/samples/phone-a.m4a', join(media, 'a.m4a'));
  const q = old.prepare('insert into app_attempts values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const add = (row: number, credential: string, label: string) =>
    q.run(
      row,
      hash(credential),
      label,
      'q',
      3,
      'V0',
      '先听清需求。',
      1,
      JSON.stringify({ strengths: ['先听清需求。', '估分为76分'], score: 76 }),
      '模拟题',
      '说明理由',
      '[]',
      'media/a.m4a',
      9007199254740993123n,
    );
  add(1, aliceToken, 'local-1');
  add(2, bobToken, 'local-1');
  const opts = { desk, workflow, media, label: 'old-fixture', simulated: true };
  const a = await migrateLegacy(opts),
    b = await migrateLegacy(opts);
  assert.deepEqual(a, b);
  assert.equal((await pool.query('select count(*)::int n from legacy_latest')).rows[0].n, 2);
  const first = (await pool.query('select * from legacy_attempts order by local_attempt')).rows;
  assert.equal(first.length, 2);
  assert.notEqual(first[0].id, first[1].id);
  assert.equal(first[0].recorded_at_exact, '9007199254740993123');
  assert.equal(first[0].consent_status, 'unknown');
  assert.equal(first[0].raw_report.score, 76);
  assert.equal((await pool.query('select count(*)::int n from legacy_media')).rows[0].n, 2);
  const asset = first[0].media_ref;
  assert.deepEqual(await (await storage()).get(asset), await readFile(join(media, 'a.m4a')));
  assert.equal(
    (await pool.query("select identity_status from legacy_notebook where kind='approvals'")).rows[0]
      .identity_status,
    'unverified',
  );
  const verified = await accountLogin(
    { username: 'archive-viewer', password: randomUUID(), client: 'web', deviceId: randomUUID() },
    true,
  );
  const second = await accountLogin(
    { username: 'independent-viewer', password: randomUUID(), client: 'web', deviceId: randomUUID() },
    true,
  );
  assert.deepEqual(await legacyHistory(verified.user), { items: [] });
  await assert.rejects(bindLegacy(verified.user, hash(aliceToken)), { status: 400 });
  await bindLegacy(verified.user, aliceToken);
  await bindLegacy(verified.user, aliceToken);
  await assert.rejects(bindLegacy(second.user, aliceToken), { status: 404 });
  const historical = (await legacyHistory(verified.user)).items;
  assert.equal(historical.length, 1);
  const detail = await legacyDetail(verified.user, historical[0].id);
  assert.deepEqual(detail.feedback, ['先听清需求。']);
  await assert.rejects(legacyDetail(second.user, detail.id), { status: 404 });
  old.prepare('update app_attempts set transcript=? where id=1').run('更新后的旧转写。');
  old.exec('delete from app_attempts where id=2');
  add(3, aliceToken, 'local-2');
  const delta = await migrateLegacy(opts);
  assert.notDeepEqual(delta, a);
  assert.deepEqual(delta, await migrateLegacy(opts));
  assert.equal((await pool.query('select count(*)::int n from active_legacy_attempts')).rows[0].n, 2);
  assert.equal((await legacyHistory(verified.user)).items.length, 2);
  assert.equal((await legacyDetail(verified.user, detail.id)).transcript, '更新后的旧转写。');
  assert.equal(
    (await pool.query('select count(*)::int n from legacy_records where target_key=$1', [detail.id])).rows[0]
      .n,
    2,
  );
  await bindLegacy(second.user, bobToken);
  assert.equal((await legacyHistory(second.user)).items.length, 0);
  assert.deepEqual(await balance(pool, verified.user.id), { available: 10, reserved: 0, consumed: 0 });
});
