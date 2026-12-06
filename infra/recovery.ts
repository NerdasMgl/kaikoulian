import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, link, mkdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { pool } from '../packages/db/src';
import { storage, type ObjectRef } from '../packages/storage/src';

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const canonical = (v: any) => JSON.stringify(v);
const digestFile = async (file: string) => {
  const sum = createHash('sha256');
  for await (const piece of createReadStream(file)) sum.update(piece);
  return sum.digest('hex');
};
async function program(name: 'pg_dump' | 'pg_restore', args: string[], url: URL) {
  const bin = process.env.MEETING_PG_BIN ? path.join(process.env.MEETING_PG_BIN, name) : name;
  const env = {
    ...process.env,
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
  };
  const child = spawn(bin, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let error = '';
  child.stderr.on('data', (data) => {
    error = (error + data).slice(-1500);
  });
  const code = await new Promise((r, j) => {
    child.once('error', j);
    child.once('close', r);
  });
  if (code !== 0)
    throw Error(
      name + ' failed ' + code + ' ' + error.replace(/(password|postgres:\/\/)[^\s]+/gi, '[redacted]'),
    );
}
async function fingerprint(c: PoolClient) {
  await c.query("set local time zone 'UTC'");
  const names = (
    await c.query("select tablename from pg_tables where schemaname='public' order by tablename")
  ).rows;
  const tables: Record<string, { n: number; sha256: string }> = {};
  for (const { tablename } of names) {
    if (!/^[a-z_0-9]+$/.test(tablename)) throw Error('unexpected table');
    tables[tablename] = (
      await c.query(`select count(*)::int n,encode(sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8')),'hex') sha256
      from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from public."${tablename}" t) s`)
    ).rows[0];
  }
  return tables;
}
async function references(c: PoolClient) {
  const hasReferences = (await c.query("select to_regclass('public.question_reference_submissions') is not null as present")).rows[0].present;
  const result = await c.query(`select object_ref ref, sha256 hash from media_assets
    union all select object_ref,sha256 from legacy_media union all select object_ref,sha256 from class_media
    union all select object_ref,sha256 from staff_archive_media
    ${hasReferences ? 'union all select object_ref,sha256 from question_reference_submissions' : ''}
    union all select media_ref,media_sha from legacy_attempts where media_ref is not null
    union all select object_ref,null from upload_sessions where object_ref is not null
    union all select request_object,null from model_calls where request_object->>'redacted' is distinct from 'true' union all select response_object,null from model_calls where response_object is not null`);
  const refs = new Map<string, { ref: ObjectRef; hash: string | null }>();
  for (const row of result.rows) {
    const ref: ObjectRef = row.ref;
    if (!ref?.versionId || !ref?.key || !ref?.bucket) throw Error('unversioned material in a referenced row');
    const key = canonical([ref.bucket, ref.key, ref.versionId]),
      old = refs.get(key);
    if (old?.hash && row.hash && old.hash !== row.hash) throw Error('conflicting object hashes');
    refs.set(key, { ref, hash: row.hash ?? old?.hash ?? null });
  }
  return [...refs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
}
async function backup(directory: string, url: URL) {
  await mkdir(directory, { mode: 0o700 });
  await mkdir(path.join(directory, 'bytes'), { mode: 0o700 });
  const destination = path.join(directory, 'snapshot.pgdump'),
    c = await pool.connect();
  try {
    await c.query('begin isolation level repeatable read read only');
    const snapshot = (await c.query('select pg_export_snapshot() snap,now() at,version() version')).rows[0];
    const tables = await fingerprint(c),
      refs = await references(c);
    const store = await storage(),
      objects = [];
    await program(
      'pg_dump',
      ['--format=custom', '--no-owner', '--no-acl', '--snapshot=' + snapshot.snap, '--file', destination],
      url,
    );
    await chmod(destination, 0o600);
    for (const { ref, hash } of refs) {
      const data = await store.get(ref),
        sum = sha(data);
      if (data.length !== ref.byteLength || (hash && hash !== sum))
        throw Error('versioned object integrity check failed');
      await writeFile(path.join(directory, 'bytes', sum), data, { mode: 0o600 });
      objects.push({ ref, sha256: sum });
    }
    await c.query('commit');
    const manifest = {
      schema: 'meeting.recovery.v1',
      asOf: snapshot.at,
      engine: snapshot.version,
      backend: store.backend,
      tables,
      objects,
      databaseSha256: await digestFile(destination),
    };
    const encoded = JSON.stringify(manifest, null, 2);
    await writeFile(path.join(directory, 'manifest.json'), encoded, { mode: 0o600, flag: 'wx' });
    await pool.query(
      'insert into recovery_manifests(schema_version,object_count,record_counts,manifest_digest) values($1,$2,$3,$4)',
      [
        manifest.schema,
        objects.length,
        Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.n])),
        sha(encoded),
      ],
    );
    return {
      objects: objects.length,
      tables: Object.keys(tables).length,
      asOf: snapshot.at,
      backend: store.backend,
      sha256: sha(encoded),
    };
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
async function restore(directory: string, url: URL) {
  const encoded = await readFile(path.join(directory, 'manifest.json'), 'utf8');
  const m = JSON.parse(encoded);
  if (
    m.schema !== 'meeting.recovery.v1' ||
    !m.objects ||
    !m.tables ||
    (await digestFile(path.join(directory, 'snapshot.pgdump'))) !== m.databaseSha256
  )
    throw Error('invalid recovery set');
  const expected = process.env.MEETING_TRUSTED_MANIFEST_SHA256;
  if (expected) {
    if (!/^[a-f0-9]{64}$/.test(expected) || sha(encoded) !== expected)
      throw Error('manifest differs from the independent recovery receipt');
  } else if (
    !(await pool.query('select 1 from recovery_manifests where manifest_digest=$1', [sha(encoded)])).rowCount
  ) {
    throw Error('manifest digest is not registered; supply the trusted digest for disaster recovery');
  }
  const newName = 'kkl_recovery_' + randomUUID().replaceAll('-', '');
  await pool.query('CREATE DATABASE ' + newName);
  const target = new URL(url);
  target.pathname = '/' + newName;
  const replica = new Pool({ connectionString: target.href });
  const materials = path.join(directory, 'restore-' + newName, 'objects');
  try {
    await program(
      'pg_restore',
      [
        '--exit-on-error',
        '--no-owner',
        '--no-acl',
        '--single-transaction',
        '--dbname',
        newName,
        path.join(directory, 'snapshot.pgdump'),
      ],
      target,
    );
    const c = await replica.connect();
    let data;
    try {
      await c.query('begin isolation level repeatable read read only');
      data = await fingerprint(c);
      if (canonical(data) !== canonical(m.tables)) throw Error('restored database rows differ');
      if ((await references(c)).length !== m.objects.length) throw Error('restored object references differ');
      await c.query('commit');
    } finally {
      c.release();
    }
    for (const { ref, sha256 } of m.objects) {
      if (!/^[a-f0-9]{64}$/.test(sha256)) throw Error('invalid manifest hash');
      const source = path.join(directory, 'bytes', sha256);
      if ((await stat(source)).size !== ref.byteLength || (await digestFile(source)) !== sha256)
        throw Error('object backup bytes differ');
      if (m.backend === 'meeting-local') {
        if (
          !/^[a-zA-Z0-9_/-]+$/.test(ref.key) ||
          ref.key.startsWith('/') ||
          !/^[-a-f0-9]{36}$/.test(ref.versionId)
        )
          throw Error('invalid local object reference');
        const dir = path.join(materials, ref.key),
          file = path.join(dir, ref.versionId);
        await mkdir(dir, { mode: 0o700, recursive: true });
        await copyFile(source, file);
        await chmod(file, 0o600);
        const time = new Date(ref.createdAt);
        await utimes(file, time, time);
        await link(file, path.join(dir, 'version.immutable'));
        if ((await digestFile(file)) !== sha256) throw Error('restored object differs');
      } else {
        const store = await storage();
        if (store.backend !== 'oss' || sha(await store.get(ref)) !== sha256)
          throw Error('original OSS version unavailable');
      }
    }
    return {
      restoredDatabase: newName,
      tableCount: Object.keys(data).length,
      objects: m.objects.length,
      backend: m.backend,
      rows: Object.fromEntries(Object.entries<any>(data).map(([k, v]) => [k, v.n])),
      manifestSha256: sha(encoded),
      allDatabaseRowHashesMatch: true,
      allReferencedVersionsMatch: true,
      checkedAt: new Date().toISOString(),
    };
  } finally {
    await replica.end();
  } // Retain the isolated restored database as evidence. No existing database is modified.
}
if (require.main === module) {
  const [verb, folder] = process.argv.slice(2);
  (async () => {
    if (
      process.env.MEETING_ENV !== 'meeting' ||
      !folder ||
      !path.isAbsolute(folder) ||
      !['backup', 'restore'].includes(verb)
    )
      throw Error('Use backup|restore with a new absolute private directory in the meeting environment');
    const url = new URL(process.env.DATABASE_URL!);
    const result = verb === 'backup' ? await backup(folder, url) : await restore(folder, url);
    console.log(JSON.stringify(result, null, 2));
  })()
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
