import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { pool, tx } from '../../packages/db/src';
import { storage, type ObjectRef } from '../../packages/storage/src';
import { migrate } from '../../packages/db/src/migrate';
import type { PoolClient } from 'pg';

const keepDesk = [
  'questions',
  'answers',
  'reviews',
  'original_reviews',
  'app_attempts',
  'question_releases',
  'editorial_books',
  'editorial_revisions',
  'editorial_question_stems',
  'editorial_trials',
  'editorial_simulations',
  'editorial_opinions',
  'editorial_verdicts',
  'editorial_validations',
  'editorial_validation_votes',
  'editorial_experts',
  'round_decisions',
  'round_reviews',
  'learner_direct_reviews',
  'candidate_feedback',
  'feedback_entries',
  'rubric_versions',
  'rubric_suggestions',
  'rubric_settings',
  'rubric_rounds',
  'round_revisions',
  'round_samples',
  'model_runs',
  'editorial_inbox',
  'editorial_deliveries',
  'editorial_batches',
  'editorial_category_changes',
  'editorial_classification_versions',
  'editorial_skill_history',
  'editorial_receipt_reviews',
  'editorial_receipt_stems',
  'editorial_receipt_aliases',
  'editorial_feedback_basis',
  'editorial_voice_checks',
  'editorial_videos',
  'review_drafts',
  'withdrawn_reviews',
  'legacy_import_links',
  'app_review_jobs',
];
const keepWorkflow = ['versions', 'reports', 'report_editions', 'opinions', 'approvals'];
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const canonical = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
const decode = (v: any) => {
  if (typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
function quoted(k: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(k)) throw Error('未知源列名');
  return '"' + k + '"';
}
type Entry = {
  kind: string;
  key: string;
  data: Record<string, any>;
  hash: string;
  blobs: Map<string, Buffer>;
};
function snapshot(dbFile: string, kind: 'desk' | 'workflow') {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    db.exec('pragma query_only=on;begin');
    const list = (kind === 'desk' ? keepDesk : keepWorkflow).filter((t) =>
      db.prepare("select 1 from sqlite_master where type='table' and name=?").get(t),
    );
    if (!list.includes(kind === 'desk' ? 'app_attempts' : 'versions')) throw Error('选定的旧库类型不正确');
    const rows: Entry[] = [],
      counts: Record<string, number> = {};
    for (const table of list) {
      const info = db.prepare('pragma table_info(' + quoted(table) + ')').all();
      const keys = info
        .filter((c) => Number(c.pk) > 0)
        .sort((a, b) => Number(a.pk) - Number(b.pk))
        .map((c) => String(c.name));
      const select = db.prepare(
        'select ' +
          (keys.length ? '' : 'rowid as source_rowid,') +
          '* from ' +
          quoted(table) +
          ' order by ' +
          (keys.length ? keys.map(quoted).join(',') : 'rowid'),
      );
      select.setReadBigInts(true);
      let count = 0;
      for (const row of select.iterate()) {
        const data: Record<string, any> = {};
        const blobs = new Map<string, Buffer>();
        for (const [k, val] of Object.entries(row)) {
          if (val instanceof Uint8Array) {
            const bytes = Buffer.from(val);
            data[k] = { sha256: digest(bytes), bytes: bytes.length };
            blobs.set(k, bytes);
          } else if (/(?:token|secret|password|invite|claim)(?:_hash)?$/i.test(k))
            data[k] = val == null ? null : 'sha256:' + digest(String(val));
          else data[k] = typeof val === 'bigint' ? val.toString() : val;
        }
        const key = canonical((keys.length ? keys : ['source_rowid']).map((k) => data[k]));
        rows.push({ kind: table, key, data, blobs, hash: digest(canonical(data)) });
        count++;
      }
      counts[table] = count;
    }
    const root = digest(canonical(rows.map((r) => [r.kind, r.key, r.hash])));
    return { counts, rows, root, at: new Date().toISOString() };
  } finally {
    db.close();
  }
}
async function pinMedia(
  rows: Entry[],
  base: string | undefined,
  existing: Map<string, { ref: ObjectRef; sha: string }>,
) {
  const refs = new Map<string, { ref: ObjectRef; sha: string }>();
  if (base) base = await realpath(base);
  async function pin(name: string, bytes: Buffer) {
    if (refs.has(name)) return;
    const sha = digest(bytes),
      object = await storage();
    let ref = existing.get(sha)?.ref;
    if (!ref) {
      const key = 'legacy/' + sha;
      ref = (await object.head(key)) ?? (await object.put(key, bytes, 'application/octet-stream'));
    }
    if (ref.byteLength !== bytes.length || digest(await object.get(ref)) !== sha)
      throw Error('指定材料版本无法核对');
    refs.set(name, { ref, sha });
  }
  for (const { data, blobs } of rows) {
    for (const field of ['audio', 'audio_key', 'source_audio']) {
      const name = data[field];
      if (typeof name !== 'string' || !name || refs.has(name)) continue;
      if (!base) throw Error('原始媒体目录尚未提供，不能登记为已迁移');
      if (path.isAbsolute(name) || name.split(/[\\\\/]/).includes('..')) throw Error('旧媒体名称越出源目录');
      const relative = name.startsWith('media/') ? name.slice(6) : name;
      const located = await realpath(path.resolve(base, relative));
      if (!located.startsWith(base + path.sep) || !(await stat(located)).isFile())
        throw Error('旧媒体路径无效');
      await pin(name, await readFile(located));
    }
    for (const [field, bytes] of blobs) await pin('blob:' + data[field].sha256, bytes);
  }
  return refs;
}
async function apply(
  c: PoolClient,
  origin: string,
  s: snapshotType,
  media: Map<string, { ref: ObjectRef; sha: string }>,
) {
  const batch = (
    await c.query(
      `insert into migration_batches(source_name,source_digest,cutoff,counts) values($1,$2,$3,$4)
    on conflict(source_name,source_digest) do update set source_digest=excluded.source_digest returning id`,
      [origin, s.root, s.at, s.counts],
    )
  ).rows[0].id;
  for (const [, m] of media)
    await c.query(
      'insert into legacy_media(id,sha256,object_ref,byte_length,role) values($1,$1,$2,$3,$4) on conflict(id) do nothing',
      [m.sha, m.ref, m.ref.byteLength, 'original'],
    );
  for (const r of s.rows) {
    const d = r.data;
    const id = (
      await c.query(
        `insert into legacy_id_map(origin,kind,source_id) values($1,$2,$3)
      on conflict(origin,kind,source_id) do update set source_id=excluded.source_id returning target_key`,
        [origin, r.kind, r.key],
      )
    ).rows[0].target_key;
    await c.query(
      'insert into legacy_records(target_key,source_digest,batch_id,body) values($1,$2,$3,$4) on conflict do nothing',
      [id, r.hash, batch, d],
    );
    await c.query(
      'insert into legacy_snapshot_members(batch_id,target_key,source_digest) values($1,$2,$3) on conflict do nothing',
      [batch, id, r.hash],
    );
    for (const field of ['audio', 'audio_key', 'source_audio', ...r.blobs.keys()]) {
      const linked = media.get(r.blobs.has(field) ? 'blob:' + d[field].sha256 : d[field]);
      if (linked)
        await c.query(
          'insert into legacy_media_links(target_key,source_digest,field,media_sha) values($1,$2,$3,$4) on conflict do nothing',
          [id, r.hash, field, linked.sha],
        );
    }
    if (r.kind === 'app_attempts') {
      const ref = media.get(d.audio);
      await c.query('insert into legacy_devices(device_hash) values($1) on conflict do nothing', [
        d.device_id,
      ]);
      await c.query(
        `insert into legacy_attempts(id,device_hash,local_attempt,question_key,question_version,rubric_version,transcript,transcript_stage,
        raw_report,origin_snapshot,media_ref,media_sha,source_digest,recorded_at_exact)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) on conflict(id) do update set
        transcript=excluded.transcript,transcript_stage=excluded.transcript_stage,raw_report=excluded.raw_report,media_ref=excluded.media_ref,
        media_sha=excluded.media_sha,source_digest=excluded.source_digest,origin_snapshot=excluded.origin_snapshot,question_key=excluded.question_key,question_version=excluded.question_version,
        rubric_version=excluded.rubric_version,recorded_at_exact=excluded.recorded_at_exact`,
        [
          id,
          d.device_id,
          d.attempt_id,
          d.app_key,
          d.release_version,
          d.rubric_version,
          d.transcript || null,
          d.transcript_stage,
          JSON.stringify(decode(d.report_json)),
          JSON.stringify({ title: d.title, body: d.question, rubric: decode(d.rubric_snapshot) }),
          ref?.ref ?? null,
          ref?.sha ?? null,
          r.hash,
          d.recorded_at,
        ],
      );
    } else if (keepWorkflow.includes(r.kind)) {
      await c.query(
        `insert into legacy_notebook(id,kind,question_key,rubric_version,answer_hash,format_version,rubric_hash,body,source_digest)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(id) do update set body=excluded.body,source_digest=excluded.source_digest`,
        [
          id,
          r.kind,
          d.q,
          d.v,
          d.answer ?? null,
          d.format ?? null,
          d.rubric_hash ?? d.hash ?? null,
          d,
          r.hash,
        ],
      );
    } else {
      await c.query(
        `insert into legacy_links(id,source_table,old_question,old_answer,old_revision,question_key,reference_info)
        values($1,$2,$3,$4,$5,$6,$7) on conflict(id) do update set reference_info=excluded.reference_info`,
        [
          id,
          r.kind,
          d.question_id ?? (r.kind === 'questions' ? d.id : null),
          d.answer_id ?? (r.kind === 'answers' ? d.id : null),
          d.revision ?? null,
          d.app_key ?? null,
          d,
        ],
      );
    }
  }
  const stats = await c.query('select count(*)::int n from legacy_snapshot_members where batch_id=$1', [
    batch,
  ]);
  if (stats.rows[0].n !== s.rows.length) throw Error('最终快照条数与源端不一致，拒绝切换');
  await c.query(
    'insert into legacy_latest(origin,batch_id) values($1,$2) on conflict(origin) do update set batch_id=excluded.batch_id,checked_at=now()',
    [origin, batch],
  );
  return { origin, count: s.rows.length, fingerprint: s.root, tables: s.counts, exactMedia: media.size };
}
type snapshotType = ReturnType<typeof snapshot>;
export async function migrateLegacy(opts: {
  desk: string;
  workflow: string;
  media?: string;
  label: string;
  inventory?: boolean;
  simulated?: boolean;
}) {
  for (const f of [opts.desk, opts.workflow]) if (!(await stat(f)).isFile()) throw Error('缺旧库');
  const desk = snapshot(opts.desk, 'desk'),
    flow = snapshot(opts.workflow, 'workflow');
  if (opts.inventory)
    return {
      desk: { counts: desk.counts, hash: desk.root },
      workflow: { counts: flow.counts, hash: flow.root },
      mode: '只读盘点',
    };
  if (!/^[a-z0-9-]{2,60}$/.test(opts.label)) throw Error('需要稳定来源标签');
  const store = await storage();
  if (store.backend === 'meeting-local' && !opts.simulated)
    throw Error('会议替身仅接收明确标记的模拟旧库，真人原音需要独立私有版本桶');
  await migrate();
  const old = new Map<string, { ref: ObjectRef; sha: string }>();
  (await pool.query('select sha256,object_ref from legacy_media')).rows.forEach((r) =>
    old.set(r.sha256, { sha: r.sha256, ref: r.object_ref }),
  );
  const media = await pinMedia([...desk.rows, ...flow.rows], opts.media, old);
  return tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', ['legacy-import:' + opts.label]);
    return [
      await apply(c, opts.label + '-desk', desk, media),
      await apply(c, opts.label + '-workflow', flow, new Map()),
    ];
  });
}
if (require.main === module) {
  const [label, desk, workflow, media] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  migrateLegacy({
    label,
    desk,
    workflow,
    media,
    simulated: process.argv.includes('--synthetic'),
    inventory: process.argv.includes('--inventory'),
  })
    .then((x) => console.log(JSON.stringify(x, null, 2)))
    .finally(() => pool.end())
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
