import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pool, tx } from './index';

export async function migrate() {
  const folder = join(process.cwd(), 'packages/db/migrations');
  const files = (await readdir(folder)).filter((x) => /^\d+_.*\.sql$/.test(x)).sort();
  await tx(async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext('kkl-meeting-schema-v1'))");
    await c.query(
      'create table if not exists schema_migrations (name text primary key, digest text not null, applied_at timestamptz not null default now())',
    );
    for (const file of files) {
      const sql = await readFile(join(folder, file), 'utf8');
      const digest = createHash('sha256').update(sql).digest('hex');
      const row = (await c.query('select digest from schema_migrations where name=$1', [file])).rows[0];
      if (row && row.digest !== digest) throw new Error('已用迁移内容改变 ' + file);
      if (row) continue;
      await c.query(sql);
      await c.query('insert into schema_migrations(name,digest) values ($1,$2)', [file, digest]);
    }
  });
}
if (require.main === module)
  migrate()
    .then(() => pool.end())
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
