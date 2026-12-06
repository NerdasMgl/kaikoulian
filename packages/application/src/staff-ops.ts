import {retry} from './practice';
import { Actor,Body,Db,accessibleCase,audit,bad,conflict,day,eligibleCase,integer,internal,json,list,managers,one,opt,option,role,teachers,uid,uuid,val } from './staff-base';
import { grantCredits } from './core';
const deskRoles=['pm','ops','cto'];
export async function roster(c:Db,u:Actor){
  role(u);return list(c,"SELECT id,username,role,simulated FROM users WHERE role<>'candidate' ORDER BY role,username");
}
export async function feedback(c:Db,u:Actor,b:Body){
  const attemptId=uid(b.attemptId),reportId=uid(b.reportId),findingId=opt(b.findingId,200);
  let digest=null;
  if(attemptId) {
    const a=await one(c,`SELECT q.digest FROM attempts a JOIN session_items i ON i.id=a.item_id JOIN question_versions q ON q.id=i.version_id WHERE a.id=$1 AND a.account_id=$2`,[attemptId,u.id]);digest=a.digest;
  }
  if(reportId){
    const r=await one(c,'SELECT r.id,r.body FROM reports r JOIN attempts a ON a.id=r.attempt_id WHERE r.id=$1 AND a.id=$2 AND a.account_id=$3',[reportId,attemptId,u.id]);
    if(findingId){
      const entries=[...(r.body.strengths||[]),...(r.body.gaps||[]),...(r.body.actions||[]),...(r.body.findings||[])];
      if(!entries.some((x:any)=>x.id===findingId))bad('点评条目与这份报告不匹配。');
    }
  }else if(findingId)bad('请关联该条点评所在的报告。');
  const message=val(b.message,'反馈内容',5000);
  const f=await one(c,'INSERT INTO candidate_feedback(owner_id,attempt_id,report_id,finding_id,version_digest,message) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,created_at',[u.id,attemptId,reportId,findingId,digest,message]);
  const task=await one(c,`INSERT INTO work_items(kind,title,chapter,owner_role,criteria,feedback_id,report_id,actor_id,simulation)
     VALUES('feedback','考生反馈',11,'ops','处理意见、解决版本及复测结果已记录',$1,$2,$3,$4) RETURNING id`,[f.id,reportId,u.id,u.simulated]);
  return {...f,workId:task.id};
}
export async function workList(c:Db,u:Actor){
  role(u);return list(c,`SELECT w.*,o.username AS owner_name,v.username AS verifier_name FROM work_items w
    LEFT JOIN users o ON o.id=w.owner_id LEFT JOIN users v ON v.id=w.verifier_id
    WHERE ($1=ANY(ARRAY['pm','cto','ops']) OR w.owner_id=$2 OR w.verifier_id=$2 OR w.owner_role=$1) ORDER BY w.updated_at DESC`,[u.role,u.id]);
}
export async function workDetail(c:Db,u:Actor,id:string,lock=false){
  role(u);
  const w=await one(c,`SELECT * FROM work_items WHERE id=$1 AND ($2=ANY(ARRAY['pm','cto','ops']) OR owner_id=$3 OR verifier_id=$3 OR owner_role=$2) ${lock?'FOR UPDATE':''}`,[uuid(id),u.role,u.id]);
  const notes=await list(c,'SELECT n.action,n.message,p.username,n.created_at FROM work_notes n JOIN users p ON p.id=n.actor_id WHERE n.item_id=$1 ORDER BY n.id',[id]);
  const f=w.feedback_id?await one(c,'SELECT id,message,attempt_id,report_id,finding_id,version_digest FROM candidate_feedback WHERE id=$1',[w.feedback_id]):null;
  const related=await list(c,'SELECT id,title,state FROM work_items WHERE parent_work_id=$1 OR id=$2 ORDER BY created_at',[id,w.parent_work_id]);
  const corrections=await list(c,`SELECT n.id,n.report_id,n.core_finding,n.original_text,n.replacement,n.reason,n.prior_id,n.created_at,u.username FROM report_review_notes n JOIN users u ON u.id=n.actor_id WHERE n.work_id=$1 ORDER BY n.created_at`,[id]);
  return {item:w,notes,feedback:f,related,corrections};
}
async function staffMember(c:Db,id:unknown){
  if(!id)return null;
  return one(c,"SELECT id,role,username FROM users WHERE id=$1 AND role<>'candidate'",[uuid(id)]);
}
export async function createWork(c:Db,u:Actor,b:Body){
  role(u,deskRoles);
  const owner=await staffMember(c,b.ownerId),verifier=await staffMember(c,b.verifierId);
  const ownerRole=owner?.role||option(b.ownerRole||'ops',internal,'主责角色');
  const w=await one(c,`INSERT INTO work_items(kind,title,chapter,owner_role,owner_id,verifier_id,collaborators,criteria,reproduction,
    impact,platform,evidence,blocker,next_check,question_id,answer_id,report_id,actor_id,simulation)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,[
      option(b.kind,['issue','task','launch'],'类型'),val(b.title,'标题',300),integer(b.chapter,'章节',1,11),ownerRole,owner?.id,verifier?.id,opt(b.collaborators)||'',
      val(b.criteria,'验收条件'),opt(b.reproduction),opt(b.impact),opt(b.platform),opt(b.evidence),opt(b.blocker),b.nextCheck?day(b.nextCheck):null,opt(b.questionId,140),uid(b.answerId),uid(b.reportId),u.id,u.simulated||b.simulated===true]);
  if(b.parentWorkId){const parent=await workDetail(c,u,uuid(b.parentWorkId));await c.query('UPDATE work_items SET parent_work_id=$2 WHERE id=$1',[w.id,parent.item.id]);}
  await audit(c,u,'work.created',w.id);return w;
}
export async function workAction(c:Db,u:Actor,id:string,b:Body){
  const {item}=await workDetail(c,u,id,true);
  const perform=option(b.action,['claim','assign','classify','progress','comment','verify','close','reopen'],'操作'),description=val(b.message,'处理记录',5000);
  if(item.state==='closed'&&perform!=='reopen')conflict('事项已关闭，可重新打开后补充。');
  if(perform==='classify'){
    role(u,deskRoles);
    await c.query('UPDATE work_items SET category=$2,severity=$3 WHERE id=$1',[id,option(b.category,['product','technical','teaching','operations','privacy'],'问题类别'),option(b.severity,['normal','major','critical'],'严重程度')]);
  }
  if(perform==='claim'){
    if(item.owner_id&&item.owner_id!==u.id)conflict('已有其他负责人，请通过指派改派。');
    if(!deskRoles.includes(u.role)&&u.role!==item.owner_role)bad('此事项分给其他角色。');
    await c.query("UPDATE work_items SET owner_id=$2,owner_role=$3,state='claimed' WHERE id=$1",[id,u.id,u.role]);
  }
  if(perform==='assign'){
    role(u,deskRoles);const owner=await staffMember(c,b.ownerId),verifier=await staffMember(c,b.verifierId);
    if(!owner)bad('请选择实际负责人。');
    await c.query("UPDATE work_items SET owner_id=$2,owner_role=$3,verifier_id=coalesce($4,verifier_id),state='claimed' WHERE id=$1",[id,owner!.id,owner!.role,verifier?.id]);
  }
  if(perform==='progress'){
    if(!item.owner_id)conflict('请先认领或指定负责人。');
    if(item.owner_id!==u.id&&!deskRoles.includes(u.role))bad('请由负责人更新进度。');
    await c.query("UPDATE work_items SET state='in_progress',blocker=$2,next_check=coalesce($3,next_check),fix_version=coalesce($4,fix_version) WHERE id=$1",[id,opt(b.blocker),b.nextCheck?day(b.nextCheck):null,opt(b.fixVersion,200)]);
  }
  if(perform==='verify'){
    if(!item.owner_id)conflict('事项还没有负责人。');
    if(item.verifier_id?item.verifier_id!==u.id:!deskRoles.includes(u.role))bad('请由指定验收人登记。');
    await c.query("UPDATE work_items SET state='verified',fix_version=$2,verification=$3,verifier_id=$4 WHERE id=$1",[id,val(b.fixVersion,'解决版本',200),val(b.verification,'实际复核结果'),u.id]);
  }
  if(perform==='close'){
    if(item.state!=='verified'||!item.fix_version||!item.verification)conflict('请先填写解决版本与复核结果。');
    if(item.verifier_id!==u.id&&!deskRoles.includes(u.role))bad('需要验收人或管理岗位关闭。');
    await c.query("UPDATE work_items SET state='closed' WHERE id=$1",[id]);
  }
  if(perform==='reopen'){
    role(u,deskRoles);await c.query("UPDATE work_items SET state='open',verification=NULL WHERE id=$1",[id]);
  }
  await c.query('UPDATE work_items SET updated_at=now() WHERE id=$1',[id]);
  await c.query('INSERT INTO work_notes(item_id,actor_id,action,message) VALUES($1,$2,$3,$4)',[id,u.id,perform,description]);
  return workDetail(c,u,id);
}
export async function decision(c:Db,u:Actor,b:Body){
  role(u,['pm','cto']);return one(c,`INSERT INTO decisions(issue,conclusion,basis,impact,version,revisit,work_id,actor_id,actor_role,simulated)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[val(b.issue,'议题'),val(b.conclusion,'结论'),val(b.basis,'依据'),val(b.impact,'影响范围'),val(b.version,'适用版本'),val(b.revisit,'复查条件'),uid(b.workId),u.id,u.role,u.simulated||b.simulated===true]);
}
const recipientPageSize = 25;

export async function creditRecipients(c:Db,u:Actor,query:unknown,page:unknown) {
  role(u,managers);
  const term=(opt(query,100)||'').normalize('NFKC');
  const offset=(integer(page??1,'页码',1,1000000)-1)*recipientPageSize;
  const rows=await list(c,`SELECT id,username,simulated,created_at FROM users
    WHERE role='candidate' AND ($1='' OR strpos(username,lower($1))>0)
    ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`,[term,recipientPageSize+1,offset]);
  return {items:rows.slice(0,recipientPageSize),hasMore:rows.length>recipientPageSize};
}

export async function grantBatch(c:Db,u:Actor,b:Body) {
  role(u,managers);
  if (!Array.isArray(b.accountIds) || b.accountIds.length<1 || b.accountIds.length>100)
    bad('每次请选择 1 至 100 位考生。');
  const ids=[...new Set<string>(b.accountIds.map((id:unknown)=>uuid(id,'考生账号编号').toLowerCase()))].sort();
  const amount=integer(b.amount,'每人发放次数',1,10000),reason=val(b.reason,'赠送原因',500);
  const requestId=uuid(b.requestId,'本次发放编号');
  const write=await c.query(`INSERT INTO credit_grant_batches(id,actor_id,account_ids,amount,reason)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING`,[requestId,u.id,ids,amount,reason]);
  if (!write.rowCount) {
    const prior=await c.query(`SELECT 1 FROM credit_grant_batches WHERE id=$1 AND actor_id=$2
      AND account_ids=$3::uuid[] AND amount=$4 AND reason=$5`,[requestId,u.id,ids,amount,reason]);
    if (!prior.rowCount) conflict('这个发放编号已用于其他内容。');
    return {count:ids.length,amount,total:ids.length*amount};
  }
  const recipients=await list(c,`SELECT id FROM users WHERE role='candidate'
    AND id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`,[ids]);
  if (recipients.length!==ids.length) bad('有选中的考生账号已不可用。请刷新名单后重新选择。');
  for(const {id} of recipients) await grantCredits(c,u.id,id,amount,'batch:'+requestId,reason);
  await audit(c,u,'finance.test_credit_batch',requestId,{count:ids.length,amount});
  return {count:ids.length,amount,total:ids.length*amount};
}

export async function finance(c:Db,u:Actor) {
  role(u,deskRoles);
  const expenses=await list(c,'SELECT * FROM expense_entries ORDER BY occurred DESC,created_at DESC');
  const time=await list(c,'SELECT t.*,w.title AS task FROM time_entries t JOIN work_items w ON t.work_id=w.id ORDER BY t.occurred DESC,t.created_at DESC');
  const ledger=await list(c,'SELECT l.id,l.amount,l.kind,l.reason,l.reference,p.username,l.created_at FROM credit_ledger l JOIN users p ON p.id=l.account_id ORDER BY l.created_at DESC LIMIT 150');
  const products=await list(c,'SELECT * FROM product_drafts ORDER BY created_at DESC');
  const costs=await list(c,'SELECT basis,simulated,currency,sum(amount) AS amount,count(*)::int AS entries FROM expense_entries GROUP BY basis,simulated,currency');
  return {expenses,time,ledger,products,costs,payment:{state:'unconfigured',message:'支付渠道尚未配置。'}};
}
export async function accounting(c:Db,u:Actor,kind:string,b:Body){
  role(u,deskRoles);
  const simu=u.simulated||b.simulated===true;
  if(kind==='grant'){
    role(u,managers);
    const owner=await one(c,'SELECT id FROM users WHERE username=$1',[val(b.username,'账号',100)]);
    await grantCredits(c,u.id,owner.id,integer(b.amount,'赠送次数',1,10000),uuid(b.requestId),val(b.reason,'赠送原因'));
    return {state:'recorded',kind:'test_grant'};
  }
  if(kind==='expense'){
    const amount=String(b.amount??'');if(!/^\d{1,10}(\.\d{1,4})?$/.test(amount))bad('请输入实际金额或已记录的估算金额。');
    const basis=option(b.basis,['actual','estimate'],'口径');if(basis==='actual'&&!opt(b.proof))bad('实际支出需要凭据引用。');
    const currency=val(b.currency,'币种',3).toUpperCase();if(!/^[A-Z]{3}$/.test(currency))bad('币种请使用三位代码。');
    return one(c,`INSERT INTO expense_entries(occurred,item,amount,currency,basis,proof,environment,purpose,actor_id,simulated)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[day(b.date),val(b.item,'项目'),amount,currency,basis,opt(b.proof),val(b.environment,'环境'),val(b.purpose,'用途'),u.id,simu]);
  }
  if(kind==='time'){
    const hours=Number(b.hours);if(!Number.isFinite(hours)||hours<=0||hours>24)bad('请填写 0 至 24 小时内的实际时长。');
    return one(c,`INSERT INTO time_entries(occurred,role,work_id,hours,activity,answer_id,actor_id,simulated) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[day(b.date),u.role,uuid(b.workId),hours,option(b.activity,['建设','日常处理'],'工时类型'),uid(b.answerId),u.id,simu]);
  }
  if(kind==='product'){role(u,managers);return one(c,'INSERT INTO product_drafts(title,intended_use,price_note,actor_id) VALUES($1,$2,$3,$4) RETURNING *',[val(b.title,'商品名'),val(b.intendedUse,'使用场景'),opt(b.priceNote),u.id]);}
  bad('不支持的经营记录。');
}
export async function runtime(c:Db,u:Actor){
  role(u,['cto','pm','ops']);const technical=u.role==='cto';
  const stages=await list(c,`SELECT r.stage,r.status,count(*)::int AS count, d.platform,s.rule_version,
    CASE WHEN m.duration_ms IS NULL THEN 'unknown' WHEN m.duration_ms>=600000 THEN '600s+' WHEN m.duration_ms>=60000 THEN '60–600s' ELSE '<60s' END AS audio_range,
    avg(extract(epoch FROM r.updated_at-r.created_at)) FILTER(WHERE r.status IN('ready','done','failed','final_failed')) AS elapsed_seconds
    FROM processing_runs r JOIN practice_sessions s ON s.id=r.session_id JOIN devices d ON d.id=s.device_id LEFT JOIN media_assets m ON m.session_id=s.id WHERE s.meeting_archived_at IS NULL GROUP BY 1,2,4,5,6 ORDER BY 1,2`);
  const calls=await list(c,'SELECT id,purpose,prompt_version,requested_model,actual_model,status,http_status,usage,started_at,ended_at,prior_call_id FROM model_calls ORDER BY started_at DESC LIMIT 150');
  const sessions=await list(c,'SELECT id,mode,state,rule_version,generation,started_at,(SELECT count(*)::int FROM attempts a WHERE a.session_id=s.id) attempts FROM practice_sessions s WHERE s.meeting_archived_at IS NULL ORDER BY started_at DESC LIMIT 120');
  const events=technical?await list(c,'SELECT session_id,stage,status,detail,created_at FROM processing_events ORDER BY id DESC LIMIT 150'):[];
  const research=await list(c,`SELECT c.simulated,count(DISTINCT c.id)::int cases,count(DISTINCT r.assignment_id)::int reviews FROM research_cases c
    LEFT JOIN research_answers a ON a.case_id=c.id LEFT JOIN research_runs u ON u.answer_id=a.id LEFT JOIN review_decisions r ON r.run_id=u.id
    WHERE ${eligibleCase()} GROUP BY c.simulated`);
  const queue=await list(c,"SELECT state,count(*)::int n FROM pgboss.job WHERE name='meeting-process' GROUP BY state");
  const recovery=await list(c,'SELECT created_at,schema_version,object_count,manifest_digest FROM recovery_manifests ORDER BY created_at DESC LIMIT 10');
  const accepted=await list(c,'SELECT status,count(*)::int n FROM upload_sessions GROUP BY status');
  const faults=await list(c,'SELECT l.label,l.recorded_day,l.duration_seconds,l.media_confirmed,l.transcript_stage,l.description,l.origin,w.work_id FROM legacy_anomalies l LEFT JOIN legacy_issue_work w ON w.label=l.label ORDER BY l.label');
  const channel=await list(c,`SELECT u.simulated,coalesce(a.source,'unknown') source,count(*) FILTER(WHERE s.parent_attempt_id IS NULL)::int initial,count(*) FILTER(WHERE s.parent_attempt_id IS NOT NULL)::int repeat
    FROM attempts a JOIN practice_sessions s ON s.id=a.session_id JOIN users u ON u.id=a.account_id WHERE s.meeting_archived_at IS NULL GROUP BY 1,2`);
  const quality=await list(c,`SELECT d.simulated,d.decision,count(*)::int decisions,count(DISTINCT r.answer_id)::int reviewed_answers FROM review_decisions d
    JOIN research_runs r ON r.id=d.run_id GROUP BY d.simulated,d.decision`);
  const severity=await list(c,'SELECT severity,category,state,simulation,count(*)::int count FROM work_items WHERE severity IS NOT NULL GROUP BY 1,2,3,4');
  return {stages,calls,sessions,events,research,queue,recovery,accepted,faults,channel,quality,severity,environment:process.env.MEETING_ENV};
}
export async function runtimeSession(c:Db,u:Actor,id:string) {
  role(u,deskRoles);
  const session=await one(c,`SELECT id,mode,state,rule_version,generation,started_at,
    (SELECT count(*)::int FROM attempts a WHERE a.session_id=s.id) attempts
    FROM practice_sessions s WHERE id=$1 AND s.meeting_archived_at IS NULL`,[uuid(id)]);
  const events=await list(c,`SELECT id,stage,status,created_at,${u.role==='cto'?'detail':'NULL AS detail'}
    FROM processing_events WHERE session_id=$1 ORDER BY id`,[id]);
  const recording=await list(c,`SELECT id,kind,position_ms,at FROM recording_boundaries
    WHERE session_id=$1 ORDER BY at,position_ms,id`,[id]);
  return {session,events,recording};
}

export async function exportTable(c:Db,u:Actor,kind:string){
  role(u,deskRoles);
  if(kind==='tasks')return workList(c,u);
  if(kind==='decisions')return list(c,'SELECT * FROM decisions ORDER BY created_at');
  if(kind==='expenses'||kind==='time')return (await finance(c,u))[kind];
  if(kind==='calls')return (await runtime(c,u)).calls;
  bad('没有该导出项。');
}

export async function technicalRetry(c:Db,u:Actor,id:string,b:Body) {
  role(u,['cto']);const s=await one(c,'SELECT * FROM practice_sessions WHERE id=$1 FOR UPDATE',[uuid(id)]);
  const reason=val(b.reason,'技术重试理由');
  if(b.confirmSessionId!==s.id)bad('请核对要重新处理的场次编号。');
  await retry(c,s);await audit(c,u,'practice.staff.technical_retry',s.id,{reason});
  return {id:s.id,state:'requeued'};
}

export async function reportNote(c:Db,u:Actor,id:string,b:Body){
  role(u,['pm',...teachers]);const w=await workDetail(c,u,id,true);
  if(!w.feedback?.report_id)bad('这条反馈没有关联报告。');
  const report=await one(c,'SELECT body FROM reports WHERE id=$1',[w.feedback.report_id]);
  const key=w.feedback.finding_id||null;
  const sections=[...(report.body.strengths||[]),...(report.body.gaps||[]),...(report.body.actions||[])];
  const finding=sections.find((r:any)=>r.id===key);
  const text=key?finding?.detail||finding?.text||finding?.why:report.body.overall;
  if(!text)bad('无法定位报告的原始内容。');
  const notes=w.corrections,prior=notes[notes.length-1]?.id||null;
  if((b.priorId||null)!==prior)conflict('已经有更新，请核对最新修订。');
  const saved=await one(c,'INSERT INTO report_review_notes(work_id,report_id,core_finding,prior_id,original_text,replacement,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',[w.item.id,w.feedback.report_id,key,prior,text,val(b.replacement,'人工修订建议'),val(b.reason,'修改理由'),u.id]);
  await audit(c,u,'feedback.report_human_revision',saved.id);return saved;
}
