import { storage, digest, type ObjectRef } from '../../storage/src';
import { HttpError } from './core';
import { clipRecording, type Interval } from './media-tools';
import { integer, list, one, role, uuid, val, type Actor, type Db } from './staff-base';

async function questionAccess(c: Db, actor: Actor, question: string) {
  role(actor);
  await one(c, `SELECT q.id FROM questions q WHERE q.id=$1 AND q.meeting_archived_at IS NULL
    AND ($2=ANY(ARRAY['pm','cto','ops']) OR EXISTS (
      SELECT 1 FROM review_assignments r JOIN question_versions v ON v.id=r.version_id
      WHERE v.question_id=q.id AND r.teacher_id=$3))`,
    [val(question, '题号', 140), actor.role, actor.id]);
}

const submissions = `
  SELECT i.id, coalesce(nullif(u.nickname,''),u.username) candidate,
    coalesce(s.stopped_at,a.created_at,s.started_at) "createdAt",
    CASE WHEN r.id IS NOT NULL AND r.body->>'status'='ready' THEN 'ready'
      WHEN s.state IN ('interrupted','incomplete','receive_failed','retryable_failed','final_failed','input_insufficient') THEN s.state
      ELSE coalesce(a.status,s.state) END status,
    s.mode,d.platform,v.version AS version,m.id IS NOT NULL "hasAudio",
    t.id IS NOT NULL "hasTranscript",r.id IS NOT NULL "hasReport",
    'practice'::text source,
    CASE WHEN t.id IS NOT NULL
      THEN jsonb_build_object('text',t.text,'segments',t.segments,'source',t.source) END transcript,
    r.body report,m.object_ref,m.sha256,m.content_type,m.duration_ms,am.intervals
  FROM session_items i JOIN practice_sessions s ON s.id=i.session_id
  JOIN question_versions v ON v.id=i.version_id
  JOIN users u ON u.id=s.account_id JOIN devices d ON d.id=s.device_id
  LEFT JOIN attempts a ON a.item_id=i.id
  LEFT JOIN attempt_media am ON am.attempt_id=a.id LEFT JOIN media_assets m ON m.id=am.asset_id
  LEFT JOIN LATERAL (SELECT r.id,r.body,r.transcript_id FROM reports r WHERE r.attempt_id=a.id ORDER BY r.created_at DESC LIMIT 1) r ON true
  LEFT JOIN LATERAL (SELECT t.id,t.text,t.segments,t.source FROM transcript_versions t
    WHERE t.attempt_id=a.id AND (r.id IS NULL OR t.id=r.transcript_id) ORDER BY t.created_at DESC LIMIT 1) t ON true
  WHERE i.question_id=$1 AND s.meeting_archived_at IS NULL AND s.state NOT IN ('cancelled','materials_removed')
    AND (a.id IS NOT NULL OR (s.stopped_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM recording_boundaries b WHERE b.session_id=s.id AND b.item_id=i.id AND b.kind='answer_start')))
  UNION ALL
  SELECT r.id,r.candidate,r.recorded_at,'ready','single',NULL,NULL,TRUE,
    r.transcript IS NOT NULL,r.report IS NOT NULL,'archived_sample',r.transcript,r.report,
    r.object_ref,r.sha256,r.content_type,r.duration_ms,NULL
  FROM question_reference_submissions r WHERE r.question_id=$1
`;

export async function questionSubmissions(c: Db, actor: Actor, question: string, pageInput?: string, sizeInput?: string) {
  await questionAccess(c, actor, question);
  const page = integer(pageInput ?? 1, '页码', 1, 100000);
  const pageSize = integer(sizeInput ?? 20, '每页数量', 1, 100);
  const { total } = await one(c, `SELECT count(*)::int AS total FROM (${submissions}) source`, [question]);
  const items = await list(c, `SELECT id,candidate,"createdAt",status,mode,platform,version,"hasAudio","hasTranscript","hasReport",source
    FROM (${submissions}) found ORDER BY "createdAt" DESC NULLS LAST,id LIMIT $2 OFFSET $3`,
    [question, pageSize, (page - 1) * pageSize]);
  return { items, total, page, pageSize };
}

async function submission(c: Db, actor: Actor, question: string, id: string) {
  await questionAccess(c, actor, question);
  return one(c, `SELECT * FROM (${submissions}) found WHERE id=$2`, [question, uuid(id)]);
}

export async function questionSubmission(c: Db, actor: Actor, question: string, id: string) {
  const { object_ref, sha256, content_type, duration_ms, intervals, ...data } = await submission(c, actor, question, id);
  const ranges: Interval[] = Array.isArray(intervals) ? intervals : [];
  return {
    ...data, durationMs: duration_ms,
    audioOffsetMs: data.mode === 'mock' ? ranges[0]?.startMs ?? 0 : 0,
    audioUrl: data.hasAudio ? '/api/ops/questions/' + encodeURIComponent(question) + '/submissions/' + id + '/audio' : null,
  };
}

export async function questionAudioLocator(c: Db, actor: Actor, question: string, id: string) {
  const row = await submission(c, actor, question, id);
  if (!row.object_ref) throw new HttpError(404, '暂无受理的录音');
  return { ref: row.object_ref as ObjectRef, sha: row.sha256 as string, type: row.content_type as string,
    interval: row.mode === 'mock' ? (row.intervals as Interval[] | null)?.[0] : undefined };
}

export async function readQuestionAudio(locator: Awaited<ReturnType<typeof questionAudioLocator>>) {
  const bytes = await (await storage()).get(locator.ref);
  if (digest(bytes) !== locator.sha) throw new HttpError(409, '录音校验未通过');
  if (!locator.interval) return {bytes,type:locator.type};
  return {bytes:await clipRecording(bytes, locator.interval),type:'audio/mpeg'};
}
