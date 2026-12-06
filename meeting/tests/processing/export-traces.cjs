const { readFile, writeFile } = require('node:fs/promises');
const { Pool } = require('pg');
async function run() {
  if (
    process.env.MEETING_ENV !== 'meeting' ||
    new URL(process.env.DATABASE_URL).hostname !== '127.0.0.1'
  )
    throw Error('Requires local meeting environment');
  const dir = 'meeting/evidence/processing',
    cases = {};
  const repeat = process.argv[2] === '--repeat';
  const p = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    for (const mode of repeat ? ['repeat'] : ['single', 'mock']) {
      const { sessionId } = JSON.parse(await readFile(dir + '/' + mode + '-delivery.json', 'utf8'));
      const verified = await p.query(
        'select u.simulated,s.mode from practice_sessions s join users u on u.id=s.account_id where s.id=$1',
        [sessionId],
      );
      if (!verified.rows[0]?.simulated || verified.rows[0].mode !== (repeat ? 'single' : mode))
        throw Error('Source identity is not the declared simulation');
      const calls = (
        await p.query(
          `select id,purpose,generation,prior_call_id as "priorCallId", prompt_version as "promptVersion",input_hash as "inputHash",
       requested_model as "requestedModel",actual_model as "actualModel",started_at as "startedAt",ended_at as "endedAt",status,
       round(extract(epoch from (ended_at-started_at))*1000)::int as "durationMs",http_status as "httpStatus", usage,
       request_object->>'versionId' as "requestObjectVersion",response_object->>'versionId' as "responseObjectVersion"
       from model_calls where session_id=$1 order by started_at`,
          [sessionId],
        )
      ).rows;
      if (repeat) {
        for (const version of ['coaching.v2.2/assess', 'coaching.v2.2/review']) {
          if (!calls.some(c => c.promptVersion === version && c.httpStatus === 200 && c.actualModel && c.usage && c.responseObjectVersion))
            throw Error('Missing completed frozen prompt call: ' + version);
        }
      }
      const stages = (
        await p.query(
          `select p.id as "runId", p.stage,p.status,p.scope_id as "scopeId",p.job_id as "jobId",
       round(extract(epoch from (min(e.created_at) filter(where e.status='running')-p.created_at))*1000)::int as "queueWaitMs",
       round(extract(epoch from (p.updated_at-min(e.created_at) filter(where e.status='running')))*1000)::int as "executionMs"
       from processing_runs p left join processing_events e on e.run_id=p.id where p.session_id=$1 group by p.id order by p.created_at`,
          [sessionId],
        )
      ).rows;
      const media = (
        await p.query(
          'select bucket,version_id as "versionId",sha256,byte_length::int as bytes,duration_ms as "durationMs" from media_assets where session_id=$1',
          [sessionId],
        )
      ).rows[0];
      cases[mode] = { sessionId, media, calls, stages };
    }
    await writeFile(
      dir + (repeat ? '/repeat-model-traces.json' : '/model-and-stage-traces.json'),
      JSON.stringify(
        {
          collectedAt: new Date().toISOString(),
          environment:
            '本机独立会议环境。输入为已标注模拟配音；识别、模型、队列和账本为本次实际运行。用量为供应商原字段。',
          cases,
        },
        null,
        2,
      ) + '\n',
    );
  } finally {
    await p.end();
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
