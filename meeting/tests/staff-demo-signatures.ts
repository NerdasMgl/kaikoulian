// Persist recognizable, simulated approvals in the meeting DB after explicit live research runs.
import {pool,tx} from '../../packages/db/src';
import {Actor,one,list} from '../../packages/application/src/staff-base';
import * as edit from '../../packages/application/src/staff-editorial';
import * as study from '../../packages/application/src/staff-research';
import {writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
async function main(){
 if(process.env.MEETING_ENV!=='meeting')throw Error('仅独立会议环境。');
 const record=await tx(async c=>{
  await c.query("SELECT pg_advisory_xact_lock(hashtext('staff-demo-signatures-v1'))");
  const actors:Record<string,Actor>={};
  for(const u of await list(c,"SELECT id,role,simulated FROM users WHERE username='meeting-'||role AND simulated"))actors[u.role]={...u,deviceId:randomUUID()} as Actor;
  const sample=await one(c,"SELECT a.id,a.case_id,a.version_id,v.digest FROM staff_archive_examples x JOIN research_answers a ON a.id=x.answer_id JOIN question_versions v ON v.id=a.version_id JOIN research_cases k ON k.id=a.case_id WHERE k.code='SIM-011' AND k.simulated");
  const runs=await list(c,"SELECT id,kind,rubric_result,independent_result FROM research_runs WHERE answer_id=$1 AND version_id=$2 AND state='ready' AND rubric_result->>'status'='ready' ORDER BY created_at",[sample.id,sample.version_id]);
  const trial=runs.find(r=>r.kind==='trial'),blind=runs.find(r=>r.kind==='blind'&&r.independent_result?.status==='ready');
  if(!trial||!blind)throw Error('请先等待该模拟回答两项实际模型任务完成。');
  const before=await list(c,"SELECT question_id,state FROM question_catalog WHERE state IN ('trial','published') ORDER BY question_id");
  if(!(await list(c,"SELECT 1 FROM staff_seed_log WHERE name='staff-demo-signatures-v1'")).length){
   for(const who of ['teacher1','teacher2']){
    const teacher=actors[who];
    const seen=await study.viewRun(c,teacher,trial.id);
    if(seen.report?.status!=='ready')throw Error('模拟操作必须能够实际读取试评。');
    await edit.judge(c,teacher,sample.version_id,{digest:sample.digest,runId:trial.id,decision:'approve',reason:who==='teacher1'?'模拟角色演练。该试评引用了“下课时我会问大家学会了没有”，可以核对建议所指的原话。':'模拟角色演练。试评保留挂号和坐公交的具体场景，另给出检验学习效果的做法。'});
    const pair=await study.viewRun(c,teacher,blind.id);
    if(pair.revealed)throw Error('双人投票前不应揭示映射');
    await study.blindVote(c,teacher,blind.id,{choice:who==='teacher1'?'A':'tie',reason:who==='teacher1'?'模拟投票演练，选择 A 以核对关联和揭盲流程。':'模拟投票演练，此次登记为无明显差别。',sawAiBefore:true});
    await study.studyNote(c,teacher,sample.case_id,{kind:'teacher_judgment',answerId:sample.id,target:'ai_report',sawAi:true,acceptable:'acceptable',substantive:false,details:'模拟角色在阅读试评后登记流程判断。',evidence:'历史模拟 011；原话“下课时我会问大家学会了没有”。',reportOrigin:'AI 原始试评 '+trial.id,conclusionScope:'仅用于模拟流程，不代表专业教师结论。'});
   }
   await edit.publication(c,actors.pm,sample.version_id,{action:'publish',reason:'独立会议试练目录的模拟发布演练。'});
   await c.query("INSERT INTO staff_seed_log(name) VALUES('staff-demo-signatures-v1')");
  }
  const after=await list(c,"SELECT question_id,state FROM question_catalog WHERE state IN ('trial','published') ORDER BY question_id");
  if(JSON.stringify(before)!==JSON.stringify(after))throw Error('试练题目录状态发生非预期改变');
  const judgments=await edit.editorialDetail(c,actors.pm,sample.version_id),revealed=await study.viewRun(c,actors.teacher2,blind.id);
  return {timestamp:new Date().toISOString(),environment:'独立会议数据库；所有教师与 PM 身份均为模拟账号；以下是实际执行的模拟操作',questionId:'xj0489',archive:'SIM-011',version:judgments.version.version,versionDigest:sample.digest,trialRunId:trial.id,blindRunId:blind.id,visibleQuestions:after,judgments:judgments.judgments.map(j=>({seat:j.seat,simulated:j.simulated,submitted:j.submitted,decision:j.decision,recordedAt:j.at})),revealed:revealed.revealed,choices:revealed.judgments?.map(j=>({seat:j.role,choice:j.choice,seenBefore:j.saw_ai_before})),publishes:judgments.releases};
 });
 await writeFile('meeting/evidence/staff/模拟老师双签及盲比.json',JSON.stringify(record,null,2)+'\n');console.log('试练目录保留；两个模拟角色从相同真实试评分别签署，A/B 仅在第二票后揭示。');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>pool.end());
