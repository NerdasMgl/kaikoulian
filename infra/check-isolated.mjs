import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
if (!process.env.DATABASE_URL) process.loadEnvFile('.meeting/environment.env');
if (process.env.MEETING_ENV !== 'meeting') throw Error('This check uses a fresh meeting-only database');
const url = new URL(process.env.DATABASE_URL);
const admin = new pg.Pool({ connectionString: url.href });
const db = 'kkl_check_' + randomUUID().replaceAll('-', '');
const folder = await mkdtemp(join(tmpdir(), 'kkl-check-'));
try {
  await admin.query('CREATE DATABASE ' + db);
  url.pathname = '/' + db;
  const child = spawn(process.execPath, ['--import', 'tsx', '--test', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: url.href,
      MEETING_STORAGE: 'local',
      MEETING_OBJECT_DIR: join(folder, 'materials'),
      MEETING_PRIVATE_DIR: folder,
      MEETING_ISOLATED_CHECK: '1',
    },
  });
  process.exitCode =
    (await new Promise((r, j) => {
      child.once('error', j);
      child.once('exit', r);
    })) ?? 1;
} finally {
  await admin.query('DROP DATABASE IF EXISTS ' + db + ' WITH (FORCE)');
  await admin.end();
  await rm(folder, { recursive: true, force: true });
}
