import { containsRating } from '../../domain/src/learner-language';
import { pool, tx } from '../../db/src/index';
import { hash, HttpError, uuid, type User } from './core';

// Only a proof of possession of the old device credential can claim its imported rows.
export async function bindLegacy(user: User, credential: unknown) {
  if (typeof credential !== 'string' || !/^kk1_[A-Za-z0-9_-]{40,96}$/.test(credential))
    throw new HttpError(400, '请输入旧设备的完整凭据');
  return tx(async (c) => {
    const bound = await c.query(
      `update legacy_devices set bound_account_id=$2,bound_at=coalesce(bound_at,now()),proof_kind='legacy_bearer'
      where device_hash=$1 and (bound_account_id is null or bound_account_id=$2) returning device_hash`,
      [hash(credential), user.id],
    );
    if (!bound.rowCount) throw new HttpError(404, '凭据与可关联的旧记录不匹配');
    return { linked: true };
  });
}
function legacyView(row: any) {
  return {
    id: row.id,
    title: row.origin_snapshot?.title ?? '旧记录',
    questionId: row.question_key,
    recordedAt: row.recorded_at_exact,
    hasTranscript: !!row.has_transcript,
    hasReport: !!row.has_report,
    origin: 'legacy',
  };
}
// Older reports have several formats. Expose supported qualitative fields, preserving
// the unmodified archived JSON internally. A stored score alone does not yield advice.
function qualitative(report: any) {
  if (!report || typeof report !== 'object') return [];
  const texts: string[] = [];
  for (const key of ['strengths', 'weaknesses', 'gaps', 'actions', 'suggestions', 'findings', 'judgments']) {
    const items = report[key];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const value = typeof item === 'string' ? item : (item?.text ?? item?.comment ?? item?.advice);
      if (typeof value === 'string' && value.trim() && !containsRating(value)) texts.push(value.trim());
    }
  }
  return [...new Set(texts)];
}
const projection = `select a.id,a.question_key,a.origin_snapshot,a.recorded_at_exact,
   coalesce(length(a.transcript)>0,false) has_transcript,coalesce(a.raw_report <> 'null'::jsonb,false) has_report`;
export async function legacyHistory(user: User) {
  const rows = await pool.query(
    projection +
      ` from active_legacy_attempts a join legacy_devices d using(device_hash)
    where d.bound_account_id=$1 order by length(a.recorded_at_exact) desc,a.recorded_at_exact desc,a.id`,
    [user.id],
  );
  return { items: rows.rows.map(legacyView) };
}
export async function legacyDetail(user: User, id: string) {
  const row = (
    await pool.query(
      projection +
        `,a.transcript,a.raw_report,a.question_version,a.rubric_version from active_legacy_attempts a
    join legacy_devices d using(device_hash) where a.id=$2 and d.bound_account_id=$1`,
      [user.id, uuid(id)],
    )
  ).rows[0];
  if (!row) throw new HttpError(404, '找不到这条旧记录');
  return {
    ...legacyView(row),
    body: row.origin_snapshot?.body ?? '',
    transcript: row.transcript ?? null,
    feedback: qualitative(row.raw_report),
    questionVersion: row.question_version,
    rubricVersion: row.rubric_version,
  };
}
