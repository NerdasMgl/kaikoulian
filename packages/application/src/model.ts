import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pool } from '../../db/src';
import { storage, digest } from '../../storage/src';
import { coaching, coachingPrompt, type SourceTranscript } from '../../domain/src/coaching';

export interface ModelContext {
  purpose: string;
  runId?: string;
  sessionId?: string;
  generation?: number;
  model?: string;
  thinking?: 'disabled';
}
interface ModelRequest extends ModelContext {
  input: unknown;
  instruction: string;
  promptVersion: string;
  priorCallId?: string;
  validate?: (candidate: any) => unknown;
}
export class CallFailed extends Error {
  constructor(
    message: string,
    public readonly callId: string,
  ) {
    super(message);
  }
}
async function provider() {
  const url = process.env.MEETING_MODEL_URL || 'https://api.deepseek.com/chat/completions';
  const u = new URL(url),
    stub =
      ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) &&
      process.env.MEETING_ALLOW_TEST_MODEL === '1';
  if (!stub && url !== 'https://api.deepseek.com/chat/completions') throw Error('模型目标未获配置');
  let key = stub ? '' : process.env.DEEPSEEK_API_KEY;
  if (!key && !stub) {
    const loc =
      process.env.DEEPSEEK_API_KEY_FILE ||
      process.env.REVIEW_MODEL_KEY_FILE ||
      path.join(os.homedir(), 'Library/Application Support/Kaikoulian/review-model/deepseek.key');
    try {
      key = (await readFile(loc, 'utf8')).trim();
    } catch {}
    if (!key) throw Error('DeepSeek 凭据未就绪');
  }
  return { url, key, stub };
}
export async function callModel(r: ModelRequest) {
  const id = randomUUID(),
    s = await storage(),
    model = r.model || process.env.MEETING_MODEL || 'deepseek-flash';
  const body = {
    model,
    temperature: 0,
    ...(r.thinking ? { thinking: { type: r.thinking } } : {}),
    messages: [
      { role: 'system', content: r.instruction },
      { role: 'user', content: JSON.stringify(r.input) },
    ],
    response_format: { type: 'json_object' },
  };
  let previous = r.priorCallId;
  if (!previous && r.runId) {
    previous = (
      await pool.query(
        'SELECT id FROM model_calls WHERE run_id=$1 AND purpose=$2 AND prompt_version=$3 ORDER BY started_at DESC LIMIT 1',
        [r.runId, r.purpose, r.promptVersion],
      )
    ).rows[0]?.id;
  }
  const request = Buffer.from(JSON.stringify(body)),
    reqRef = await s.put('model/' + id + '/request', request, 'application/json');
  await pool.query(
    `INSERT INTO model_calls(id,purpose,run_id,session_id,generation,prior_call_id,prompt_version,input_hash,requested_model,request_object,status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'started')`,
    [
      id,
      r.purpose,
      r.runId,
      r.sessionId,
      r.generation,
      previous,
      r.promptVersion,
      digest(request),
      model,
      reqRef,
    ],
  );
  let status = 'configuration_failed',
    responseRef = null,
    httpStatus = null,
    actual: string | null = null,
    usage: any = null;
  try {
    const cfg = await provider();
    status = 'outcome_unknown';
    const response = await fetch(cfg.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(150000),
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.key ? { Authorization: 'Bearer ' + cfg.key } : {}),
      },
      body: request.toString(),
    });
    httpStatus = response.status;
    const reader = response.body?.getReader(),
      pieces: Uint8Array[] = [];
    let size = 0;
    if (reader)
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 2 * 1024 * 1024) {
          await reader.cancel();
          throw Error('模型响应超过上限');
        }
        pieces.push(next.value);
      }
    const bytes = Buffer.concat(pieces);
    responseRef = await s.put('model/' + id + '/response', bytes, 'application/json');
    status = 'provider_error';
    if (!response.ok) throw Error('模型服务返回 HTTP ' + httpStatus);
    status = 'invalid_output';
    const reply = JSON.parse(bytes.toString());
    actual = typeof reply.model === 'string' ? reply.model : null;
    usage = reply.usage && typeof reply.usage === 'object' ? reply.usage : null;
    const raw = reply.choices?.[0]?.message?.content;
    if (typeof raw !== 'string') throw Error('模型未返回文本');
    const parsed = JSON.parse(raw),
      value = r.validate ? r.validate(parsed) : parsed;
    await pool.query(
      "UPDATE model_calls SET status='success', response_object=$2,http_status=$3,actual_model=$4,usage=$5,ended_at=now() WHERE id=$1",
      [id, responseRef, httpStatus, actual, usage],
    );
    return { value, model: actual || model, callId: id, usage };
  } catch (e) {
    const message = (e instanceof Error ? e.message : '模型调用未完成').slice(0, 600);
    await pool.query(
      'UPDATE model_calls SET status=$2,error=$3,response_object=$4,http_status=$5,actual_model=$6,usage=$7,ended_at=now() WHERE id=$1',
      [id, status, message, responseRef, httpStatus, actual, usage],
    );
    throw new CallFailed(message, id);
  }
}
export async function checkedCall(r: ModelRequest) {
  let previous: string | undefined = r.priorCallId,
    correction: string | undefined;
  for (let n = 0; n < 3; n++) {
    try {
      return await callModel({
        ...r,
        priorCallId: previous,
        input: correction ? { input: r.input, correction } : r.input,
      });
    } catch (e) {
      if (!(e instanceof CallFailed) || n === 2) throw e;
      const row = await pool.query('SELECT status FROM model_calls WHERE id=$1', [e.callId]);
      if (row.rows[0]?.status !== 'invalid_output') throw e;
      previous = e.callId;
      correction = e.message;
    }
  }
  throw Error('模型输出校验失败');
}
export async function generateCoaching(input: {
  transcript: SourceTranscript;
  question: {
    id?: string;
    title: string;
    body: string;
    rubric?: unknown;
    version?: unknown;
    versionId?: string;
    digest?: string;
  };
  context: ModelContext;
  review?: boolean;
  draft?: any;
}) {
  const { transcript, question, context } = input,
    stage = input.draft ? 'review' : 'assess';
  const provenance = {
    questionId: question.id,
    questionVersionId: question.versionId,
    questionVersion: question.version,
    rubricDigest: question.digest,
    transcriptVersionId: transcript.id,
    scope: transcript.reliability || 'unknown',
    promptVersion: 'coaching.v2.2',
    rubric: question.rubric != null,
  };
  const req = {
    ...context,
    input: {
      question,
      answer: transcript.text,
      scope: provenance.scope,
      ...(input.draft ? { draft: input.draft } : {}),
    },
    instruction: coachingPrompt,
    promptVersion: 'coaching.v2.2/' + stage,
    validate: (raw: any) => coaching(transcript, raw, provenance),
  };
  const result = await checkedCall(req);
  const report = {
    ...(result.value as any),
    provenance: {
      ...provenance,
      model: result.model,
      callId: result.callId,
      previousCallId: input.draft?.provenance?.callId ?? null,
    },
  };
  if (input.review !== false && !input.draft && report.status === 'ready')
    return generateCoaching({
      ...input,
      review: false,
      draft: report,
      context: { ...context, model: result.model },
    });
  return report;
}

export async function recoverInterruptedCalls() {
  // The provider timeout is 150 seconds. A stopped process cannot establish whether
  // an already-sent request ran at the provider. Keep its exact request and null usage.
  await pool.query(`UPDATE model_calls SET status='outcome_unknown',ended_at=now(),
    error='调用进程未保存响应，供应商结果未知' WHERE status='started' AND started_at<now()-interval '5 minutes'`);
}
