import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { PoolClient } from 'pg';
import { pool, tx } from '../../db/src/index';
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export type Role = 'candidate' | 'pm' | 'cto' | 'ops' | 'teacher1' | 'teacher2';
export interface User {
  id: string;
  deviceId: string;
  username: string;
  nickname?: string | null;
  role: Role;
  simulated: boolean;
}
export const rulesId = 'meeting.2026-12-06.1';
const derive = promisify(scrypt);
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export function uuid(v: unknown, label = '标识'): string {
  if (typeof v !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(v))
    throw new HttpError(400, label + '格式有误');
  return v.toLowerCase();
}
export async function encodePassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + ((await derive(password, salt, 64)) as Buffer).toString('hex');
}
async function verifyPassword(password: string, encoded?: string) {
  const [salt, key] = (encoded || '00000000000000000000000000000000:' + '00'.repeat(64)).split(':');
  const actual = (await derive(password, salt, 64)) as Buffer;
  return !!encoded && key?.length === 128 && timingSafeEqual(actual, Buffer.from(key, 'hex'));
}
function normalizedUsername(value:unknown) {
  return typeof value==='string'?value.trim().normalize('NFKC').toLowerCase():'';
}
const usernameFormat=/^[\p{L}\p{N}_@.\-]{3,64}$/u;

export async function accountLogin(payload: any, register: boolean) {
  const username = normalizedUsername(payload.username);
  const password = payload.password;
  if (
    !usernameFormat.test(username) ||
    typeof password !== 'string' ||
    password.length < 8 ||
    password.length > 256
  )
    throw new HttpError(400, '账号需 3 至 64 个字符，密码需 8 至 256 个字符');
  const clientKey = uuid(payload.deviceId, '设备标识');
  if (!['mobile', 'web'].includes(payload.client)) throw new HttpError(400, '需要指定当前客户端');
  const existing = register
    ? undefined
    : (await pool.query('select id,password_hash from users where username=$1', [username])).rows[0];
  if (!register && !(await verifyPassword(password, existing?.password_hash)))
    throw new HttpError(401, '账号或密码不正确');
  const encoded = register ? await encodePassword(password) : null;
  return tx(async (c) => {
    let id = existing?.id;
    if (register) {
      const created = await c.query(
        "insert into users(username,password_hash,role) values ($1,$2,'candidate') on conflict(username) do nothing returning id",
        [username, encoded],
      );
      if (!created.rowCount) throw new HttpError(409, '此账号已注册');
      id = created.rows[0].id;
      await c.query(
        "insert into credit_ledger(account_id,amount,kind,reference,reason) select $1,(settings->>'welcome')::int,'welcome','first-registration','首次注册' from rule_versions where id=$2",
        [id, rulesId],
      );
    }
    if (!register && !(await c.query(
      'select 1 from users where id=$1 and password_hash=$2 and username=$3 for update',
      [id, existing.password_hash, username],
    )).rowCount) throw new HttpError(401, '账号或密码不正确');
    const dev = (
      await c.query(
        'insert into devices(account_id,client_key,platform) values($1,$2,$3) on conflict(account_id,client_key) do update set platform=excluded.platform returning id',
        [id, clientKey, payload.client],
      )
    ).rows[0].id;
    const token = randomBytes(32).toString('base64url');
    await c.query(
      "insert into auth_sessions(token_hash,account_id,device_id,expires_at) values($1,$2,$3,now()+interval '30 days')",
      [hash(token), id, dev],
    );
    const u = (await c.query('select id,username,nickname,role,simulated from users where id=$1', [id])).rows[0];
    return { token, user: { ...u, deviceId: dev, credits: await balance(c, id) } };
  });
}
export async function authenticate(token?: string): Promise<User> {
  if (!token || token.length !== 43) throw new HttpError(401, '请先登录');
  const { rows } = await pool.query(
    'select u.id,u.username,u.nickname,u.role,u.simulated,a.device_id as "deviceId" from auth_sessions a join users u on u.id=a.account_id where token_hash=$1 and expires_at>now()',
    [hash(token)],
  );
  if (!rows.length) throw new HttpError(401, '登录已到期，请重新登录');
  return rows[0];
}
export async function changeUsername(accountId:string,value:unknown) {
  const username=normalizedUsername(value);
  if (!usernameFormat.test(username))
    throw new HttpError(400,'账号名需为 3 至 64 个字符，可用文字、数字和 _ @ . -');
  try {
    const updated=await pool.query<{username:string}>(
      'update users set username=$2 where id=$1 returning username',[accountId,username],
    );
    if (!updated.rows[0]) throw new HttpError(404,'找不到当前账号');
    return updated.rows[0];
  } catch (error) {
    const conflict=error as {code?:string;constraint?:string};
    if (conflict.code==='23505'&&conflict.constraint==='users_username_key')
      throw new HttpError(409,'这个账号名已被使用，请换一个');
    throw error;
  }
}

export async function changeNickname(accountId: string, value: unknown) {
  const nickname = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!nickname || Array.from(nickname).length > 32 || /[\p{Cc}\p{Bidi_Control}]/u.test(nickname))
    throw new HttpError(400, '昵称需为 1 至 32 个字符');
  await pool.query('update users set nickname=$2 where id=$1', [accountId, nickname]);
  return { nickname };
}

export async function changePassword(
  accountId: string,
  token: string,
  current: unknown,
  next: unknown,
) {
  if (typeof current !== 'string' || current.length < 8 || current.length > 256)
    throw new HttpError(400, '请输入正确的当前密码');
  if (typeof next !== 'string' || next.length < 8 || next.length > 256)
    throw new HttpError(400, '新密码需为 8 至 256 个字符');
  if (current === next) throw new HttpError(400, '新密码需要与当前密码不同');

  const stored = (await pool.query('select password_hash from users where id=$1', [accountId])).rows[0];
  if (!(await verifyPassword(current, stored?.password_hash)))
    throw new HttpError(400, '当前密码不正确');
  const encoded = await encodePassword(next);
  const tokenHash = hash(token);

  return tx(async (c) => {
    const updated = await c.query(
      'update users set password_hash=$3 where id=$1 and password_hash=$2',
      [accountId, stored.password_hash, encoded],
    );
    if (!updated.rowCount) throw new HttpError(409, '密码已变更，请重新登录');
    const session = await c.query(
      'select 1 from auth_sessions where token_hash=$1 and account_id=$2 and expires_at>now() for update',
      [tokenHash, accountId],
    );
    if (!session.rowCount) throw new HttpError(401, '登录已到期，请重新登录');
    await c.query('delete from auth_sessions where account_id=$1 and token_hash<>$2', [accountId, tokenHash]);
    return { ok: true };
  });
}

export async function balance(c: Pick<PoolClient, 'query'>, accountId: string) {
  const { rows } = await c.query(
    `select coalesce((select sum(amount) from credit_ledger where account_id=$1),0)::int net,
    coalesce((select sum(amount) from credit_reservations where account_id=$1 and state='held'),0)::int reserved,
    coalesce((select -sum(amount) from credit_ledger where account_id=$1 and kind='consume'),0)::int consumed`,
    [accountId],
  );
  const { net, reserved, consumed } = rows[0];
  return { available: net - reserved, reserved, consumed };
}
export async function grantCredits(
  c: PoolClient,
  actorId: string,
  accountId: string,
  amount: number,
  reference: string,
  reason: string,
) {
  if (!Number.isInteger(amount) || amount < 1 || amount > 10000 || !reason?.trim() || !reference?.trim())
    throw new HttpError(400, '请输入有来源的正整数赠送额度和事由');
  if (!(await c.query('select 1 from users where id=$1 for update', [accountId])).rowCount)
    throw new HttpError(404, '账号不存在');
  const r = await c.query(
    "insert into credit_ledger(account_id,amount,kind,reference,actor_id,reason) values ($1,$2,'test_grant',$3,$4,$5) on conflict(account_id,kind,reference) do update set reference=excluded.reference where credit_ledger.amount=excluded.amount and credit_ledger.reason=excluded.reason and credit_ledger.actor_id=excluded.actor_id returning id",
    [accountId, amount, reference, actorId, reason],
  );
  if (!r.rowCount) throw new HttpError(409, '相同赠送编号已用于其他内容');
  return { id: r.rows[0].id, ...(await balance(c, accountId)) };
}
export async function reserve(c: PoolClient, s: any, amount: number) {
  await c.query('select id from users where id=$1 for update', [s.account_id]);
  if ((await balance(c, s.account_id)).available < amount) throw new HttpError(409, '可用额度不足');
  await c.query(
    "insert into credit_reservations(account_id,session_id,generation,amount,state) values($1,$2,$3,$4,'held')",
    [s.account_id, s.id, s.generation, amount],
  );
}
export async function settle(c: PoolClient, sessionId: string, generation: number) {
  const s = (
    await c.query('select * from practice_sessions where id=$1 and generation=$2 for update', [
      sessionId,
      generation,
    ])
  ).rows[0];
  if (!s) throw new HttpError(409, '本次处理代次已失效');
  await c.query('select id from users where id=$1 for update', [s.account_id]);
  const held = await c.query(
    "update credit_reservations set state='settled',ended_at=now() where session_id=$1 and generation=$2 and state='held' returning amount",
    [sessionId, generation],
  );
  if (held.rowCount !== 1) throw new HttpError(409, '本次预留已结束');
  await c.query(
    "insert into credit_ledger(account_id,amount,kind,reference,reason) values ($1,$2,'consume',$3,'完整报告交付')",
    [s.account_id, -held.rows[0].amount, sessionId],
  );
}
export async function release(c: PoolClient, sessionId: string, generation: number, reason: string) {
  const s = (
    await c.query('select account_id from practice_sessions where id=$1 and generation=$2 for update', [
      sessionId,
      generation,
    ])
  ).rows[0];
  if (!s) return false;
  await c.query('select id from users where id=$1 for update', [s.account_id]);
  return (
    (
      await c.query(
        "update credit_reservations set state='released',ended_at=now(),reason=$3 where session_id=$1 and generation=$2 and state='held'",
        [sessionId, generation, reason],
      )
    ).rowCount === 1
  );
}
export async function assertOwner(c: PoolClient, user: User, id: string, write = false) {
  const r = (
    await c.query(
      'select * from practice_sessions where account_id=$1 and id=$2 and meeting_archived_at IS NULL' + (write ? ' for update' : ''),
      [user.id, uuid(id)],
    )
  ).rows[0];
  if (!r) throw new HttpError(404, '找不到这次练习');
  if (write && r.device_id !== user.deviceId) throw new HttpError(403, '只能在开场的设备上操作这场录音');
  return r;
}
export async function sessionFor(user: User, id: string, write = false) {
  return tx((c) => assertOwner(c, user, id, write));
}
