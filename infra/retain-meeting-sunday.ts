import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pool, tx } from '../packages/db/src';
import { release } from '../packages/application/src/core';
import { storage } from '../packages/storage/src';

const questionId = 'xj0901';
const audioHash = 'fa4b3fda61405d0d652028ec765a5347d32916c7a0ed7e63c4dd8f0cdcb739cb';
const stemHash = '0dd428e1a37da1b1e14d9e7c6bc171d027690323ef0c50c563fae9f802378e85';
const notebookHash = 'd214156e0267d21ee3d45543ed9d948380188bc3aa0d2c77c57a3cf4898b1e2f';
const hash = (input: string | Buffer) => createHash('sha256').update(input).digest('hex');

async function main() {
  const [folder, directive] = process.argv.slice(2);
  if (process.env.MEETING_ENV !== 'meeting' || !folder || !path.isAbsolute(folder) || directive !== '--archive')
    throw Error('Use the independent meeting environment and a verified private staging directory');
  const [file, audio] = await Promise.all([
    readFile(path.join(folder, 'sunday-case.json')),
    readFile(path.join(folder, 'sunday-candidate01.m4a')),
  ]);
  if (hash(audio) !== audioHash || hash(file) !== notebookHash || audio.length !== 2393059)
    throw Error('Candidate example hash or size differs from the audited source');
  const entry = JSON.parse(file.toString());
  if (entry.questionId !== questionId || entry.audioSha256 !== audioHash || entry.stemSha256 !== stemHash ||
      entry.answer?.clip !== 'sunday-candidate01' || entry.answer.kind !== 'recorded')
    throw Error('Question and answer provenance do not match');

  const segments = entry.answer.segments.map((row: {text:string;start:number;end:number}) => ({
    text: row.text, startMs: Math.round(row.start * 1000), endMs: Math.round(row.end * 1000),
  }));
  const text = segments.map((row: {text:string}) => row.text).join('');
  if (segments.length !== 9 || hash(text) !== '5a23a4af4ef52b6aac32bcd0d1a8c92cd299ce2e2c8c277102f6c9971baf9695')
    throw Error('Timed transcript differs from the audited source');
  const report = {
    overall: '这份原答曾用两版评分细则试评。',
    findings: entry.answer.versions.flatMap((version: {label:string;findings:{text:string}[]}) =>
      version.findings.map((finding,index) => ({title: version.label + ' · 第 ' + (index+1) + ' 条', detail:finding.text}))),
  };
  const existing = await pool.query('SELECT 1 FROM question_reference_submissions WHERE sha256=$1',[audioHash]);
  if (existing.rowCount) {
    console.log(JSON.stringify({ alreadyArchived: true, questionId }));
    return;
  }
  const asset = await (await storage()).put('meeting-reference/' + audioHash, audio, 'audio/mp4');
  const receipt = await tx(async c => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('retain-meeting-sunday-20261206'))");
    if ((await c.query('SELECT 1 FROM question_reference_submissions WHERE sha256=$1',[audioHash])).rowCount)
      return { alreadyArchived: true, questionId };
    const current = (await c.query(`SELECT v.body,cat.state FROM question_catalog cat
      JOIN question_versions v ON v.id=cat.current_version_id WHERE cat.question_id=$1 FOR UPDATE OF cat`,[questionId])).rows[0];
    if (!current || hash(current.body) !== stemHash || !['published','trial'].includes(current.state))
      throw Error('Retained question is not the published Sunday version');
    await c.query('LOCK TABLE practice_sessions IN SHARE ROW EXCLUSIVE MODE');
    const busy = (await c.query(`SELECT EXISTS(SELECT 1 FROM practice_sessions WHERE meeting_archived_at IS NULL
      AND ((state='running' AND last_seen_at>now()-interval '30 seconds' AND deadline_at>now())
      OR (state='awaiting_upload' AND upload_until>now()))) AS capturing,
      EXISTS(SELECT 1 FROM pgboss.job WHERE name='meeting-process' AND state::text IN ('created','active','retry')) AS processing`)).rows[0];
    if (busy.capturing || busy.processing) throw Error('Wait until in-flight submissions have finished');
    const retained = await c.query(`INSERT INTO question_reference_submissions
      (question_id,candidate,recorded_at,duration_ms,object_ref,sha256,content_type,transcript,report,provenance)
      VALUES($1,'考生 01','2026-11-25T14:12:53Z',146856,$2,$3,'audio/mp4',$4,$5,$6) RETURNING id`,
      [questionId, JSON.stringify(asset), audioHash, JSON.stringify({text,segments,source:'asr_unconfirmed'}), JSON.stringify(report),
        JSON.stringify({origin:'legacy_live_workbench',sourceAnswer:7,sourceQuestion:5,scope:'internal_review',consent:'unverified',notebookHash})]);
    const date = (await c.query('SELECT now() AS marked')).rows[0].marked as Date;
    const sessions = await c.query(`UPDATE practice_sessions SET meeting_archived_at=$1
      WHERE meeting_archived_at IS NULL RETURNING id`,[date]);
    for (const reservation of (await c.query(`SELECT r.session_id,r.generation FROM credit_reservations r
      JOIN practice_sessions s ON s.id=r.session_id WHERE s.meeting_archived_at=$1 AND r.state='held'`,[date])).rows) {
      await release(c, reservation.session_id, reservation.generation, '会议数据归档');
    }
    const questions = await c.query(`UPDATE questions SET meeting_archived_at=$1
      WHERE meeting_archived_at IS NULL AND id<>$2`,[date,questionId]);
    const legacy = await c.query('UPDATE legacy_attempts SET meeting_archived_at=$1 WHERE meeting_archived_at IS NULL',[date]);
    return { questionId, marksAt: date.toISOString(), referenceId: retained.rows[0].id,
      archivedSessions: sessions.rowCount, archivedQuestions: questions.rowCount, archivedLegacy: legacy.rowCount, durationMs:146856 };
  });
  console.log(JSON.stringify(receipt, null, 2));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>pool.end());
