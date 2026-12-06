import { createHash, randomInt, randomUUID } from 'node:crypto';
import { enqueue, tx } from '../../db/src/index';
import { storage } from '../../storage/src/index';
import { probeBytes } from './media-tools';
import { Actor,Body,Db,accessibleCase,audit,bad,conflict,day,eligibleCase,integer,json,list,managers,missing,one,opt,option,role,teachers,uid,uuid,val } from './staff-base';
const hash=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
export async function batch(c:Db,u:Actor,b:Body){
  role(u,managers);return one(c,`INSERT INTO study_batches(label,happened_on,build,question_scope,conditions,actor_id,simulated)
    VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[val(b.label,'班测名称',200),day(b.date),val(b.build,'版本',180),val(b.questionScope,'题目范围'),val(b.conditions,'试用条件'),u.id,u.simulated||b.simulated===true]);
}
export async function subjectConsent(c:Db,u:Actor,b:Body){
  role(u,managers);
  if(!b.authorized) bad('需先核对参与者的实际授权。');
  const byName=opt(b.username,100);
  const owner=byName?(await one(c,'SELECT id FROM users WHERE username=$1',[byName])).id:null;
  const code=val(b.code,'研究编号',100);
  const row=await one(c,`INSERT INTO consent_records(account_id,subject_code,purpose,version,evidence,actor_id) VALUES($1,$2,'research',$3,$4,$5) RETURNING id`,[owner,code,val(b.version,'授权版本',200),val(b.evidence,'授权材料受控位置'),u.id]);
  await audit(c,u,'research.consent.recorded',row.id);return row;
}
export async function createCase(c:Db,u:Actor,b:Body){
  role(u,managers);const batch=await one(c,'SELECT * FROM study_batches WHERE id=$1',[uuid(b.batchId)]);
  const simu=Boolean(batch.simulated||b.simulated===true);
  const code=val(b.code,'研究编号',100),username=opt(b.username,100);
  const account=username?await one(c,'SELECT id,simulated FROM users WHERE username=$1',[username]):null;
  if(simu&&account&&!account.simulated) bad('真实账号不能作为模拟参与者。');
  const consent=b.consentId?await one(c,"SELECT * FROM consent_records WHERE id=$1 AND purpose='research' AND revoked_at IS NULL",[uuid(b.consentId)]):null;
  if(!simu&&(!consent||(consent.account_id ? consent.account_id!==account?.id : consent.subject_code!==code))) bad('需要该参与者当前有效的研究授权。');
  const row=await one(c,`INSERT INTO research_cases(batch_id,code,account_id,consent_id,device,conditions,held_out,simulated,actor_id,setting)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[batch.id,code,account?.id||null,consent?.id||null,val(b.device,'设备或未记录'),val(b.conditions,'试用方式'),b.heldOut===true,simu,u.id,option(b.setting||'unknown',['independent','class','unknown'],'使用条件')]);
  await audit(c,u,'research.case.created',row.id);return row;
}
export async function studyOverview(c:Db,u:Actor) {
  role(u);
  const cases=await list(c,`SELECT c.id,c.batch_id,c.code,c.simulated,c.device,c.conditions,c.setting,c.held_out,
    b.label,b.happened_on,(SELECT count(*)::int FROM research_answers a WHERE a.case_id=c.id) answers
    FROM research_cases c JOIN study_batches b ON b.id=c.batch_id WHERE ${eligibleCase()} AND
    ($1=ANY(ARRAY['pm','cto','ops']) OR EXISTS (SELECT 1 FROM research_answers a JOIN review_assignments z ON z.version_id=a.version_id WHERE a.case_id=c.id AND z.teacher_id=$2)
    OR EXISTS(SELECT 1 FROM research_runs r JOIN research_answers a ON a.id=r.answer_id JOIN review_assignments z ON z.version_id=r.version_id WHERE a.case_id=c.id AND z.teacher_id=$2))
    ORDER BY c.created_at DESC`,[u.role,u.id]);
  const batches=teachers.includes(u.role)?[]:await list(c,'SELECT * FROM study_batches ORDER BY created_at DESC');
  const scopes=teachers.includes(u.role)?[]:await list(c,"SELECT id,subject_code,version,granted_at FROM consent_records WHERE purpose='research' AND revoked_at IS NULL ORDER BY granted_at DESC");
  const segments=await list(c,`SELECT a.stage,c.simulated,count(*)::int n FROM research_answers a JOIN research_cases c ON c.id=a.case_id WHERE c.id=ANY($1::uuid[]) GROUP BY a.stage,c.simulated`,[cases.map(r=>r.id)]);
  const participants=await list(c,`WITH sample AS(SELECT c.simulated,c.setting,c.id,c.account_id,c.code,
    count(a.id) FILTER(WHERE a.stage='initial') initial,count(a.id) FILTER(WHERE a.stage='repeat') repeat,count(a.id) FILTER(WHERE a.stage='new_question') new_question
    FROM research_cases c LEFT JOIN research_answers a ON a.case_id=c.id WHERE c.id=ANY($1::uuid[]) GROUP BY c.id)
    SELECT simulated,setting,count(DISTINCT coalesce(account_id::text,code))::int AS participants,count(*)::int cases,
    sum(initial)::int initial,sum(repeat)::int repeat,sum(new_question)::int new_question,count(*) FILTER(WHERE initial=0)::int missing_initial,
    count(*) FILTER(WHERE repeat=0)::int missing_repeat,count(*) FILTER(WHERE new_question=0)::int missing_new FROM sample GROUP BY 1,2`,[cases.map(r=>r.id)]);
  return {cases,batches,consents:scopes,segments,participants};
}
export async function caseInfo(c:Db,u:Actor,id:string){
  const item=await accessibleCase(c,u,id);
  const answers=await list(c,`SELECT a.*,v.title,v.question_id,s.start_ms,s.end_ms,s.media_id,EXISTS(SELECT 1 FROM staff_archive_examples z WHERE z.answer_id=a.id) archived FROM research_answers a JOIN question_versions v ON v.id=a.version_id
    LEFT JOIN class_segments s ON s.answer_id=a.id WHERE a.case_id=$1 AND (NOT $2 OR EXISTS(SELECT 1 FROM review_assignments x JOIN question_versions vx ON vx.id=x.version_id WHERE vx.question_id=v.question_id AND x.teacher_id=$3)) ORDER BY a.created_at`,[id,teachers.includes(u.role),u.id]);
  const notes=await list(c,`SELECT o.*,p.username FROM study_observations o JOIN users p ON p.id=o.actor_id WHERE case_id=$1 AND (NOT $3 OR o.answer_id=ANY($4::uuid[])) AND
    (kind<>'teacher_judgment' OR o.actor_id=$2 OR NOT $3 OR EXISTS (SELECT 1 FROM study_observations other WHERE other.case_id=o.case_id AND other.answer_id IS NOT DISTINCT FROM o.answer_id AND other.kind=o.kind AND other.actor_id=$2))
    ORDER BY o.created_at`,[id,u.id,teachers.includes(u.role),answers.map(a=>a.id)]);
  const runs=await list(c,`SELECT r.id,r.answer_id,r.version_id,r.kind,r.state,r.error,r.created_at FROM research_runs r JOIN research_answers a ON a.id=r.answer_id WHERE a.case_id=$1 AND (NOT $2 OR EXISTS(SELECT 1 FROM review_assignments x WHERE x.version_id=r.version_id AND x.teacher_id=$3)) ORDER BY r.created_at DESC`,[id,teachers.includes(u.role),u.id]);
  const media=teachers.includes(u.role)?[]:await list(c,'SELECT m.id,m.sha256,m.byte_length,m.recorded_at,m.origin,m.created_at FROM class_media m JOIN class_media_scopes s ON s.media_id=m.id WHERE s.case_id=$1 ORDER BY m.created_at',[id]);
  await audit(c,u,'research.case.read',id);return {item,answers,observations:notes,runs,media};
}
async function addAnswer(c:Db,u:Actor,id:string,b:Body,source:string) {
  const k=await accessibleCase(c,u,id,true);
  const v=await one(c,'SELECT id,question_id FROM question_versions WHERE id=$1',[uuid(b.versionId)]);
  const stage=option(b.stage,['initial','repeat','new_question','trial'],'样本环节'),parent=uid(b.parentId);
  if(['repeat','new_question'].includes(stage)){
    if(!parent) bad('请关联前一份实际回答。');
    const p=await one(c,'SELECT v.question_id FROM research_answers a JOIN question_versions v ON v.id=a.version_id WHERE a.id=$1 AND a.case_id=$2',[parent,id]);
    if((p.question_id===v.question_id)!==(stage==='repeat'))bad('请核对初答和本次作答所对应的题目。');
  }
  let text:string|null=null, segments:any=[], provenance:string|null=null, reliability:string|null=null, when:string|null=null;
  const attempt=uid(b.attemptId);
  if(source==='app'){
    if(!k.account_id||!attempt)bad('需要对应参与者的真实作答编号。');
    const r=await one(c,`SELECT a.created_at,t.text,t.segments,t.reliability FROM attempts a JOIN session_items i ON a.item_id=i.id
      LEFT JOIN LATERAL (SELECT t.* FROM transcript_versions t WHERE t.attempt_id=a.id ORDER BY t.created_at DESC LIMIT 1) t ON TRUE
      WHERE a.id=$1 AND a.account_id=$2 AND i.version_id=$3`,[attempt,k.account_id,v.id]);
    text=r.text; segments=r.segments||[];provenance='app';reliability=r.reliability;when=r.created_at;
  }
  if(source==='synthetic'){
    if(!k.simulated)bad('模拟脚本只能放入模拟班测个案。');text=val(b.text,'模拟原答');provenance='synthetic';reliability='scripted';
  }
  const answer=await one(c,`INSERT INTO research_answers(case_id,version_id,attempt_id,source,stage,parent_id,recorded_at,text,segments,transcript_source,reliability,actor_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[id,v.id,source==='app'?attempt:null,source,stage,parent,when,text,json(segments),provenance,reliability,u.id]);
  if(text){
    const t=await one(c,`INSERT INTO research_transcripts(answer_id,source,actor_id,text,segments,sha256,engine) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[answer.id,provenance,u.id,text,json(segments),hash(text),json({source:provenance})]);
    await c.query('UPDATE research_answers SET transcript_id=$2 WHERE id=$1',[answer.id,t.id]);answer.transcript_id=t.id;
  }
  return answer;
}
export async function linkAnswer(c:Db,u:Actor,id:string,b:Body){role(u,managers);return addAnswer(c,u,id,b,option(b.source,['synthetic','app'],'样本来源'));}
export async function studyNote(c:Db,u:Actor,id:string,b:Body){
  const k=await accessibleCase(c,u,id,true);
  const kind=option(b.kind,['intervention','learner_words','comparison','outcome','teacher_judgment'],'记录类别');
  if(kind==='teacher_judgment')role(u,teachers);else role(u,managers);
  if(kind==='teacher_judgment'&&(typeof b.sawAi!=='boolean'||!b.answerId||!['answer','ai_report'].includes(b.target)))bad('老师需指明判断对象、样本与是否先看过 AI。');
  const answer=b.answerId?await one(c,'SELECT id,version_id FROM research_answers WHERE id=$1 AND case_id=$2',[uuid(b.answerId),id]):null;
  if(teachers.includes(u.role)&&answer)await one(c,'SELECT id FROM review_assignments WHERE version_id=$1 AND teacher_id=$2',[answer.version_id,u.id]);
  const acceptable=kind==='teacher_judgment'?option(b.acceptable,['acceptable','needs_revision','uncertain'],'可接受程度'):null;
  if(kind==='teacher_judgment'&&typeof b.substantive!=='boolean')bad('请记录是否需要实质修订。');
  return one(c,`INSERT INTO study_observations(case_id,answer_id,kind,details,evidence,saw_ai,target,report_origin,actor_id,acceptable,substantive,condition_label,conclusion_scope)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,[k.id,answer?.id||null,kind,val(b.details,'实际观察'),val(b.evidence,'依据'),typeof b.sawAi==='boolean'?b.sawAi:null,opt(b.target),opt(b.reportOrigin),u.id,acceptable,typeof b.substantive==='boolean'?b.substantive:null,opt(b.condition),opt(b.conclusionScope)]);
}
export async function importRecording(u:Actor,b:Body,file:{buffer:Buffer;mimetype:string}|undefined){
  role(u,managers);
  if(!file?.buffer.length||file.buffer.length>134217728)bad('请上传 128 MiB 以内的录音。');
  const audio=file!, cases=Array.from(new Set(val(b.caseIds,'全部涉及的研究个案',5000).split(',').map(id=>uuid(id.trim()))));
  const recordedAt=val(b.recordedAt,'原始录制时间',60),origin=val(b.origin,'录音来历');
  if(!Number.isFinite(Date.parse(recordedAt)))bad('录制时间无效。');
  const verify=async(c:Db)=>{
    const rows=[];for(const id of cases)rows.push(await accessibleCase(c,u,id,true));
    if(new Set(rows.map(r=>r.batch_id)).size!==1)bad('同一原件所涉个案须属同一批次。');
    if(rows.some(r=>!r.simulated)&&process.env.MEETING_REAL_RESEARCH_ENABLED!=='1')conflict('当前环境尚未启用真人研究录音。');
    return rows[0].batch_id;
  };
  const batchId=await tx(verify),sha=hash(audio.buffer);
  const prior=await tx(async c=>(await list(c,'SELECT id FROM class_media WHERE batch_id=$1 AND sha256=$2',[batchId,sha]))[0]);
  const store=await storage(); const key='class/'+batchId+'/'+sha;
  const duration=prior?null:await probeBytes(audio.buffer);
  const ref=prior?null:(await store.head(key))||await store.put(key,audio.buffer,audio.mimetype||'application/octet-stream');
  if(ref&&hash(await store.get(ref))!==sha)conflict('原音存回后校验不一致。');
  return tx(async c=>{
    await verify(c);
    const media=prior||await one(c,`INSERT INTO class_media(batch_id,object_ref,sha256,byte_length,content_type,recorded_at,origin,actor_id,duration_ms)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(batch_id,sha256) DO UPDATE SET sha256=EXCLUDED.sha256 RETURNING id`,[batchId,json(ref),sha,audio.buffer.length,audio.mimetype,recordedAt,origin,u.id,duration]);
    for(const id of cases)await c.query('INSERT INTO class_media_scopes VALUES($1,$2) ON CONFLICT DO NOTHING',[media.id,id]);
    await audit(c,u,'class.media.imported',media.id,{sha256:sha,caseCount:cases.length});return {id:media.id,sha256:sha,state:'待整理'};
  });
}
export async function classSegment(c:Db,u:Actor,id:string,b:Body){
  role(u,managers);const media=await one(c,'SELECT m.* FROM class_media m JOIN class_media_scopes s ON s.media_id=m.id WHERE m.id=$1 AND m.shared_review_at IS NULL AND s.case_id=$2',[uuid(b.mediaId),uuid(id)]);
  const start=integer(b.startMs,'开始毫秒',0,86400000),end=integer(b.endMs,'结束毫秒',start+1,86400000);
  if(media.duration_ms&&end>media.duration_ms)bad('回答结束位置超出原件时长。');
  const a=await addAnswer(c,u,id,b,'class_recording');
  await c.query('UPDATE research_answers SET recorded_at=$2 WHERE id=$1',[a.id,media.recorded_at]);
  await c.query('INSERT INTO class_segments(answer_id,media_id,start_ms,end_ms) VALUES($1,$2,$3,$4)',[a.id,media.id,start,end]);
  return scheduleStudy(c,u,{answerId:a.id,versionId:a.version_id,kind:'asr'});
}
export async function scheduleStudy(c:Db,u:Actor,b:Body){
  role(u,[...managers,...teachers]);
  const a=await one(c,'SELECT a.*,v.question_id FROM research_answers a JOIN question_versions v ON v.id=a.version_id WHERE a.id=$1',[uuid(b.answerId)]);
  await accessibleCase(c,u,a.case_id,true);
  const version=await one(c,'SELECT id,question_id,digest FROM question_versions WHERE id=$1',[uuid(b.versionId)]);
  if(version.question_id!==a.question_id)bad('试评必须使用同一道题的版本。');
  if(teachers.includes(u.role))await one(c,'SELECT id FROM review_assignments WHERE version_id=$1 AND teacher_id=$2',[version.id,u.id]);
  const kind=option(b.kind,['asr','trial','blind'],'研究任务');
  if(kind==='asr'&&a.source!=='class_recording')bad('原音识别需要已整理的录音时间段。');
  if(kind!=='asr'&&(!a.transcript_id||!a.text))conflict('需要先取得这一份作答的转写。');
  const r=await one(c,`INSERT INTO research_runs(answer_id,version_id,kind,requested_by,transcript_id,question_hash,source_hash,blind_order)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,state,kind`,[a.id,version.id,kind,u.id,a.transcript_id,version.digest,a.text?hash(a.text):null,!!randomInt(2)]);
  await enqueue(c,'research',{runId:r.id});await audit(c,u,'research.queued',r.id,{kind});return r;
}
function blindBody(report:any){
  if(!report)return null;
  const hide=new Set(['provenance','model','schemaVersion','source','rubric','provider','promptVersion','rubricVersion','rubricId','rubricVersionId']);
  return Object.fromEntries(Object.entries(report).filter(([k])=>!hide.has(k)));
}
export async function viewRun(c:Db,u:Actor,id:string) {
  const r=await one(c,`SELECT r.*,a.case_id FROM research_runs r JOIN research_answers a ON a.id=r.answer_id WHERE r.id=$1`,[uuid(id)]);
  await accessibleCase(c,u,r.case_id);
  if(teachers.includes(u.role))await one(c,'SELECT id FROM review_assignments WHERE version_id=$1 AND teacher_id=$2',[r.version_id,u.id]);
  const judgments=await list(c,'SELECT j.*,u.role FROM blind_judgments j JOIN users u ON j.teacher_id=u.id WHERE run_id=$1',[id]);
  const revealed=judgments.some(x=>x.role==='teacher1')&&judgments.some(x=>x.role==='teacher2');
  const base={id:r.id,kind:r.kind,state:r.state,error:r.error,versionId:r.version_id,answerId:r.answer_id};
  if(r.kind!=='blind')return {...base,report:r.rubric_result};
  const reports=r.blind_order?[r.rubric_result,r.independent_result]:[r.independent_result,r.rubric_result];
  return {...base,revealed,choices:{A:blindBody(reports[0]),B:blindBody(reports[1])},own:judgments.find(j=>j.teacher_id===u.id)||null,
    ...(revealed?{mapping:{A:r.blind_order?'含逐题细则':'纯模型',B:r.blind_order?'纯模型':'含逐题细则'},judgments}:{})};
}
export async function blindVote(c:Db,u:Actor,id:string,b:Body){
  role(u,teachers);const r=await viewRun(c,u,id);
  if(r.kind!=='blind'||r.state!=='ready')conflict('请在两份报告均完成后独立判断。');
  if(typeof b.sawAiBefore!=='boolean')bad('请记录是否事先看过本次反馈。');
  const ok=await c.query(`INSERT INTO blind_judgments(run_id,teacher_id,choice,reason,saw_ai_before) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[r.id,u.id,option(b.choice,['A','B','tie'],'选择'),val(b.reason,'判断理由'),b.sawAiBefore]);
  if(!ok.rowCount)conflict('您已提交这次独立判断。');
  return viewRun(c,u,id);
}
export async function reviseTranscript(c:Db,u:Actor,id:string,b:Body){
  const a=await one(c,'SELECT * FROM research_answers WHERE id=$1 FOR UPDATE',[uuid(id)]);await accessibleCase(c,u,a.case_id);
  role(u,[...managers,...teachers]);
  if(teachers.includes(u.role))await one(c,'SELECT id FROM review_assignments WHERE version_id=$1 AND teacher_id=$2',[a.version_id,u.id]);
  const text=val(b.text,'人工修订转写',90000),reason=val(b.reason,'修订理由',3000);
  if(a.transcript_id!==uid(b.parentId))conflict('原稿已变化，请刷新后再修订。');
  const t=await one(c,`INSERT INTO research_transcripts(answer_id,parent_id,source,actor_id,text,segments,sha256,engine)
    VALUES($1,$2,'staff',$3,$4,'[]',$5,$6) RETURNING id`,[id,a.transcript_id,u.id,text,hash(text),json({reason})]);
  await c.query("UPDATE research_answers SET transcript_id=$2,text=$3,segments='[]',transcript_source='staff',reliability='staff_revision' WHERE id=$1",[id,t.id,text]);
  await audit(c,u,'transcript.revised',id,{parent:a.transcript_id,version:t.id});return t;
}
