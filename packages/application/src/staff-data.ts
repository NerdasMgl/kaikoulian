import { tx } from '../../db/src';
import { storage, type ObjectRef } from '../../storage/src';
import { Actor,Body,Db,audit,bad,conflict,json,list,one,option,role,uuid,val } from './staff-base';

export async function personalUses(c:Db,u:Actor) {
  return {consents:await list(c,'SELECT id,purpose,version,granted_at,revoked_at FROM consent_records WHERE account_id=$1 ORDER BY granted_at DESC',[u.id]),
    requests:await list(c,'SELECT id,kind,scope,state,result,created_at,updated_at FROM data_requests WHERE account_id=$1 ORDER BY created_at DESC',[u.id])};
}
export async function changeUse(c:Db,u:Actor,b:Body,forStaff=false) {
  const action=option(b.action,['grant','revoke'],'授权动作');
  if(action==='grant'){
    if(forStaff)bad('外部授权请使用班测授权登记。');
    const purpose=option(b.purpose,['service','research','public_case'],'数据用途');
    const version=val(b.version,'说明版本',150);
    if(b.confirmed!==true)bad('请本人明确确认本项用途。');
    await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[u.id]);
    const current=(await list(c,'SELECT * FROM consent_records WHERE account_id=$1 AND purpose=$2 AND revoked_at IS NULL',[u.id,purpose]))[0];
    if(current?.version===version)return {id:current.id,state:'granted'};
    if(current)await c.query('UPDATE consent_records SET revoked_at=now(),revoked_by=$2 WHERE id=$1',[current.id,u.id]);
    const row=await one(c,"INSERT INTO consent_records(account_id,purpose,version,evidence,actor_id) VALUES($1,$2,$3,'本人在账号内明确选择',$1) RETURNING id",[u.id,purpose,version]);
    await audit(c,u,'consent.granted',row.id,{purpose,version});return {...row,state:'granted'};
  }
  if(forStaff)role(u,['ops','pm']);
  const id=uuid(b.id);
  const row=await one(c,`SELECT * FROM consent_records WHERE id=$1 AND (account_id=$2 OR ($3 AND account_id IS NULL)) FOR UPDATE`,[id,u.id,forStaff]);
  if(!row.revoked_at)await c.query('UPDATE consent_records SET revoked_at=now(),revoked_by=$2 WHERE id=$1',[id,u.id]);
  await audit(c,u,'consent.withdrawn',id);return {id,state:'revoked'};
}
export async function dataRequest(c:Db,u:Actor,b:Body){
  const kind=option(b.kind,['inquiry','delete'],'申请类型'),scope=option(b.scope,['practice_materials','research_copies','all_own_materials'],'处理范围');
  const row=await one(c,'INSERT INTO data_requests(account_id,kind,scope) VALUES($1,$2,$3) RETURNING id,state',[u.id,kind,scope]);
  await audit(c,u,'data.requested',row.id,{kind,scope});return row;
}
export async function dataRequests(c:Db,u:Actor){
  role(u,['ops','cto','pm']);return list(c,'SELECT d.*,u.username FROM data_requests d JOIN users u ON d.account_id=u.id ORDER BY d.created_at DESC');
}
export async function claimRequest(c:Db,u:Actor,id:string){
  role(u,['ops','cto','pm']);const r=await one(c,'SELECT * FROM data_requests WHERE id=$1 FOR UPDATE',[uuid(id)]);
  if(r.handler_id&&r.handler_id!==u.id&&u.role!=='cto')conflict('已有其他处理人。');
  if(!['requested','claimed'].includes(r.state))conflict('申请已经进入执行阶段。');
  await c.query("UPDATE data_requests SET handler_id=$2,state='claimed',updated_at=now() WHERE id=$1",[id,u.id]);await audit(c,u,'data.claimed',id);return {id,state:'claimed'};
}
export async function scopeCounts(c:Db,u:Actor,id:string){
  role(u,['ops','cto','pm']);const r=await one(c,'SELECT * FROM data_requests WHERE id=$1',[uuid(id)]);
  const x=r.account_id;
  const legacy=r.scope==='research_copies'?null:await one(c,'SELECT count(*)::int records FROM active_legacy_attempts a JOIN legacy_devices d USING(device_hash) WHERE d.bound_account_id=$1',[x]);
  return {scope:r.scope,legacy,practice:r.scope!=='research_copies'?await one(c,`SELECT (SELECT count(*) FROM media_assets m JOIN practice_sessions s ON s.id=m.session_id WHERE s.account_id=$1)::int AS media,
    (SELECT count(*) FROM transcript_versions t JOIN attempts a ON a.id=t.attempt_id WHERE a.account_id=$1)::int transcripts,
    (SELECT count(*) FROM reports t JOIN attempts a ON a.id=t.attempt_id WHERE a.account_id=$1)::int reports`,[x]):null,
    research:r.scope!=='practice_materials'?await one(c,`SELECT count(DISTINCT c.id)::int cases,count(DISTINCT a.id)::int answers,count(DISTINCT r.id)::int runs
        FROM research_cases c LEFT JOIN research_answers a ON a.case_id=c.id LEFT JOIN research_runs r ON r.answer_id=a.id WHERE c.account_id=$1`,[x]):null,
    backups:'备份副本须按实际保留配置处理。当前没有异地清除回执。'};
}
async function retainJobs(c:Db,id:string,refs:any[]){
  for(const ref of refs.filter(r=>r?.key&&r?.versionId))await c.query('INSERT INTO data_object_jobs(request_id,object_ref) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,json(ref)]);
}
async function detach(c:Db,u:Actor,id:string,signature:string){
  const r=await one(c,'SELECT * FROM data_requests WHERE id=$1 FOR UPDATE',[uuid(id)]);
  if(r.kind!=='delete'||signature!==r.id)bad('删除需要对应申请号确认。');
  if(!r.handler_id)conflict('请先认领并查看范围。');
  if(['done','shared_review','legacy_review','erasing_objects'].includes(r.state))return;
  await one(c,'SELECT id FROM users WHERE id=$1 FOR UPDATE',[r.account_id]);
  const before=await scopeCounts(c,u,id);let shared=0;
  const cases=(await list(c,'SELECT id FROM research_cases WHERE account_id=$1 FOR UPDATE',[r.account_id])).map(i=>i.id);
  const practice=r.scope!=='research_copies',research=r.scope!=='practice_materials';
  const sessionIds=practice?(await list(c,'SELECT id FROM practice_sessions WHERE account_id=$1 FOR UPDATE',[r.account_id])).map(i=>i.id):[];
  const researchIds=research?(await list(c,'SELECT r.id,r.state FROM research_runs r JOIN research_answers a ON a.id=r.answer_id WHERE a.case_id=ANY($1::uuid[]) FOR UPDATE OF r',[cases])):[];
  if(researchIds.some(x=>['queued','running','retryable_failed'].includes(x.state)))conflict('研究任务仍在处理，结束后可按原申请执行。');
  if((await list(c,"SELECT id FROM credit_reservations WHERE session_id=ANY($1::uuid[]) AND state='held'",[sessionIds])).length)conflict('仍有进行中的作答或处理，请在结束后执行。');
  const calls=await list(c,'SELECT id,request_object,response_object FROM model_calls WHERE session_id=ANY($1::uuid[]) OR run_id=ANY($2::uuid[]) FOR UPDATE',[sessionIds,researchIds.map(x=>x.id)]);
  await retainJobs(c,id,calls.flatMap(r=>[r.request_object,r.response_object]));
  await c.query("UPDATE model_calls SET request_object='{\"redacted\":true}',response_object=NULL,error=NULL WHERE id=ANY($1::uuid[])",[calls.map(x=>x.id)]);
  if(practice){
    const media=await list(c,'SELECT object_ref FROM media_assets WHERE session_id=ANY($1::uuid[]) UNION SELECT object_ref FROM upload_sessions WHERE session_id=ANY($1::uuid[])',[sessionIds]);
    await retainJobs(c,id,media.map(x=>x.object_ref));
    await c.query('DELETE FROM mock_summaries WHERE session_id=ANY($1::uuid[])',[sessionIds]);
    await c.query('DELETE FROM report_review_notes n USING reports r,attempts a WHERE n.report_id=r.id AND r.attempt_id=a.id AND a.account_id=$1',[r.account_id]);
    await c.query('DELETE FROM reports USING attempts a WHERE reports.attempt_id=a.id AND a.account_id=$1',[r.account_id]);
    await c.query('DELETE FROM transcript_versions USING attempts a WHERE transcript_versions.attempt_id=a.id AND a.account_id=$1',[r.account_id]);
    await c.query('DELETE FROM attempt_media USING attempts a WHERE attempt_media.attempt_id=a.id AND a.account_id=$1',[r.account_id]);
    await c.query('DELETE FROM media_assets WHERE session_id=ANY($1::uuid[])',[sessionIds]);
    await c.query('DELETE FROM upload_sessions WHERE session_id=ANY($1::uuid[])',[sessionIds]);
    await c.query("UPDATE processing_runs SET output=NULL,error=NULL WHERE session_id=ANY($1::uuid[])",[sessionIds]);
    await c.query("DELETE FROM command_receipts WHERE session_id=ANY($1::uuid[])",[sessionIds]);
    await c.query("UPDATE attempts SET status='materials_removed' WHERE account_id=$1",[r.account_id]);
    await c.query("UPDATE practice_sessions SET state='materials_removed',generation=generation+1 WHERE id=ANY($1::uuid[])",[sessionIds]);
  }
  if(research){
    const media=await list(c,`SELECT m.id,m.object_ref,EXISTS(SELECT 1 FROM class_media_scopes n WHERE n.media_id=m.id AND NOT n.case_id=ANY($1::uuid[])) shared
      FROM class_media m WHERE EXISTS(SELECT 1 FROM class_media_scopes s WHERE s.media_id=m.id AND s.case_id=ANY($1::uuid[]))`,[cases]);
    const sharedIds=media.filter(r=>r.shared).map(r=>r.id);shared=sharedIds.length;
    await c.query('UPDATE class_media SET shared_review_at=now() WHERE id=ANY($1::uuid[])',[sharedIds]);
    const exclusive=media.filter(r=>!r.shared);
    await retainJobs(c,id,exclusive.map(m=>m.object_ref));
    await c.query('DELETE FROM study_observations WHERE case_id=ANY($1::uuid[])',[cases]);
    await c.query('DELETE FROM research_answers WHERE case_id=ANY($1::uuid[])',[cases]);
    await c.query('DELETE FROM class_media_scopes WHERE case_id=ANY($1::uuid[])',[cases]);
    await c.query('DELETE FROM class_media WHERE id=ANY($1::uuid[])',[exclusive.map(i=>i.id)]);
    await c.query('DELETE FROM research_cases WHERE id=ANY($1::uuid[])',[cases]);
    await c.query("UPDATE consent_records SET revoked_at=now(),revoked_by=$2 WHERE account_id=$1 AND purpose IN('research','public_case') AND revoked_at IS NULL",[r.account_id,u.id]);
  }
  const result={before,sharedMediaAwaitingReview:shared,legacyAwaitingReview:before.legacy?.records||0,backups:'历史备份未同步删除，待对应恢复点过期或专门处理。',preserved:['共享题目及版本','额度及操作凭据']};
  await c.query("UPDATE data_requests SET state='erasing_objects',result=$2,updated_at=now() WHERE id=$1",[id,json(result)]);
  await audit(c,u,'data.detached',id,{scope:r.scope,shared});
}
export async function executeData(u:Actor,id:string,b:Body){
  role(u,['cto']);await tx(c=>detach(c,u,id,b.confirmRequestId));
  const jobs=await tx(c=>list(c,'SELECT * FROM data_object_jobs WHERE request_id=$1 AND done_at IS NULL',[id]));
  if(jobs.length){
    const store=await storage();
    for(const job of jobs){const ref=job.object_ref as ObjectRef;
      try{if(await store.head(ref.key,ref.versionId))await store.remove(ref);
        if(await store.head(ref.key,ref.versionId))throw Error('对象精确版本仍存在');
        await tx(c=>c.query('UPDATE data_object_jobs SET done_at=now(),error=NULL WHERE id=$1',[job.id]));
      }catch{await tx(c=>c.query("UPDATE data_object_jobs SET error='对象删除或核验未完成' WHERE id=$1",[job.id]));}
    }
  }
  return tx(async c=>{
    const remain=await one(c,'SELECT count(*)::int pending FROM data_object_jobs WHERE request_id=$1 AND done_at IS NULL',[id]);
    const row=await one(c,'SELECT result FROM data_requests WHERE id=$1 FOR UPDATE',[id]);
    const state=remain.pending?'erasing_objects':row.result?.sharedMediaAwaitingReview?'shared_review':row.result?.legacyAwaitingReview?'legacy_review':'done';
    await c.query('UPDATE data_requests SET state=$2,updated_at=now() WHERE id=$1',[id,state]);return {id,state,remainingObjects:remain.pending,result:row.result};
  });
}
export async function answerInquiry(c:Db,u:Actor,id:string,b:Body){
  role(u,['ops','cto','pm']);
  const r=await one(c,"SELECT * FROM data_requests WHERE id=$1 AND kind='inquiry' AND handler_id=$2 FOR UPDATE",[uuid(id),u.id]);
  const result={response:val(b.response,'核对结果'),scope:r.scope};
  await c.query("UPDATE data_requests SET state='done',result=$2,updated_at=now() WHERE id=$1",[id,json(result)]);return {id,state:'done',result};
}
