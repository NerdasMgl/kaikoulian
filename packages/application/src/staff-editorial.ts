import { createHash } from 'node:crypto';
import { Actor,Body,Db,audit,bad,conflict,eligibleCase,internal,json,list,managers,meeting,missing,newId,one,opt,option,role,teachers,uuid,val } from './staff-base';
export async function drafts(c:Db,u:Actor) {
  role(u);
  return list(c,`SELECT q.id AS question_id,v.id AS version_id,v.version,v.title,v.category,v.digest,
    coalesce(ec.state,'draft') state,d.origin,v.created_at,
    (SELECT count(*)::int FROM review_assignments a WHERE a.version_id=v.id) assigned,
    (SELECT count(*)::int FROM review_assignments a JOIN review_decisions j ON j.assignment_id=a.id WHERE a.version_id=v.id) judged
    FROM questions q JOIN LATERAL (SELECT v.* FROM question_versions v WHERE v.question_id=q.id ORDER BY version DESC LIMIT 1) v ON TRUE
    LEFT JOIN editorial_drafts d ON d.question_id=q.id LEFT JOIN question_catalog ec ON ec.question_id=q.id
    WHERE q.meeting_archived_at IS NULL AND ($1=ANY(ARRAY['pm','cto','ops']) OR EXISTS (SELECT 1 FROM review_assignments a WHERE a.version_id=v.id AND a.teacher_id=$2))
    ORDER BY v.created_at DESC`,[u.role,u.id]);
}
async function accessVersion(c:Db,u:Actor,id:string) {
  role(u);
  return one(c,`SELECT v.* FROM question_versions v JOIN questions q ON q.id=v.question_id WHERE v.id=$1 AND q.meeting_archived_at IS NULL AND ($2=ANY(ARRAY['pm','cto','ops']) OR EXISTS(SELECT 1 FROM review_assignments a WHERE a.version_id=v.id AND a.teacher_id=$3))`,[uuid(id),u.role,u.id]);
}
export async function editorialDetail(c:Db,u:Actor,id:string) {
  const version=await accessVersion(c,u,id);
  const assigned=await list(c,`SELECT a.teacher_id,a.seat,p.username,j.decision,j.reason,j.created_at,j.simulated,j.run_id
    FROM review_assignments a JOIN users p ON p.id=a.teacher_id LEFT JOIN review_decisions j ON j.assignment_id=a.id WHERE a.version_id=$1 ORDER BY a.seat`,[id]);
  const reveal=assigned.length===2&&assigned.every(x=>x.decision);
  const judgments=assigned.map(r=>({teacherId:r.teacher_id,name:r.username,seat:r.seat,submitted:!!r.decision,...(reveal||r.teacher_id===u.id?{decision:r.decision,reason:r.reason,at:r.created_at,runId:r.run_id,simulated:r.simulated}:{})}));
  const history=await list(c,'SELECT id,version,digest,created_at FROM question_versions WHERE question_id=$1 ORDER BY version DESC',[version.question_id]);
  const releases=await list(c,'SELECT action,version_id,simulated,reason,created_at FROM editorial_releases WHERE question_id=$1 ORDER BY created_at DESC',[version.question_id]);
  return {version,judgments,history,releases,revealed:reveal};
}
export async function saveDraft(c:Db,u:Actor,b:Body) {
  role(u,[...managers,...teachers]);
  const title=val(b.title,'题目标题',300),body=val(b.body,'题干',30000),category=val(b.category,'题型',100);
  const src=b.source||{};
  const source={type:option(src.type,['confirmed','recalled','adapted','simulated','unknown'],'来源类型'),material:val(src.material,'来源材料',3000),claim:opt(src.claim,3000),verification:option(src.verification||'unverified',['unverified','verified'],'核实状态'),verifiedBy:null as string|null,verifiedAt:null as string|null};
  if(source.verification==='verified') {source.verifiedBy=u.id;source.verifiedAt=new Date().toISOString();}
  if(source.type==='confirmed'&&source.verification!=='verified') bad('标为已核实真题前需登记来源核实。');
  const origin=option(b.origin,['chatgpt_manual','human','deepseek'],'起草来源');
  const p=b.rubric||{};
  const rubric=Object.fromEntries(['focus','evidence','alternatives','limits','examples','rewrite'].map(k=>[k,val(p[k],'细则的六项内容',9000)]));
  const parentId=b.parentVersionId?uuid(b.parentVersionId):null;
  const parent=parentId?await accessVersion(c,u,parentId):null;
  if(teachers.includes(u.role)&&!parent) bad('老师只能修订获分派的题目。');
  const qid=parent?.question_id||opt(b.questionId,140)||'q-'+newId();
  if(parent&&b.questionId&&b.questionId!==qid) bad('父版本和题号不一致。');
  if(!/^[\p{L}\p{N}._-]+$/u.test(qid)) bad('题号不含空格或斜线。');
  await c.query('INSERT INTO questions(id) VALUES($1) ON CONFLICT DO NOTHING',[qid]);
  await one(c,'SELECT id FROM questions WHERE id=$1 FOR UPDATE',[qid]);
  const last=(await list(c,'SELECT id,version FROM question_versions WHERE question_id=$1 ORDER BY version DESC LIMIT 1',[qid]))[0];
  if(last&&String(last.id)!==parentId) conflict('已有更新的稿件，请打开最新版本再修订。');
  const sequence=last?Number(last.version)+1:0;
  const digest=createHash('sha256').update(json([qid,sequence,title,body,category,source,rubric])).digest('hex');
  const v=await one(c,`INSERT INTO question_versions(question_id,version,title,body,category,source,rubric,digest)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[qid,sequence,title,body,category,json(source),json(rubric),digest]);
  await c.query('INSERT INTO editorial_history(version_id,parent_id,origin,editor_id) VALUES($1,$2,$3,$4)',[v.id,parentId,origin,u.id]);
  await c.query(`INSERT INTO editorial_drafts(question_id,version_id,origin,editor_id,parent_id) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(question_id) DO UPDATE SET version_id=EXCLUDED.version_id,origin=EXCLUDED.origin,editor_id=EXCLUDED.editor_id,parent_id=EXCLUDED.parent_id,updated_at=now()`,[qid,v.id,origin,u.id,parentId]);
  await c.query("INSERT INTO question_catalog(question_id,current_version_id,state) VALUES($1,$2,'draft') ON CONFLICT DO NOTHING",[qid,v.id]);
  await audit(c,u,'draft.saved',v.id,{origin,digest,parentId});return v;
}
async function latest(c:Db,id:string) {
  const v=await one(c,'SELECT v.* FROM question_versions v JOIN questions q ON q.id=v.question_id WHERE v.id=$1 AND q.meeting_archived_at IS NULL FOR UPDATE OF q',[uuid(id)]);
  const current=await one(c,'SELECT id FROM question_versions WHERE question_id=$1 ORDER BY version DESC LIMIT 1',[v.question_id]);
  if(current.id!==id) conflict('此稿已经有新版本。');return v;
}
export async function assign(c:Db,u:Actor,id:string,b:Body) {
  role(u,managers);await latest(c,id);
  for(const seat of teachers) {
    const person=await one(c,'SELECT id FROM users WHERE id=$1 AND role=$2',[uuid(b[seat],seat),seat]);
    const old=(await list(c,'SELECT * FROM review_assignments WHERE version_id=$1 AND seat=$2',[id,seat]))[0];
    if(old?.teacher_id===person.id) continue;
    if(old&&(await list(c,'SELECT 1 FROM review_decisions WHERE assignment_id=$1',[old.id])).length) conflict('已提交判断的签署位置不能换人，请建立新版。');
    await c.query(`INSERT INTO review_assignments(version_id,teacher_id,seat,assigned_by) VALUES($1,$2,$3,$4)
      ON CONFLICT(version_id,seat) DO UPDATE SET teacher_id=EXCLUDED.teacher_id,assigned_by=EXCLUDED.assigned_by,created_at=now()`,[id,person.id,seat,u.id]);
  }
  await audit(c,u,'draft.assigned',id);return editorialDetail(c,u,id);
}
export async function judge(c:Db,u:Actor,id:string,b:Body) {
  role(u,teachers); const v=await latest(c,id);
  const assignment=await one(c,'SELECT * FROM review_assignments WHERE version_id=$1 AND teacher_id=$2 AND seat=$3',[id,u.id,u.role]);
  if(b.digest!==v.digest) conflict('请刷新后确认准确版本。');
  const run=await one(c,`SELECT r.id,c.simulated FROM research_runs r JOIN research_answers a ON a.id=r.answer_id JOIN research_cases c ON c.id=a.case_id
    WHERE r.id=$1 AND r.kind='trial' AND r.state='ready' AND r.rubric_result->>'status'='ready' AND r.version_id=$2 AND r.question_hash=$3 AND ${eligibleCase()}`,[uuid(b.runId,'试评记录'),id,v.digest]);
  const decision=option(b.decision,['approve','revise'],'判断'),reason=val(b.reason,'判断依据',5000);
  const result=await c.query(`INSERT INTO review_decisions(assignment_id,version_digest,run_id,decision,reason,simulated)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING assignment_id`,[assignment.id,v.digest,run.id,decision,reason,u.simulated]);
  if(!result.rowCount) conflict('该账号已对此版本签署。');
  await audit(c,u,'draft.reviewed',id,{assignmentId:assignment.id});return editorialDetail(c,u,id);
}
export async function publication(c:Db,u:Actor,id:string,b:Body) {
  role(u,['pm']);const action=option(b.action,['publish','withdraw'],'操作'),reason=val(b.reason,'操作原因',3000);
  const v=action==='publish'?await latest(c,id):await one(c,'SELECT v.* FROM question_versions v JOIN questions q ON q.id=v.question_id WHERE v.id=$1 AND q.meeting_archived_at IS NULL FOR UPDATE OF q',[uuid(id)]);
  let simulated=u.simulated;
  if(action==='publish') {
    const decisions=await list(c,`SELECT a.teacher_id,j.simulated,j.decision FROM review_assignments a JOIN review_decisions j ON j.assignment_id=a.id
      JOIN research_runs r ON r.id=j.run_id JOIN research_answers z ON z.id=r.answer_id JOIN research_cases c ON c.id=z.case_id
      WHERE a.version_id=$1 AND j.version_digest=$2 AND ${eligibleCase()}`,[id,v.digest]);
    if(decisions.length!==2||decisions.some(x=>x.decision!=='approve')||new Set(decisions.map(x=>x.teacher_id)).size!==2) conflict('此版本还需要两位指定老师各自基于有效试评的通过记录。');
    simulated=simulated||decisions.some(x=>x.simulated);
    if(simulated&&!meeting()) conflict('模拟流程仅能发布到独立会议试练目录。');
    const current=await one(c,'SELECT state,current_version_id FROM question_catalog WHERE question_id=$1 FOR UPDATE',[v.question_id]);
    if(current.current_version_id===id&&(await list(c,"SELECT 1 FROM editorial_releases WHERE version_id=$1 AND action='publish' AND NOT EXISTS(SELECT 1 FROM editorial_releases w WHERE w.version_id=$1 AND w.action='withdraw' AND w.created_at>editorial_releases.created_at)",[id])).length) conflict('本稿已经发布。');
    await c.query('UPDATE question_catalog SET state=$1,current_version_id=$2 WHERE question_id=$3',[simulated?'trial':'published',id,v.question_id]);
  } else {
    const current=await one(c,'SELECT * FROM question_catalog WHERE question_id=$1 FOR UPDATE',[v.question_id]);
    if(current.current_version_id!==id||!['trial','published'].includes(current.state)) conflict('只可撤回当前可用版本。');
    await c.query("UPDATE question_catalog SET state='withdrawn' WHERE question_id=$1",[v.question_id]);
  }
  const result=await one(c,'INSERT INTO editorial_releases(question_id,version_id,version_digest,action,reason,simulated,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[v.question_id,id,v.digest,action,reason,simulated,u.id]);
  await audit(c,u,'draft.'+action,id,{simulated});return result;
}
