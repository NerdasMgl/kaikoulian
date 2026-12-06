import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool} from '../../packages/db/src';
import {Actor,Db,one,list} from '../../packages/application/src/staff-base';
import * as edit from '../../packages/application/src/staff-editorial';
import * as study from '../../packages/application/src/staff-research';
import * as ops from '../../packages/application/src/staff-ops';
import * as personal from '../../packages/application/src/staff-data';
import {studyAudio} from '../../packages/application/src/staff-audio';

type Team=Record<string,Actor>;
async function transaction(fn:(c:Db,actors:Team)=>Promise<void>){
 if(process.env.MEETING_ENV!=='meeting')throw Error('Only isolated meeting data');
 const c=await pool.connect();try{
  await c.query('BEGIN');
  const rows=await list(c,"SELECT id,role,simulated FROM users WHERE username='meeting-'||role AND simulated");
  await fn(c,Object.fromEntries(rows.map(r=>[r.role,{...r,deviceId:randomUUID()} as Actor])));
 }finally{await c.query('ROLLBACK');c.release();}
}
const fixture=()=>({title:'模拟教研·串联回归',body:'如何组织一次社区微信教学？',category:'计划组织',source:{type:'simulated',material:'验证脚本（模拟）'},origin:'chatgpt_manual',rubric:{focus:'教学目标',evidence:'考生明确的动作',alternatives:'允许小组或单人教学',limits:'不评价声音',examples:'例子可替换',rewrite:'保留原答有效内容'}});
test('B18/B19/B20 草稿直接保存，双签绑定准确版本，发布撤回只改变新目录',()=>transaction(async(c,a)=>{
 const seed=fixture(),before=(await one(c,'SELECT count(*)::int n FROM model_calls')).n;
 const v=await edit.saveDraft(c,a.pm,seed);
 assert.equal(v.version,0);assert.equal((await one(c,'SELECT count(*)::int n FROM model_calls')).n,before);
 await assert.rejects(edit.assign(c,a.ops,v.id,{teacher1:a.teacher1.id,teacher2:a.teacher1.id}));
 await edit.assign(c,a.ops,v.id,{teacher1:a.teacher1.id,teacher2:a.teacher2.id});
 const k=await one(c,"SELECT * FROM research_cases WHERE code='SIM-011'");
 const answer=await study.linkAnswer(c,a.ops,k.id,{source:'synthetic',versionId:v.id,stage:'trial',text:'让老人自己练习挂号。'});
 const run=await one(c,`INSERT INTO research_runs(answer_id,version_id,kind,state,requested_by,transcript_id,question_hash,blind_order,rubric_result)
 VALUES($1,$2,'trial','ready',$3,$4,$5,false,$6) RETURNING id`,[answer.id,v.id,a.ops.id,answer.transcript_id,v.digest,JSON.stringify({status:'ready',fixture:'评审规则测试专用，事务回滚'})]);
 const review={digest:v.digest,runId:run.id,decision:'approve',reason:'模拟判断，测试准确版本。'};
 await edit.judge(c,a.teacher1,v.id,review);await assert.rejects(edit.judge(c,a.teacher1,v.id,review));
 const hidden=await edit.editorialDetail(c,a.teacher2,v.id);
 assert.equal(hidden.judgments.find(x=>x.seat==='teacher1')?.reason,undefined);
 await assert.rejects(edit.publication(c,a.pm,v.id,{action:'publish',reason:'太早'}));
 await edit.judge(c,a.teacher2,v.id,review);
 await edit.publication(c,a.pm,v.id,{action:'publish',reason:'模拟文字题发布'});
 assert.equal((await one(c,'SELECT state FROM question_catalog WHERE question_id=$1',[v.question_id])).state,'trial');
 const updated=await edit.saveDraft(c,a.pm,{...seed,parentVersionId:v.id,body:'修订后的题干。'});
 assert.equal(updated.version,1);
 await edit.assign(c,a.ops,updated.id,{teacher1:a.teacher1.id,teacher2:a.teacher2.id});
 await assert.rejects(edit.judge(c,a.teacher1,updated.id,{...review,digest:updated.digest}));
 await assert.rejects(edit.publication(c,a.pm,updated.id,{action:'publish',reason:'旧签署不可复用'}));
 assert.equal((await one(c,'SELECT current_version_id FROM question_catalog WHERE question_id=$1',[v.question_id])).current_version_id,v.id);
 await edit.publication(c,a.pm,v.id,{action:'withdraw',reason:'测试撤回'});
 assert.equal((await one(c,'SELECT state FROM question_catalog WHERE question_id=$1',[v.question_id])).state,'withdrawn');
 assert.equal((await one(c,'SELECT count(*)::int n FROM research_runs WHERE id=$1',[run.id])).n,1);
}));
test('B21/B22 真实六次研究调用对应旧模拟 011；老师独立盲比投票防重复、双方提交才揭示',()=>transaction(async(c,a)=>{
 const jobs=await list(c,`SELECT r.*,v.question_id FROM research_runs r JOIN question_versions v ON v.id=r.version_id JOIN staff_archive_examples e ON e.answer_id=r.answer_id WHERE r.state='ready' AND r.kind IN ('trial','blind') ORDER BY r.created_at`);
 const realBlind=jobs.find(x=>x.kind==='blind');assert.ok(realBlind);assert.ok(jobs.find(x=>x.kind==='trial'));
 const run=await one(c,`INSERT INTO research_runs(answer_id,version_id,kind,state,requested_by,transcript_id,question_hash,source_hash,blind_order,rubric_result,independent_result)
 SELECT answer_id,version_id,kind,state,requested_by,transcript_id,question_hash,source_hash,blind_order,rubric_result,independent_result FROM research_runs WHERE id=$1 RETURNING *`,[realBlind.id]);
 const value=await study.viewRun(c,a.teacher1,run.id);
 assert.equal(value.revealed,false);assert.equal(value.mapping,undefined);
 assert.equal(value.choices?.A?.provenance,undefined);assert.equal(value.choices?.B?.provenance,undefined);
 const vote={choice:'tie',reason:'两个版本均可解释这一模拟回答。',sawAiBefore:false};
 await study.blindVote(c,a.teacher1,run.id,vote);await assert.rejects(study.blindVote(c,a.teacher1,run.id,vote));
 assert.equal((await study.viewRun(c,a.teacher2,run.id)).own,null);
 assert.equal((await study.blindVote(c,a.teacher2,run.id,{...vote,choice:'A'})).revealed,true);
 const archive=await one(c,"SELECT a.id,a.case_id FROM research_answers a JOIN staff_archive_examples e ON e.answer_id=a.id");
 const temp=await study.linkAnswer(c,a.ops,archive.case_id,{versionId:run.version_id,stage:'trial',source:'synthetic',text:'用于核验独立判断的表单操作。'});
 const detail=await study.caseInfo(c,a.ops,archive.case_id);
 assert.equal(detail.answers.filter(x=>['initial','repeat','new_question'].includes(x.stage)).length,3);
 await study.studyNote(c,a.teacher1,archive.case_id,{kind:'teacher_judgment',answerId:temp.id,target:'answer',sawAi:false,acceptable:'needs_revision',substantive:true,evidence:'问大家学会了没有',details:'这句无法判断是否能独立完成。'});
 assert.equal((await study.caseInfo(c,a.teacher2,archive.case_id)).observations.some(x=>x.actor_id===a.teacher1.id&&x.answer_id===temp.id),false);
 await study.studyNote(c,a.teacher2,archive.case_id,{kind:'teacher_judgment',answerId:temp.id,target:'answer',sawAi:true,acceptable:'acceptable',substantive:false,evidence:'示范挂号',details:'场景说明清楚。'});
 assert.equal((await study.caseInfo(c,a.teacher2,archive.case_id)).observations.some(x=>x.actor_id===a.teacher1.id&&x.answer_id===temp.id),true);
 const audio=await studyAudio(a.teacher1,archive.id);assert.ok(audio.bytes.length>1000);
 await assert.rejects(studyAudio(a.candidate,archive.id));
}));
test('B21/B23 问题到关闭、越权拦截、赠送幂等且来源是测试',()=>transaction(async(c,a)=>{
 const {workId}=await ops.feedback(c,a.candidate,{message:'模拟问题：本次如何修改？'});
 await assert.rejects(ops.workDetail(c,a.candidate,workId));await assert.rejects(ops.workAction(c,a.ops,workId,{action:'close',message:'未验收'}));
 await ops.workAction(c,a.ops,workId,{action:'claim',message:'认领'});await ops.workAction(c,a.ops,workId,{action:'assign',ownerId:a.cto.id,verifierId:a.pm.id,message:'指派工程核对'});
 await ops.workAction(c,a.cto,workId,{action:'progress',message:'补充定位说明',fixVersion:'test'});
 await ops.workAction(c,a.pm,workId,{action:'verify',message:'验收',fixVersion:'test',verification:'已核对对应版本及说明。'});
 const closed=await ops.workAction(c,a.pm,workId,{action:'close',message:'关闭'});assert.equal(closed.item.state,'closed');assert.equal(closed.notes.length,5);
 const payload={username:'meeting-ledger-example',amount:2,reason:'模拟测试赠送',requestId:randomUUID()};
 await ops.accounting(c,a.ops,'grant',payload);await ops.accounting(c,a.ops,'grant',payload);
 const row=await one(c,'SELECT count(*)::int n,min(kind) kind FROM credit_ledger WHERE reference=$1',[payload.requestId]);assert.equal(row.n,1);assert.equal(row.kind,'test_grant');
 await assert.rejects(ops.accounting(c,a.ops,'grant',{...payload,amount:5}));await assert.rejects(ops.finance(c,a.teacher1));
 assert.equal((await ops.finance(c,a.pm)).payment.state,'unconfigured');
 assert.ok((await ops.runtime(c,a.cto)).faults.length>=5);
}));
test('B24 无研究授权、错误参与者、撤回即时隔离',()=>transaction(async(c,a)=>{
 const batch=await one(c,`INSERT INTO study_batches(label,happened_on,build,question_scope,conditions,actor_id,simulated) VALUES('权限验收临时行',CURRENT_DATE,'test','1','事务回滚',$1,false) RETURNING id`,[a.ops.id]);
 const code='TEST-'+randomUUID(),args={batchId:batch.id,code,device:'验证',conditions:'隔离数据库事务'};
 await assert.rejects(study.createCase(c,a.ops,args));
 const consent=await study.subjectConsent(c,a.ops,{authorized:true,code,version:'test',evidence:'模拟授权回归测试用临时记录'});
 await assert.rejects(study.createCase(c,a.ops,{...args,code:'other',consentId:consent.id}));
 const k=await study.createCase(c,a.ops,{...args,consentId:consent.id});assert.ok((await study.caseInfo(c,a.ops,k.id)).item.id);
 await personal.changeUse(c,a.ops,{id:consent.id,action:'revoke'},true);
 await assert.rejects(study.caseInfo(c,a.ops,k.id));
 assert.equal((await study.studyOverview(c,a.ops)).cases.some(x=>x.id===k.id),false);
}));
test.after(async()=>{await pool.end();});
