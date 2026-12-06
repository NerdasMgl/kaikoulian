import type { PoolClient } from 'pg';
import { pool } from '../../../packages/db/src';
import { storage, digest } from '../../../packages/storage/src';
import { verifyFinalFeedback, explanation } from '../../../packages/domain/src/coaching';
import { schedule, event } from '../../../packages/application/src/processing';
import { release, settle } from '../../../packages/application/src/core';
import {
  probeBytes,
  playbackContentType,
  normalizeTranscriptPunctuation,
  transcribeBytes,
  type Interval,
  type Recognition,
} from '../../../packages/application/src/media-tools';
import { answerIntervals, recordingLimit } from '../../../packages/domain/src/recording-intervals';
import { matchDeviceTranscript } from '../../../packages/application/src/device-transcript';
import { checkedCall, generateCoaching } from '../../../packages/application/src/model';

export type Work = {
  stage: string;
  sessionId: string;
  scopeId: string;
  generation: number;
  runId: string;
};
export type Save = (c: PoolClient) => Promise<void>;
const terminal = new Set([
  'interrupted',
  'incomplete',
  'cancelled',
  'receive_failed',
  'final_failed',
  'input_insufficient',
]);
const expect = (row: any) => {
  if (!row) throw Error('处理所需记录不存在');
  return row;
};
export function ranges(rows: any[], session: any, duration: number) {
  if (!session.recording_at) return [];
  const deadline = +new Date(session.deadline_at);
  const stopped = session.stopped_at ? +new Date(session.stopped_at) : deadline;
  const limit = recordingLimit(duration, +new Date(session.recording_at), stopped, deadline);
  return answerIntervals(
    rows.map(row => ({kind: row.kind, itemId: row.item_id, positionMs: row.position_ms})),
    limit,
  );
}
async function media(p: Work): Promise<Save> {
  const u = expect((await pool.query('SELECT * FROM upload_sessions WHERE id=$1', [p.scopeId])).rows[0]);
  if (!u.object_ref) throw Error('没有已经确认持久保存的原音');
  const bytes = await (await storage()).get(u.object_ref),
    sha = digest(bytes);
  if (bytes.length !== Number(u.byte_length) || (u.expected_hash && u.expected_hash !== sha))
    throw Error('原音长度或哈希不同');
  const ms = await probeBytes(bytes);
  return async (c) => {
    const ps = expect(
      (await c.query('SELECT * FROM practice_sessions WHERE id=$1 FOR UPDATE', [p.sessionId])).rows[0],
    );
    const boundaries = (
      await c.query(
        "SELECT * FROM recording_boundaries WHERE session_id=$1 ORDER BY at,position_ms,CASE kind WHEN 'recording_ready' THEN 0 WHEN 'answer_end' THEN 1 ELSE 2 END",
        [ps.id],
      )
    ).rows;
    const isRecovery = terminal.has(ps.state),
      intervals = ranges(boundaries, ps, ms);
    const asset = (
      await c.query(
        `INSERT INTO media_assets(upload_id,session_id,bucket,object_key,version_id,byte_length,content_type,duration_ms,sha256,object_ref)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(upload_id) DO UPDATE SET upload_id=EXCLUDED.upload_id RETURNING id`,
        [
          u.id,
          ps.id,
          u.object_ref.bucket,
          u.object_key,
          u.version_id,
          u.byte_length,
          playbackContentType(bytes, u.content_type),
          ms,
          sha,
          u.object_ref,
        ],
      )
    ).rows[0].id;
    const items = (
      await c.query('SELECT * FROM session_items WHERE session_id=$1 ORDER BY ordinal', [ps.id])
    ).rows;
    const valid: {id: string; transcribed: boolean}[] = [];
    for (const item of items) {
      const windows = intervals.filter((i) => i.itemId === item.id);
      if (!windows.length) continue;
      const attempt = (
        await c.query(
          `INSERT INTO attempts(session_id,item_id,account_id,question_id,source,status) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(item_id) DO UPDATE SET item_id=EXCLUDED.item_id RETURNING id`,
          [
            ps.id,
            item.id,
            ps.account_id,
            item.question_id,
            isRecovery ? 'interrupted' : ps.source,
            isRecovery ? 'interrupted' : 'received',
          ],
        )
      ).rows[0].id;
      await c.query(
        'INSERT INTO attempt_media(attempt_id,asset_id,intervals) VALUES($1,$2,$3) ON CONFLICT(attempt_id) DO NOTHING',
        [attempt, asset, JSON.stringify(windows)],
      );
      const device = !isRecovery && matchDeviceTranscript(u.device_transcript, ms, item.id, windows);
      if (device) await saveTranscript(c, attempt, device, u.device_transcript.engine, 'device_asr');
      valid.push({id: attempt, transcribed: Boolean(device)});
    }
    await c.query(
      "UPDATE upload_sessions SET status='accepted',receipt=coalesce(receipt,gen_random_uuid()),error=NULL,device_transcript=NULL,device_asr_until=NULL WHERE id=$1",
      [u.id],
    );
    await event(c, ps.id, p.generation, 'upload', 'accepted', p.runId);
    if (isRecovery) return;
    if (valid.length !== items.length) {
      await c.query("UPDATE practice_sessions SET state='incomplete' WHERE id=$1", [ps.id]);
      await c.query("UPDATE attempts SET status='incomplete' WHERE session_id=$1", [ps.id]);
      await release(c, ps.id, p.generation, '未收齐有效作答区间');
      return;
    }
    await c.query("UPDATE practice_sessions SET state='submitted' WHERE id=$1", [ps.id]);
    for (const attempt of valid) {
      if (attempt.transcribed) await event(c, ps.id, p.generation, 'device_asr', 'ready');
      else await schedule(c, ps.id, p.generation, 'asr', attempt.id);
    }
    await afterTranscripts(c, ps.id, p.generation);
  };
}
async function asr(p: Work): Promise<Save> {
  const r = expect(
    (
      await pool.query(
        'SELECT m.object_ref,m.sha256,l.intervals FROM attempt_media l JOIN media_assets m ON m.id=l.asset_id WHERE l.attempt_id=$1',
        [p.scopeId],
      )
    ).rows[0],
  );
  const bytes = await (await storage()).get(r.object_ref);
  if (digest(bytes) !== r.sha256) throw Error('原音哈希校验失败');
  const rec = await transcribeBytes(bytes, r.intervals),
    item = rec.items[0];
  if (!item?.text) throw Error('未从已受理录音中取得清晰转写，保留原音供技术复核');
  return async (c) => {
    await saveTranscript(c, p.scopeId, item, rec.engine, 'asr');
    await afterTranscripts(c, p.sessionId, p.generation);
  };
}

async function saveTranscript(
  c: PoolClient,
  attemptId: string,
  item: Recognition['items'][number],
  engine: Recognition['engine'],
  source: 'asr' | 'device_asr',
) {
  const reliability = item.unrecognizedSpeech?.length ? 'partial' : 'complete';
  const original = await c.query(
    `INSERT INTO transcript_versions(attempt_id,source,text,sha256,segments,reliability,engine)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [
      attemptId,
      source,
      item.text,
      digest(item.text),
      JSON.stringify(item.segments),
      reliability,
      { ...engine, unrecognizedSpeech: item.unrecognizedSpeech ?? [] },
    ],
  );
  const corrected = normalizeTranscriptPunctuation(item.segments);
  if (corrected) {
    await c.query(
      `INSERT INTO transcript_versions(attempt_id,parent_id,source,text,sha256,segments,reliability,engine,created_at)
       VALUES($1,$2,'technical',$3,$4,$5,$6,$7,clock_timestamp())`,
      [
        attemptId,
        original.rows[0].id,
        corrected.text,
        digest(corrected.text),
        JSON.stringify(corrected.segments),
        reliability,
        {
          rule: 'zh-punctuation.v1',
          operation: '移除终止标点前的机器逗号，合并连续逗号',
          source,
        },
      ],
    );
  }
  await c.query("UPDATE attempts SET status='transcribed' WHERE id=$1", [attemptId]);
}
export async function afterTranscripts(c: PoolClient, session: string, generation: number) {
  const attempts = (
    await c.query(
      `SELECT a.id,EXISTS(SELECT 1 FROM transcript_versions t WHERE t.attempt_id=a.id) has_text,
    EXISTS(SELECT 1 FROM reports r WHERE r.attempt_id=a.id AND r.body->>'status'='ready') has_report FROM attempts a WHERE a.session_id=$1`,
      [session],
    )
  ).rows;
  if (!attempts.every((a) => a.has_text)) return;
  for (const a of attempts) if (!a.has_report) await schedule(c, session, generation, 'assessing', a.id);
}
async function assess(p: Work): Promise<Save> {
  const row = expect(
    (
      await pool.query(
        `SELECT i.snapshot,i.version_id,i.question_id,t.id,t.text,t.segments,t.reliability FROM attempts a JOIN session_items i ON i.id=a.item_id
    JOIN LATERAL (SELECT * FROM transcript_versions WHERE attempt_id=a.id ORDER BY created_at DESC LIMIT 1)t ON true WHERE a.id=$1`,
        [p.scopeId],
      )
    ).rows[0],
  );
  const draft =
    p.stage === 'rewriting'
      ? expect(
          (
            await pool.query(
              "SELECT output FROM processing_runs WHERE session_id=$1 AND generation=$2 AND scope_id=$3 AND stage='assessing'",
              [p.sessionId, p.generation, p.scopeId],
            )
          ).rows[0],
        ).output
      : null;
  const report = await generateCoaching({
    question: { ...row.snapshot, id: row.question_id, versionId: row.version_id },
    transcript: row,
    context: {
      purpose: p.stage,
      runId: p.runId,
      sessionId: p.sessionId,
      generation: p.generation,
      thinking: 'disabled',
    },
    review: false,
    draft,
  });
  return async (c) => {
    await c.query('UPDATE processing_runs SET output=$2 WHERE id=$1', [p.runId, report]);
    // The first response already contains feedback and edits. In-flight rewrite
    // jobs from the previous workflow can still enter this same validation stage.
    await schedule(c, p.sessionId, p.generation, 'validating', p.scopeId);
  };
}
async function validateFinal(p: Work): Promise<Save> {
  const previous = expect(
    (
      await pool.query(
        `SELECT output FROM processing_runs WHERE session_id=$1 AND generation=$2 AND scope_id=$3 AND
    stage IN ('rewriting','assessing') AND status='ready' ORDER BY CASE stage WHEN 'rewriting' THEN 0 ELSE 1 END LIMIT 1`,
        [p.sessionId, p.generation, p.scopeId],
      )
    ).rows[0],
  );
  const report = previous.output;
  const row = expect(
    (
      await pool.query(
        'SELECT id,text,segments,reliability FROM transcript_versions WHERE id=$1 AND attempt_id=$2',
        [report.provenance.transcriptVersionId, p.scopeId],
      )
    ).rows[0],
  );
  verifyFinalFeedback(row, report);
  return async (c) => {
    if (report.status === 'input_insufficient' && row.reliability !== 'complete') {
      await c.query("UPDATE attempts SET status='final_failed' WHERE id=$1", [p.scopeId]);
      await c.query("UPDATE practice_sessions SET state='final_failed' WHERE id=$1", [p.sessionId]);
      await release(c, p.sessionId, p.generation, '转写存在未识别语段，依据不足以完成处理');
      await event(
        c,
        p.sessionId,
        p.generation,
        'report',
        'technical_incomplete',
        p.runId,
        '转写含未识别语段',
      );
      return;
    }
    await c.query(
      "INSERT INTO reports(attempt_id,transcript_id,generation,schema_version,body) VALUES($1,$2,$3,'coaching.v2',$4)",
      [p.scopeId, row.id, p.generation, report],
    );
    await c.query('UPDATE attempts SET status=$2 WHERE id=$1', [p.scopeId, report.status]);
    if (report.status === 'input_insufficient') {
      await c.query("UPDATE practice_sessions SET state='input_insufficient' WHERE id=$1", [
        p.sessionId,
      ]);
      await release(c, p.sessionId, p.generation, '依据不足，未交付完整修改稿');
      return;
    }
    const mode = (await c.query('SELECT mode FROM practice_sessions WHERE id=$1', [p.sessionId])).rows[0]
      .mode;
    if (mode === 'single') {
      await settle(c, p.sessionId, p.generation);
      await c.query("UPDATE practice_sessions SET state='ready' WHERE id=$1", [p.sessionId]);
      return;
    }
    const n = (
      await c.query("SELECT count(*)::int n FROM attempts WHERE session_id=$1 AND status='ready'", [
        p.sessionId,
      ])
    ).rows[0].n;
    if (n === 3) await schedule(c, p.sessionId, p.generation, 'summary', p.sessionId);
  };
}
async function summary(p: Work): Promise<Save> {
  const rows = (
    await pool.query(
      `SELECT a.id AS attempt,i.id AS item_id,i.ordinal,i.snapshot,t.id AS tid,t.text,r.id AS rid,r.body,l.intervals
    FROM attempts a JOIN session_items i ON i.id=a.item_id JOIN attempt_media l ON l.attempt_id=a.id
    JOIN LATERAL(SELECT * FROM reports WHERE attempt_id=a.id AND body->>'status'='ready' ORDER BY created_at DESC LIMIT 1) r ON true
    JOIN transcript_versions t ON t.id=r.transcript_id WHERE a.session_id=$1 ORDER BY i.ordinal`,
      [p.sessionId],
    )
  ).rows;
  if (rows.length !== 3) throw Error('整场总结需要三份已交付的逐题反馈');
  const times = rows.map((r) => ({
    itemId: r.item_id,
    attemptId: r.attempt,
    answerMs: r.intervals.reduce((n: number, i: Interval) => n + i.endMs - i.startMs, 0),
  }));
  const ps = (
    await pool.query(
      'SELECT started_at,stopped_at,deadline_at,recording_at,thinking FROM practice_sessions WHERE id=$1',
      [p.sessionId],
    )
  ).rows[0];
  const elapsed = Math.max(0, Math.min(+ps.deadline_at, +ps.stopped_at) - +ps.started_at);
  const anchors = rows.map((r) =>
    [...r.body.strengths, ...r.body.gaps]
      .flatMap((f) => f.evidence)
      .map((e) => ({ ...e, attemptId: r.attempt, reportId: r.rid })),
  );
  const examples = rows.map((r, i) => ({
    item: i + 1,
    question: r.snapshot.body,
    answer: r.text,
    feedback: r.body,
    timing: times[i],
    evidence: anchors[i].map((a, n) => ({ n, quote: a.quote })),
  }));
  const result = await checkedCall({
    purpose: 'mock_summary',
    runId: p.runId,
    sessionId: p.sessionId,
    generation: p.generation,
    promptVersion: 'mock.v2.1',
    thinking: 'disabled',
    instruction:
      '你收到完整三题的题干、转写、定稿报告、每题原话候选列表、录音时间分配。生成面向考生的跨题总结，不给分或等级，不凭文本推断声音神态。每项必须引用实际题目的证据编号 n（从0开始）。common=true 的判断须有至少两题原话支持；单题明确范围。输出 JSON {"overview":"...","findings":[{"kind":"strength或gap","title":"...","detail":"...","common":true,"evidence":[{"item":1,"n":0},{"item":2,"n":0}]}],"advice":["..."]}。',
    input: {
      items: examples,
      mode: ps.thinking,
      elapsedMs: elapsed,
      nonAnswerMs: Math.max(0, elapsed - times.reduce((a, b) => a + b.answerMs, 0)),
    },
    validate: (raw) => {
      const s = (v: any) => explanation(v, '总结文字');
      if (
        !Array.isArray(raw.findings) ||
        !raw.findings.length ||
        !Array.isArray(raw.advice) ||
        !raw.advice.length
      )
        throw Error('总结缺少判断或练习建议');
      return {
        overview: s(raw.overview),
        findings: raw.findings.map((f: any) => {
          if (!Array.isArray(f.evidence) || !f.evidence.length) throw Error('总结判断需要原话证据');
          const evidence = f.evidence.map((a: any) => expect(anchors[a.item - 1]?.[a.n]));
          if (f.common && new Set(evidence.map((v: any) => v.attemptId)).size < 2)
            throw Error('共性判断需要两道题的证据');
          if (!['strength', 'gap'].includes(f.kind)) throw Error('总结判断类型无效');
          return { title: s(f.title), detail: s(f.detail), common: !!f.common, kind: f.kind, evidence };
        }),
        advice: raw.advice.map(s),
        times,
        elapsedMs: elapsed,
      };
    },
  });
  return async (c) => {
    await c.query(
      'INSERT INTO mock_summaries(session_id,generation,report_ids,body) VALUES($1,$2,$3,$4)',
      [
        p.sessionId,
        p.generation,
        rows.map((r) => r.rid),
        { ...result.value, model: result.model, callId: result.callId },
      ],
    );
    await settle(c, p.sessionId, p.generation);
    await c.query("UPDATE practice_sessions SET state='ready' WHERE id=$1", [p.sessionId]);
  };
}
export const stages: Record<string, (p: Work) => Promise<Save>> = {
  media,
  asr,
  assessing: assess,
  rewriting: assess,
  validating: validateFinal,
  summary,
};
