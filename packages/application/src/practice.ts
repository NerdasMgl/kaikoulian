import type { PoolClient } from 'pg';
import { pool, tx } from '../../db/src/index';
import { HttpError, User, assertOwner, balance, hash, release, reserve, rulesId, uuid } from './core';
import { getProcessing, retryProcessing } from './processing';

const eligibility = "(cat.state='published' or (cat.state='trial' and $1::boolean))";
export async function catalog(user: User) {
  const { rows } = await pool.query(
    `select v.question_id id,v.title,v.body,v.category,v.source,v.version,cat.state status,
    ((select count(*) from attempts a join practice_sessions s on s.id=a.session_id
      where a.account_id=$2 and a.question_id=v.question_id and a.source in ('practice','interrupted') and s.meeting_archived_at IS NULL) +
     (select count(*) from active_legacy_attempts a join legacy_devices d using(device_hash) where d.bound_account_id=$2 and a.question_key=v.question_id and (a.media_ref is not null or length(a.transcript)>0)))::int attempts
    from question_catalog cat join question_versions v on v.id=cat.current_version_id join questions q on q.id=v.question_id
    where q.meeting_archived_at IS NULL and ${eligibility}
    order by v.question_id`,
    [process.env.MEETING_ENV === 'meeting', user.id],
  );
  return { items: rows };
}
export async function ruleSettings(c: Pick<PoolClient, 'query'>, id = rulesId) {
  const r = await c.query('select settings from rule_versions where id=$1', [id]);
  if (!r.rowCount) throw new Error('练习规则尚未加载');
  return r.rows[0].settings;
}
function describe(row: any) {
  return {
    id: row.id,
    mode: row.mode,
    thinking: row.thinking,
    state: row.state,
    startedAt: row.started_at,
    deadlineAt: row.deadline_at,
    uploadUntil: row.upload_until,
    stoppedAt: row.stopped_at,
    recordingAt: row.recording_at,
    deviceId: row.device_id,
    ruleVersion: row.rule_version,
    generation: row.generation,
    source: row.source,
    parentAttemptId: row.parent_attempt_id,
  };
}
export async function sessionView(c: PoolClient, row: any, detail = true) {
  const { rows } = await c.query(
    `select i.id,i.ordinal,i.question_id as "questionId",i.snapshot,
    a.id as "attemptId",coalesce(a.status,'unanswered') status from session_items i left join attempts a on a.item_id=i.id
    where i.session_id=$1 order by i.ordinal`,
    [row.id],
  );
  const related = detail ? await getProcessing(c, row.id) : null;
  const events = detail
    ? (await c.query('select kind,detail,at from practice_events where session_id=$1 order by id', [row.id]))
        .rows
    : [];
  const intervals = detail
    ? (
        await c.query(
          'select item_id as "itemId",kind,position_ms as "positionMs",at from recording_boundaries where session_id=$1 order by at,position_ms,case kind when \'recording_ready\' then 0 when \'answer_end\' then 1 else 2 end',
          [row.id],
        )
      ).rows
    : [];
  return {
    ...describe(row),
    items: rows.map((i) => ({ ...i, ...related?.items?.[i.id] })),
    summary: related?.summary ?? null,
    events: [...events, ...(related?.events ?? [])],
    boundaries: intervals,
  };
}
export async function createSession(user: User, body: any) {
  const key = uuid(body.requestId, '开场请求编号');
  const { mode, thinking, questionIds } = body;
  if (
    !['single', 'mock'].includes(mode) ||
    !['concentrated', 'sequential'].includes(thinking) ||
    !Array.isArray(questionIds) ||
    questionIds.length !== (mode === 'mock' ? 3 : 1) ||
    new Set(questionIds).size !== questionIds.length ||
    questionIds.some((v: any) => typeof v !== 'string' || !v || v.length > 200)
  )
    throw new HttpError(400, '单题选一道题，模考选三道不同的题');
  const parent = body.parentAttemptId ? uuid(body.parentAttemptId) : null;
  const digest = hash(JSON.stringify([mode, thinking, questionIds, parent, user.deviceId]));
  return tx(async (c) => {
    await c.query('select id from users where id=$1 for update', [user.id]);
    const existing = (
      await c.query('select * from practice_sessions where account_id=$1 and start_key=$2', [user.id, key])
    ).rows[0];
    if (existing) {
      if (existing.meeting_archived_at) throw new HttpError(409, '这条作答已归档，请重新开始练习');
      if (existing.start_digest !== digest) throw new HttpError(409, '同一开场编号已用于不同内容');
      return sessionView(c, existing);
    }
    if (
      (
        await c.query(
          "select 1 from practice_sessions where account_id=$1 and meeting_archived_at IS NULL and state in ('running','awaiting_upload')",
          [user.id],
        )
      ).rowCount
    )
      throw new HttpError(409, '已有正在作答或等待上传的场次，请先处理该场');
    if (
      parent &&
      (mode !== 'single' ||
        !(
          await c.query('select 1 from attempts a join practice_sessions s on s.id=a.session_id where a.id=$1 and a.account_id=$2 and a.question_id=$3 and s.meeting_archived_at IS NULL', [
            parent,
            user.id,
            questionIds[0],
          ])
        ).rowCount)
    )
      throw new HttpError(400, '重答必须关联本人同一道题的原作答');
    const versions = await c.query(
      `select v.*,cat.state from question_catalog cat join question_versions v on v.id=cat.current_version_id join questions q on q.id=v.question_id
       where q.meeting_archived_at IS NULL and ${eligibility} and v.question_id=any($2::text[]) for share of cat,v,q`,
      [process.env.MEETING_ENV === 'meeting', questionIds],
    );
    if (versions.rowCount !== questionIds.length)
      throw new HttpError(409, '所选题目有版本已撤回或不在当前目录');
    const rules = await ruleSettings(c);
    const seconds = mode === 'mock' ? rules.mock : rules.single;
    const s = (
      await c.query(
        `insert into practice_sessions(account_id,device_id,mode,thinking,state,started_at,deadline_at,upload_until,rule_version,parent_attempt_id,start_key,start_digest)
        values($1,$2,$3,$4,'running',now(),now()+make_interval(secs=>$5::integer),now()+make_interval(secs=>$5::integer+$6::integer),$7,$8,$9,$10) returning *`,
        [user.id, user.deviceId, mode, thinking, seconds, rules.uploadWindow, rulesId, parent, key, digest],
      )
    ).rows[0];
    for (const [n, id] of questionIds.entries()) {
      const v = versions.rows.find((v) => v.question_id === id);
      const snapshot = {
        title: v.title,
        body: v.body,
        category: v.category,
        source: v.source,
        version: v.version,
        rubric: v.rubric,
        digest: v.digest,
        status: v.state,
      };
      await c.query(
        'insert into session_items(session_id,ordinal,question_id,version_id,snapshot) values($1,$2,$3,$4,$5)',
        [s.id, n + 1, id, v.id, snapshot],
      );
    }
    await reserve(c, s, mode === 'mock' ? rules.mockCost : rules.singleCost);
    await note(c, s.id, 'started', { ruleVersion: rulesId });
    return sessionView(c, s);
  });
}
async function note(c: PoolClient, id: string, type: string, detail: object) {
  await c.query('insert into practice_events(session_id,kind,detail) values($1,$2,$3)', [id, type, detail]);
}
export async function view(user: User, id: string) {
  return tx(async (c) => sessionView(c, await assertOwner(c, user, id)));
}
export async function history(user: User) {
  return tx(async (c) => {
    const { rows } = await c.query(
      'select * from practice_sessions where account_id=$1 and meeting_archived_at IS NULL order by started_at desc',
      [user.id],
    );
    return { items: await Promise.all(rows.map((s) => sessionView(c, s, false))) };
  });
}
async function closeInterval(c: PoolClient, s: any, until: Date, actual?: number) {
  if (!s.recording_at) return;
  const last = (
    await c.query(
      "select * from recording_boundaries where session_id=$1 and kind in ('answer_start','answer_end') order by at desc,case kind when 'answer_start' then 1 else 0 end desc limit 1",
      [s.id],
    )
  ).rows[0];
  if (last?.kind !== 'answer_start') return;
  const max = Math.max(0, until.getTime() - new Date(s.recording_at).getTime());
  const end = Math.max(last.position_ms, Math.min(max, actual ?? max));
  await c.query(
    "insert into recording_boundaries(session_id,item_id,kind,position_ms,at) values($1,$2,'answer_end',$3,$4)",
    [s.id, last.item_id, end, until],
  );
}
export async function command(user: User, id: string, verb: 'events' | 'finish' | 'retry', body: any) {
  const requestId = uuid(body.requestId, '操作编号');
  const digest = hash(
    JSON.stringify([
      verb,
      body.type ?? null,
      body.reason ?? null,
      body.itemId ?? null,
      body.positionMs ?? null,
    ]),
  );
  return tx(async (c) => {
    const s = await assertOwner(c, user, id, verb !== 'retry');
    // Technical retry belongs to the same account, including after login on another device.
    if (verb === 'retry') await c.query('select id from practice_sessions where id=$1 for update', [id]);
    const saved = (
      await c.query('select digest from command_receipts where session_id=$1 and request_key=$2', [
        id,
        requestId,
      ])
    ).rows[0];
    if (saved && saved.digest !== digest) throw new HttpError(409, '同一操作编号的内容有变化');
    if (!saved) {
      if (
        body.positionMs != null &&
        (!Number.isInteger(body.positionMs) || body.positionMs < 0 || body.positionMs > 1200000)
      )
        throw new HttpError(400, '录音位置无效');
      if (verb === 'finish') await finish(c, s, body);
      else if (verb === 'events') await boundary(c, s, body);
      else await retry(c, s);
      await c.query(
        "insert into command_receipts(session_id,request_key,digest,result) values($1,$2,$3,'{}')",
        [id, requestId, digest],
      );
    }
    return sessionView(c, (await c.query('select * from practice_sessions where id=$1', [id])).rows[0]);
  });
}
async function boundary(c: PoolClient, s: any, body: any) {
  const { type, positionMs } = body;
  if (s.state !== 'running') throw new HttpError(409, '录音已经结束');
  const now = new Date();
  if (now >= s.deadline_at) throw new HttpError(409, '已到作答截止时间，请提交已录内容');
  if (!['heartbeat', 'recording_ready', 'answer_start', 'answer_end'].includes(type))
    throw new HttpError(400, '未知录音事件');
  await c.query('update practice_sessions set last_seen_at=now() where id=$1', [s.id]);
  if (type === 'heartbeat') return;
  if (type === 'recording_ready') {
    if (s.recording_at || Number(positionMs ?? 0) !== 0) throw new HttpError(409, '本场已有录音时间轴');
    await c.query('update practice_sessions set recording_at=now() where id=$1', [s.id]);
    await c.query(
      "insert into recording_boundaries(session_id,kind,position_ms) values($1,'recording_ready',0)",
      [s.id],
    );
    return;
  }
  const itemId = uuid(body.itemId, '本场题目标识');
  if (!s.recording_at || !Number.isInteger(positionMs))
    throw new HttpError(409, '录音尚未就绪或缺少录音位置');
  const valid = (
    await c.query('select ordinal from session_items where session_id=$1 and id=$2', [s.id, itemId])
  ).rows[0];
  if (!valid) throw new HttpError(400, '题目不属于本场');
  const last = (
    await c.query(
      `select b.*,i.ordinal from recording_boundaries b left join session_items i on i.id=b.item_id
    where b.session_id=$1 order by b.at desc,case b.kind when 'answer_start' then 2 when 'answer_end' then 1 else 0 end desc limit 1`,
      [s.id],
    )
  ).rows[0];
  const until = Math.max(0, Math.min(now.valueOf(), s.deadline_at.getTime()) - s.recording_at.getTime());
  if (positionMs > until + 2500 || positionMs < last.position_ms)
    throw new HttpError(409, '录音位置超出本场时间轴');
  if (type === 'answer_start') {
    if (last.ordinal && valid.ordinal <= last.ordinal) throw new HttpError(409, '已完成的题目不能恢复录制');
    if (last.kind === 'answer_start')
      await c.query(
        "insert into recording_boundaries(session_id,item_id,kind,position_ms) values($1,$2,'answer_end',$3)",
        [s.id, last.item_id, positionMs],
      );
  } else if (last.kind !== 'answer_start' || last.item_id !== itemId)
    throw new HttpError(409, '这道题尚未开始录制');
  await c.query('insert into recording_boundaries(session_id,item_id,kind,position_ms) values($1,$2,$3,$4)', [
    s.id,
    itemId,
    type,
    positionMs,
  ]);
}
async function finish(c: PoolClient, s: any, body: any) {
  if (!['interrupt', 'cancel', 'timeout', 'submit'].includes(body.reason))
    throw new HttpError(400, '请选择结束原因');
  if (!['running', 'awaiting_upload'].includes(s.state)) throw new HttpError(409, '本场已经结束');
  if (s.state === 'awaiting_upload' && !['interrupt', 'cancel'].includes(body.reason)) return;
  const rules = await ruleSettings(c, s.rule_version);
  const now = new Date();
  const stop = new Date(Math.min(+now, +s.deadline_at));
  const partial = ['interrupt', 'cancel'].includes(body.reason);
  await closeInterval(c, s, stop, body.positionMs);
  const intervals = await c.query(
    "select 1 from recording_boundaries where session_id=$1 and kind='answer_start'",
    [s.id],
  );
  const state = partial
    ? body.reason === 'cancel'
      ? 'cancelled'
      : 'interrupted'
    : intervals.rowCount
      ? 'awaiting_upload'
      : 'incomplete';
  await c.query(
    'update practice_sessions set state=$2,stopped_at=coalesce(stopped_at,$3),upload_until=least(upload_until,$3::timestamptz+make_interval(secs=>$4)) where id=$1',
    [s.id, state, stop, rules.uploadWindow],
  );
  if (state !== 'awaiting_upload') await release(c, s.id, s.generation, state);
  await note(c, s.id, state, { reason: body.reason });
}
export async function retry(c: PoolClient, s: any) {
  const current = (await c.query('select * from practice_sessions where id=$1 for update', [s.id])).rows[0];
  if (
    !['final_failed', 'retryable_failed', 'receive_failed', 'technical_failed', 'failed'].includes(
      current.state,
    )
  )
    throw new HttpError(409, '当前阶段不能重新处理');
  const replayable = await c.query(
    `select 1 from media_assets where session_id=$1
    union all select 1 from upload_sessions where session_id=$1 and object_ref is not null
    and status in ('uploaded_unverified','accepted','invalid') limit 1`,
    [s.id],
  );
  if (!replayable.rowCount) throw new HttpError(409, '找不到可重试的原音版本，请先处理上传');
  const held = (
    await c.query(
      "select 1 from credit_reservations where session_id=$1 and generation=$2 and state='held'",
      [s.id, current.generation],
    )
  ).rowCount;
  if (held) await release(c, s.id, current.generation, '技术重试换代');
  current.generation++;
  await reserve(c, current, current.mode === 'mock' ? 3 : 1);
  await c.query("update practice_sessions set state='submitted',generation=$2 where id=$1", [
    s.id,
    current.generation,
  ]);
  await retryProcessing(c, s.id, current.generation);
  await note(c, s.id, 'technical_retry', { generation: current.generation });
}
export async function reconcileSessions() {
  await tx(async (c) => {
    const due = await c.query(`select s.* from practice_sessions s where meeting_archived_at IS NULL AND (
     (state='running' and (deadline_at<=now() or last_seen_at<now()-interval '30 seconds'))
     or (state='awaiting_upload' and upload_until<now() and not exists(select 1 from upload_sessions u where u.session_id=s.id and u.status in ('upload_authorized','uploaded_unverified','accepted')))
     ) order by started_at limit 50 for update skip locked`);
    for (const s of due.rows) {
      if (s.state === 'awaiting_upload') {
        await c.query("update practice_sessions set state='receive_failed' where id=$1", [s.id]);
        await release(c, s.id, s.generation, '受理窗口已过且无有效上传');
        await note(c, s.id, 'receive_failed', { reason: 'upload_window_expired' });
      } else if (+s.deadline_at <= Date.now() && +s.deadline_at - +s.last_seen_at <= 30000)
        await finish(c, s, { reason: 'timeout' });
      else await finish(c, s, { reason: 'interrupt' });
    }
  });
}
