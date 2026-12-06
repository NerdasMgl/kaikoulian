import type { PoolClient } from 'pg';
import { pool, tx, enqueue } from '../../db/src';
import { HttpError, assertOwner, release, uuid, type User } from './core';
import { storage } from '../../storage/src';
import { randomUUID } from 'node:crypto';
import { deviceTranscriptPayload } from './device-transcript';

const recoverable = new Set(['interrupted', 'cancelled', 'incomplete', 'receive_failed']);
export async function schedule(
  c: PoolClient,
  sessionId: string,
  generation: number,
  stage: string,
  scopeId: string,
) {
  const added = await c.query(
    "INSERT INTO processing_runs(session_id,generation,stage,scope_id,status) VALUES ($1,$2,$3,$4,'queued') ON CONFLICT DO NOTHING RETURNING id",
    [sessionId, generation, stage, scopeId],
  );
  if (!added.rowCount) return;
  const runId = added.rows[0].id,
    job = await enqueue(c, stage, { sessionId, generation, scopeId, runId });
  await c.query('UPDATE processing_runs SET job_id=$2 WHERE id=$1', [runId, job]);
  await event(c, sessionId, generation, stage, 'queued', runId);
}
export async function event(
  c: PoolClient,
  session: string,
  generation: number,
  stage: string,
  status: string,
  runId?: string,
  detail?: string,
) {
  await c.query(
    'INSERT INTO processing_events(session_id,generation,stage,status,run_id,detail) VALUES($1,$2,$3,$4,$5,$6)',
    [session, generation, stage, status, runId, detail],
  );
}
const viewUpload = (u: any) => ({
  id: u.id,
  status: u.status,
  receipt: u.receipt,
  error: u.error,
  arrivedAt: u.arrived_at,
});
async function ownUpload(user: User, id: string, write: boolean) {
  return tx(async (c) => {
    const row = (
      await c.query('SELECT * FROM upload_sessions WHERE id=$1 AND account_id=$2', [uuid(id), user.id])
    ).rows[0];
    if (!row) throw new HttpError(404, '找不到这份上传');
    await assertOwner(c, user, row.session_id, write);
    return row;
  });
}
export async function authorizeUpload(user: User, id: string, b: any) {
  if (!b || typeof b !== 'object' || (b.sha256 != null && typeof b.sha256 !== 'string'))
    throw new HttpError(400, '录音登记格式无效');
  const size = b.byteLength,
    hash = b.sha256?.toLowerCase(),
    type = String(b.contentType || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 134217728 ||
    ![
      'audio/webm',
      'video/webm',
      'audio/m4a',
      'audio/x-m4a',
      'audio/mp4',
      'video/mp4',
      'audio/wav',
      'audio/x-wav',
      'audio/ogg',
      'audio/aac',
      'audio/mpeg',
      'audio/flac',
      'application/octet-stream',
    ].includes(type) ||
    (hash && !/^[a-f0-9]{64}$/.test(hash))
  )
    throw new HttpError(400, '录音大小、格式或校验值无效');
  const requestId = uuid(b.requestId),
    s = await storage();
  const expectDevice = b.deviceAsr === true && !!hash;
  const row = await tx(async (c) => {
    const ps = await assertOwner(c, user, id, true),
      prior = (await c.query('SELECT * FROM upload_sessions WHERE session_id=$1', [id])).rows[0];
    if (prior) {
      if (
        prior.request_id !== requestId ||
        Number(prior.byte_length) !== size ||
        prior.content_type !== type ||
        prior.expected_hash !== (hash || null)
      )
        throw new HttpError(409, '同一录音身份对应了不同材料');
      return prior;
    }
    if (!['awaiting_upload', 'interrupted', 'incomplete', 'receive_failed'].includes(ps.state))
      throw new HttpError(409, '请先结束本场采集');
    if (ps.state === 'awaiting_upload' && new Date(ps.upload_until).getTime() < Date.now())
      throw new HttpError(409, '本场正常受理窗口已结束');
    const rowId = randomUUID(),
      expires = recoverable.has(ps.state) ? new Date(Date.now() + 300000) : ps.upload_until;
    return (
      await c.query(
        'INSERT INTO upload_sessions(id,session_id,account_id,device_id,request_id,object_key,content_type,byte_length,expected_hash,expires_at,device_asr_until) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
        [
          rowId,
          id,
          user.id,
          user.deviceId,
          requestId,
          'audio/' + user.id + '/' + rowId,
          type,
          size,
          hash || null,
          expires,
          expectDevice ? new Date(Math.min(+expires, Date.now() + 45000)) : null,
        ],
      )
    ).rows[0];
  });
  return {
    ...viewUpload(row),
    ...(row.status === 'upload_authorized' && row.expires_at > Date.now()
      ? await s.upload(row.object_key, row.id, type, size, row.expires_at)
      : {}),
  };
}
export async function getUpload(user: User, id: string) {
  return viewUpload(await ownUpload(user, id, false));
}
export async function confirmUpload(user: User, id: string, body?: {deviceAsrFinished?: boolean; deviceTranscript?: unknown}) {
  let row = await ownUpload(user, id, true);
  if (body?.deviceAsrFinished === true && row.device_asr_until) {
    const result = deviceTranscriptPayload(body.deviceTranscript);
    row = await tx(async (c) => {
      const ps = await assertOwner(c, user, row.session_id, true);
      const updated = (await c.query(
        `UPDATE upload_sessions SET device_transcript=$2,device_asr_until=NULL
        WHERE id=$1 AND device_asr_until>now() AND expected_hash IS NOT NULL
        AND status IN ('upload_authorized','uploaded_unverified') RETURNING *`,
        [row.id, result ? JSON.stringify(result) : null],
      )).rows[0];
      if (updated?.status === 'uploaded_unverified') await enqueuePinned(c, ps, updated);
      return updated ?? row;
    });
  }
  return viewUpload(await discover(row));
}

async function enqueuePinned(c: PoolClient, ps: any, upload: any) {
  if (upload.device_asr_until && +upload.device_asr_until > Date.now()) return;
  await schedule(c, ps.id, ps.generation, 'media', upload.id);
  if (upload.device_asr_until)
    await c.query('UPDATE upload_sessions SET device_asr_until=NULL WHERE id=$1', [upload.id]);
}

async function discover(row: any) {
  if (!['upload_authorized','uploaded_unverified'].includes(row.status)) return row;
  const ref = row.status === 'upload_authorized' ? await (await storage()).firstUpload(row.object_key) : null;
  if (row.status === 'upload_authorized' && !ref && Date.now() <= +row.expires_at + 2000) return row;
  return tx(async (c) => {
    const ps = (
      await c.query('SELECT * FROM practice_sessions WHERE id=$1 FOR UPDATE', [row.session_id])
    ).rows[0];
    const u = (await c.query('SELECT * FROM upload_sessions WHERE id=$1 FOR UPDATE', [row.id])).rows[0];
    if (ps.meeting_archived_at) return u;
    if (u.status === 'uploaded_unverified') {
      await enqueuePinned(c, ps, u);
      return u;
    }
    if (u.status !== 'upload_authorized') return u;
    if (!ref || ref.byteLength !== Number(u.byte_length) || +new Date(ref.createdAt) > +u.expires_at) {
      const reason = !ref
        ? '受理窗口结束后仍未找到对象'
        : ref.byteLength !== Number(u.byte_length)
          ? '录音实际长度与登记不一致'
          : '录音在受理窗口后到达';
      if (ps.state === 'awaiting_upload') {
        await c.query("UPDATE practice_sessions SET state='receive_failed' WHERE id=$1", [ps.id]);
        await release(c, ps.id, ps.generation, reason);
      }
      await event(c, ps.id, ps.generation, 'media', 'invalid', undefined, reason);
      return (
        await c.query("UPDATE upload_sessions SET status='invalid',error=$2,device_asr_until=NULL,device_transcript=NULL WHERE id=$1 RETURNING *", [
          u.id,
          reason,
        ])
      ).rows[0];
    }
    const pinned = (
      await c.query(
        "UPDATE upload_sessions SET arrived_at=$2,object_ref=$3,version_id=$4,status='uploaded_unverified' WHERE id=$1 RETURNING *",
        [u.id, ref.createdAt, ref, ref.versionId],
      )
    ).rows[0];
    await enqueuePinned(c, ps, pinned);
    return pinned;
  });
}
export async function reconcileUploads() {
  const rows = await pool.query(`WITH batch AS (
    SELECT id FROM upload_sessions WHERE (status='upload_authorized' OR
      (status='uploaded_unverified' AND device_asr_until<=now()))
      AND (last_checked_at IS NULL OR last_checked_at<now()-interval '3 seconds')
    ORDER BY last_checked_at NULLS FIRST,expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
  ) UPDATE upload_sessions u SET last_checked_at=now() FROM batch WHERE u.id=batch.id RETURNING u.*`);
  for (const row of rows.rows)
    try {
      await discover(row);
    } catch (e) {
      console.error('upload-reconcile', row.id, (e as Error).name);
    }
}
export async function getProcessing(c: PoolClient, sessionId: string) {
  const items: Record<string, any> = {};
  const { rows } = await c.query(
    `SELECT a.id,a.item_id,a.status,t.id tid,t.text,t.source,t.reliability,t.segments,r.id rid,r.body FROM attempts a
    LEFT JOIN LATERAL (SELECT * FROM reports r WHERE r.attempt_id=a.id ORDER BY created_at DESC LIMIT 1)r ON true
    LEFT JOIN LATERAL (SELECT * FROM transcript_versions t WHERE t.attempt_id=a.id AND (r.id IS NULL OR t.id=r.transcript_id) ORDER BY created_at DESC LIMIT 1)t ON true WHERE a.session_id=$1`,
    [sessionId],
  );
  for (const r of rows)
    items[r.item_id] = {
      attemptId: r.id,
      status: r.status,
      ...(r.tid
        ? {
            transcript: {
              id: r.tid,
              text: r.text,
              source: r.source,
              reliability: r.reliability,
              segments: r.segments,
            },
          }
        : {}),
      ...(r.rid ? { report: { id: r.rid, ...r.body } } : {}),
    };
  const summary = (
    await c.query(
      'SELECT id,body FROM mock_summaries WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1',
      [sessionId],
    )
  ).rows[0];
  const events = (
    await c.query(
      'SELECT generation,stage,status,created_at AS at FROM processing_events WHERE session_id=$1 ORDER BY id',
      [sessionId],
    )
  ).rows;
  return { items, summary: summary ? { id: summary.id, ...summary.body } : null, events };
}
export async function retryProcessing(c: PoolClient, sessionId: string, generation: number) {
  const u = (await c.query('SELECT * FROM upload_sessions WHERE session_id=$1', [sessionId])).rows[0];
  if (!u) throw new HttpError(409, '没有可用于技术重试的原音');
  if (['uploaded_unverified', 'invalid'].includes(u.status) && u.object_ref) {
    await c.query("UPDATE upload_sessions SET status='uploaded_unverified',error=NULL WHERE id=$1", [
      u.id,
    ]);
    await schedule(c, sessionId, generation, 'media', u.id);
    return;
  }
  if (u.status !== 'accepted') throw new HttpError(409, '原音还没有有效受理');
  const items = (
    await c.query(
      `SELECT a.id,(SELECT t.id FROM transcript_versions t WHERE t.attempt_id=a.id ORDER BY t.created_at DESC LIMIT 1) as tid,
    (SELECT r.id FROM reports r WHERE r.attempt_id=a.id AND r.body->>'status'='ready' ORDER BY r.created_at DESC LIMIT 1) as rid
    FROM attempts a WHERE session_id=$1`,
      [sessionId],
    )
  ).rows;
  if (!items.length) throw new HttpError(409, '没有可用于技术重试的回答');
  const missingText = items.filter((item) => !item.tid);
  if (missingText.length) {
    for (const item of missingText) await schedule(c, sessionId, generation, 'asr', item.id);
    return;
  }
  const missingReports = items.filter((item) => !item.rid);
  for (const item of missingReports) await schedule(c, sessionId, generation, 'assessing', item.id);
  if (!missingReports.length && items.length === 3)
    await schedule(c, sessionId, generation, 'summary', sessionId);
}
