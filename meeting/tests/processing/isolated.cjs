// Exercise against a disposable, uniquely named database on the local meeting cluster.
const { Pool } = require('pg');
const { spawn } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
(async () => {
  const source = new URL(process.env.DATABASE_URL);
  if (process.env.MEETING_ENV !== 'meeting' || source.hostname !== '127.0.0.1')
    throw Error('Requires the local meeting cluster');
  const db = 'kkl_verify_' + randomUUID().replaceAll('-', '');
  const admin = new Pool({ connectionString: source.toString() });
  const objects = await mkdtemp(join(tmpdir(), 'kkl-isolated-'));
  try {
    await admin.query('CREATE DATABASE ' + db);
    source.pathname = '/' + db;
    const code = await new Promise((resolve, reject) => {
      const child = spawn('./node_modules/.bin/tsx', ['meeting/tests/processing/transactions.ts'], {
        stdio: 'inherit',
        env: {
          ...process.env,
          DATABASE_URL: source.toString(),
          MEETING_OBJECT_DIR: objects,
          MEETING_STORAGE: 'local',
          MEETING_ALLOW_TEST_MODEL: '1',
        },
      });
      child.once('error', reject);
      child.once('exit', (code) => resolve(code));
    });
    if (code !== 0) throw Error('Atomicity regression failed');
  } finally {
    await admin.query('DROP DATABASE IF EXISTS ' + db + ' WITH (FORCE)').finally(() => admin.end());
    await rm(objects, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
