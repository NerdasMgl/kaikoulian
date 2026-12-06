import {prepareRubric} from './staff-rubric';
import { createHash } from 'node:crypto';
import { tx } from '../../db/src/index';
import { storage } from '../../storage/src/index';
import { generateCoaching } from './model';
import { transcribeBytes } from './media-tools';
import { Db,eligibleCase,json,one,uuid } from './staff-base';

export async function prepareResearch(payload:{runId:string,rubricProposal?:boolean}):Promise<(c:Db)=>Promise<void>> {
  if(payload.rubricProposal)return prepareRubric(payload);
  const run=await tx(async c=>{
    const r=await one(c,`SELECT r.*,a.case_id,a.transcript_id AS current_transcript_id,t.text,t.segments,a.reliability,v.question_id,v.title,v.body,v.rubric,v.version,
      m.object_ref,m.shared_review_at,m.sha256,s.start_ms,s.end_ms FROM research_runs r JOIN research_answers a ON a.id=r.answer_id
      JOIN research_cases c ON c.id=a.case_id JOIN question_versions v ON v.id=r.version_id AND v.digest=r.question_hash
      LEFT JOIN research_transcripts t ON t.id=r.transcript_id LEFT JOIN class_segments s ON s.answer_id=a.id
      LEFT JOIN class_media m ON m.id=s.media_id WHERE r.id=$1 AND ${eligibleCase()} FOR UPDATE OF r`,[uuid(payload.runId)]);
    if(r.state!=='ready')await c.query("UPDATE research_runs SET state='running',error=NULL,updated_at=now() WHERE id=$1",[r.id]);
    return r;
  });
  if(run.state==='ready')return async()=>{};
  const eligible=async(c:Db)=>{
    const r=await one(c,`SELECT r.state FROM research_runs r JOIN research_answers a ON a.id=r.answer_id JOIN research_cases c ON c.id=a.case_id WHERE r.id=$1 AND ${eligibleCase()} FOR UPDATE OF r,c`,[run.id]);
    return r.state!=='ready';
  };
  if(run.kind==='asr') {
    if(!run.object_ref||run.shared_review_at)throw Error('班测原音缺失或仍待本人删除范围核对');
    const bytes=await (await storage()).get(run.object_ref);
    if(createHash('sha256').update(bytes).digest('hex')!==run.sha256)throw Error('原音哈希不匹配');
    const asr=await transcribeBytes(bytes,[{itemId:run.answer_id,startMs:run.start_ms,endMs:run.end_ms}]);
    const item=asr.items.find(i=>i.itemId===run.answer_id);
    if(!item?.text?.trim())throw Error('此区间未取得可用转写');
    return async c=>{
      if(!await eligible(c))return;
      const a=await one(c,'SELECT transcript_id FROM research_answers WHERE id=$1 FOR UPDATE',[run.answer_id]);
      const t=await one(c,`INSERT INTO research_transcripts(answer_id,parent_id,source,text,segments,sha256,engine)
        VALUES($1,$2,'asr',$3,$4,$5,$6) RETURNING id`,[run.answer_id,run.current_transcript_id,item.text,json(item.segments),createHash('sha256').update(item.text).digest('hex'),json(asr.engine)]);
      if(a.transcript_id===run.current_transcript_id)await c.query("UPDATE research_answers SET transcript_id=$2,text=$3,segments=$4,transcript_source='asr',reliability='asr_unconfirmed' WHERE id=$1",[run.answer_id,t.id,item.text,json(item.segments)]);
      await c.query("UPDATE research_runs SET state='ready',transcript_id=$2,updated_at=now() WHERE id=$1",[run.id,t.id]);
    };
  }
  if(!run.text||!run.transcript_id)throw Error('试评缺少固定版本的转写');
  const transcript={id:run.transcript_id,text:run.text,segments:run.segments||[],reliability:run.reliability};
  const question={id:run.question_id,versionId:run.version_id,digest:run.question_hash,title:run.title,body:run.body,version:run.version,rubric:run.rubric};
  const result=await generateCoaching({question,transcript,context:{purpose:'research_'+run.kind,runId:run.id}});
  let comparison:any=null;
  if(run.kind==='blind') {
    await tx(eligible);
    const {rubric:omittedRubric,...comparisonQuestion}=question;
    comparison=await generateCoaching({question:comparisonQuestion,transcript,context:{purpose:'research_blind_no_rubric',runId:run.id,model:(result as any).provenance?.model}});
  }
  return async c=>{
    if(!await eligible(c))return;
    await c.query("UPDATE research_runs SET state='ready',rubric_result=$2,independent_result=$3,error=NULL,updated_at=now() WHERE id=$1",[run.id,json(result),comparison?json(comparison):null]);
  };
}
export async function failResearch(c:Db,payload:{runId:string,rubricProposal?:boolean},message:string,terminal:boolean){
  if(payload.rubricProposal){await c.query("UPDATE rubric_proposals SET state=$2,error=$3 WHERE id=$1 AND state<>'ready'",[payload.runId,terminal?'failed':'retryable_failed',message.slice(0,500)]);return;}
  await c.query("UPDATE research_runs SET state=$2,error=$3,updated_at=now() WHERE id=$1 AND state<>'ready'",[payload.runId,terminal?'failed':'retryable_failed',message.slice(0,500)]);
}
