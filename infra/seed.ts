import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { pool, tx } from '../packages/db/src/index';
import { migrate } from '../packages/db/src/migrate';
import { encodePassword, hash, rulesId } from '../packages/application/src/core';

export async function seed() {
  if (process.env.MEETING_ENV !== 'meeting') throw new Error('演示材料只可导入独立会议环境');
  const source = JSON.parse(await readFile('releases/catalogs/meeting-2026-12-06.json', 'utf8'));
  const folder = process.env.MEETING_PRIVATE_DIR || '.meeting';
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const accountFile = join(folder, 'meeting-accounts.json');
  const roles = ['candidate', 'teacher1', 'teacher2', 'ops', 'pm', 'cto'];
  let accounts: { username: string; password: string; role: string }[];
  try {
    accounts = JSON.parse(await readFile(accountFile, 'utf8'));
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e;
    accounts = roles.map((role) => ({
      role,
      username: 'demo-' + randomBytes(10).toString('hex'),
      password: randomBytes(18).toString('base64url'),
    }));
    await writeFile(accountFile, JSON.stringify(accounts, null, 2), { flag: 'wx', mode: 0o600 });
  }
  await chmod(accountFile, 0o600);
  await migrate();
  const passwords = await Promise.all(accounts.map((a) => encodePassword(a.password)));
  await tx(async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext('kkl-meeting-demo-seed'))");
    for (const q of source.questions) {
      await c.query('insert into questions(id) values($1) on conflict do nothing', [q.id]);
      const origin = {
        type: 'legacy_trial',
        statement: q.source,
        verified: false,
        reference: 'release 1.12.0',
        number: q.number,
        topic: q.topic,
      };
      const row = (
        await c.query(
          `insert into question_versions(question_id,version,title,body,category,source,rubric,digest)
          values ($1,0,$2,$3,$4,$5,$6,$7) on conflict(question_id,version) do nothing returning id`,
          [q.id, q.title, q.body, q.category, origin, JSON.stringify(q.baseline.rubric), q.baselineHash],
        )
      ).rows[0];
      // Replaying a seed must never republish a withdrawn or subsequently edited question.
      if (row)
        await c.query(
          "insert into question_catalog(question_id,current_version_id,state) values($1,$2,'trial') on conflict do nothing",
          [q.id, row.id],
        );
    }
    for (const [index, a] of accounts.entries()) {
      const known = await c.query('select 1 from meeting_demo_accounts where role=$1',[a.role]);
      if (known.rowCount) continue;

      const inserted = await c.query(
        'insert into users(username,password_hash,role,simulated) values($1,$2,$3,true) on conflict(username) do nothing returning id',
        [a.username, passwords[index], a.role],
      );
      const u = inserted.rows[0];
      const existing = u ?? (await c.query(
        'select id from users where username=$1 and role=$2 and simulated for update',[a.username,a.role],
      )).rows[0];
      if (!existing) throw new Error('模拟账号与当前账号冲突，未继续初始化');
      await c.query('insert into meeting_demo_accounts(role,account_id) values($1,$2) on conflict(role) do nothing',
        [a.role,existing.id]);
      if (u && a.role === 'candidate')
        await c.query(
          "insert into credit_ledger(account_id,amount,kind,reference,reason) select $1,(settings->>'welcome')::int,'welcome','first-registration','首次注册（会议模拟身份）' from rule_versions where id=$2",
          [u.id, rulesId],
        );
    }
    const labels = [
      [1, '2026-11-30', 7, 1],
      [2, '2026-12-02', 11, 0],
      [3, '2026-12-02', 59, 0],
      [4, '2026-12-05', 5, 0],
      [5, '2026-12-05', 1, 0],
    ];
    for (const [n, date, seconds, stage] of labels) {
      await c.query(
        `insert into legacy_anomalies(label,recorded_day,duration_seconds,transcript_stage,media_confirmed,description,origin)
        values($1,$2,$3,$4,true,'有原音、无转写；原因未定位','2026-12-06 只读取证，匿名序号按原作答创建顺序') on conflict(label) do nothing`,
        ['缺文-0' + n, date, seconds, stage],
      );
    }
  });
  console.log('已核对会议试练题和模拟角色；登录资料单独保存在受控目录。');
}
if (require.main === module)
  seed()
    .then(() => pool.end())
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
