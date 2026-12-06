import {readFile} from 'node:fs/promises';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,tx} from '../packages/db/src';
import {migrate} from '../packages/db/src/migrate';
import {storage} from '../packages/storage/src';
import {encodePassword} from '../packages/application/src/core';
import {Actor,one,list} from '../packages/application/src/staff-base';
import * as study from '../packages/application/src/staff-research';
import * as edit from '../packages/application/src/staff-editorial';
import * as ops from '../packages/application/src/staff-ops';

async function seed() {
  if(process.env.MEETING_ENV!=='meeting')throw Error('只允许在独立会议环境导入模拟材料。');
  await migrate();
  const archive=JSON.parse(await readFile('meeting/content/archive-phone-011.json','utf8'));
  const bytes=await readFile(archive.audio),digest=(s:Buffer|string)=>createHash('sha256').update(s).digest('hex');
  if(digest(bytes)!==archive.audioSha256)throw Error('模拟 011 的配音哈希不符。');
  const store=await storage(),key='class/archived-simulation/'+archive.audioSha256;
  const audio=await store.head(key)||await store.put(key,bytes,'audio/mp4');
  if(digest(await store.get(audio))!==archive.audioSha256)throw Error('存回的 011 配音不符。');
  const password=await encodePassword(randomBytes(24).toString('base64url'));
  await tx(async c=>{
    await c.query("SELECT pg_advisory_xact_lock(hashtext('staff-demo-v1'))");
    const users=await list(c,"SELECT id,role,simulated FROM users WHERE username='meeting-'||role AND simulated");
    const actors=Object.fromEntries(users.map(r=>[r.role,{...r,deviceId:randomUUID()} as Actor]));
    const u=actors.ops,p=actors.pm;
    if(!p||!u||!actors.cto||!actors.teacher2)throw Error('请先运行独立环境的基础题库和岗位种子。');
    if(!(await list(c,"SELECT 1 FROM staff_seed_log WHERE name='archive-and-class-v1'")).length) {
      const batch=await study.batch(c,u,{label:'模拟演练 · 社区手机课堂',date:'2026-12-06',build:'meeting.2026-12-06.1',questionScope:'教老人用智能手机、社区读书会怎么安排',conditions:'初答使用已有模拟 011；重答和新题为新写的操作示例。',simulated:true});
      const k=await study.createCase(c,u,{batchId:batch.id,code:'SIM-011',device:'历史模拟配音 / 会议文字脚本',conditions:'仅用于界面与记录流程核对，无真人学习结果。',simulated:true});
      const v=await one(c,"SELECT * FROM question_versions WHERE question_id='xj0489' AND version=0"),s=await one(c,"SELECT id FROM question_versions WHERE question_id='q2' AND version=0");
      await edit.assign(c,u,v.id,{teacher1:actors.teacher1.id,teacher2:actors.teacher2.id});
      const parts=archive.answer.segments.map((z:any)=>({startMs:Math.round(z.start*1000),endMs:Math.round(z.end*1000),text:z.text}));
      const body=parts.map((z:any)=>z.text).join('');
      const initial=await study.linkAnswer(c,u,k.id,{versionId:v.id,source:'synthetic',stage:'initial',text:body});
      await c.query("UPDATE research_answers SET source='archived_simulation',segments=$2,transcript_source='legacy_simulation',reliability='archived_script' WHERE id=$1",[initial.id,JSON.stringify(parts)]);
      await c.query("UPDATE research_transcripts SET source='legacy_simulation',segments=$2,engine=$3 WHERE id=$1",[initial.transcript_id,JSON.stringify(parts),JSON.stringify({origin:archive.provenance,oldAnswerHash:archive.answer.hash})]);
      await c.query('INSERT INTO staff_archive_examples(answer_id,provenance,source_digest,old_payload) VALUES($1,$2,$3,$4)',[initial.id,archive.provenance,digest(JSON.stringify(archive.oldReports)),JSON.stringify(archive.oldReports)]);
      // Existing material lacks a reliable recording date. Keep the actual date unknown.
      await c.query('INSERT INTO staff_archive_media(answer_id,object_ref,sha256,duration_ms) VALUES($1,$2,$3,$4)',[initial.id,JSON.stringify(audio),archive.audioSha256,Math.round(archive.answer.duration*1000)]);
      const repeat=await study.linkAnswer(c,u,k.id,{versionId:v.id,source:'synthetic',stage:'repeat',parentId:initial.id,text:'我会先问老人最想学哪项手机操作。以挂号为例，我示范一遍，志愿者陪老人自己操作一次。下课时请老人独立重做，卡住的步骤下周再练。'});
      const next=await study.linkAnswer(c,u,k.id,{versionId:s.id,source:'synthetic',stage:'new_question',parentId:repeat.id,text:'组织读书会前，我会先问社区居民习惯的时间和想读的书，再邀请大家报名试读。结束时记录愿意继续参加的读者建议，确定下次的主题。'});
      await study.studyNote(c,u,k.id,{answerId:repeat.id,kind:'intervention',details:'演示记录中的提示为“用一个能现场检查的动作收尾”。',evidence:'人为构造的重答脚本，未进行课堂口头指导。'});
      await study.studyNote(c,u,k.id,{answerId:next.id,kind:'comparison',details:'重答提到独立重做，新题提到收集居民意见。',evidence:'两份模拟脚本可回看；没有真实学习迁移结论。'});
      await c.query("INSERT INTO staff_seed_log(name) VALUES('archive-and-class-v1')");
    }
    if(!(await list(c,"SELECT 1 FROM staff_seed_log WHERE name='staff-ledgers-v1'")).length){
      await c.query("INSERT INTO users(username,password_hash,role,simulated) VALUES('meeting-ledger-example',$1,'candidate',true) ON CONFLICT DO NOTHING",[password]);
      await ops.accounting(c,u,'grant',{username:'meeting-ledger-example',amount:2,requestId:randomUUID(),reason:'独立会议环境的赠送台账演练'});
      const feedback=await ops.feedback(c,actors.candidate,{message:'模拟反馈：希望了解题库中待审核试练的含义。'});
      await ops.workAction(c,u,feedback.workId,{action:'claim',message:'模拟运营账号认领会议反馈。'});
      await ops.workAction(c,u,feedback.workId,{action:'progress',message:'核对会议题目状态说明。',fixVersion:'meeting.2026-12-06.1'});
      await ops.workAction(c,p,feedback.workId,{action:'verify',message:'演练验收。',verification:'在题目的来源和试练状态中核对说明。',fixVersion:'meeting.2026-12-06.1'});
      await ops.workAction(c,p,feedback.workId,{action:'close',message:'模拟反馈流程结束。'});
      const task=await ops.createWork(c,u,{kind:'task',title:'模拟协作 · 复核课堂教学建议',chapter:5,ownerId:actors.teacher1.id,verifierId:actors.teacher2.id,criteria:'记录本题来源和可核对的改写建议。',evidence:'固定模拟样本 011',questionId:'xj0489'});
      await ops.decision(c,p,{issue:'会议中如何展示模拟作答',conclusion:'本演练始终显示“模拟”。',basis:'本条为表单演练。',impact:'独立会议环境',version:'meeting.2026-12-06.1',revisit:'真实班测开始时重新登记。',workId:task.id});
      await ops.accounting(c,u,'expense',{date:'2026-12-06',item:'演练 · 开发环境',amount:'1.25',currency:'CNY',basis:'estimate',environment:'独立会议环境',purpose:'展示估算口径，金额为虚构示例'});
      await ops.accounting(c,u,'time',{date:'2026-12-06',hours:0.5,workId:task.id,activity:'建设'});
      await ops.accounting(c,u,'product',{title:'模拟商品草稿 · 班级练习',intendedUse:'内部讨论',priceNote:'未定价'});
      for(const [chapter,name,owner,check] of [
        [2,'三题与计时','cto','核对封存和时钟记录'],[4,'两种手机的真机中断','cto','保留设备及系统、录制与中断回执'],[5,'老师独立签署','teacher1','实际两人分别判断并留档'],[6,'考生报告不显示分数','pm','查报告、修改稿与历史入口'],[7,'十分钟以上录音','cto','核对完整解码和时间边界'],[8,'异地恢复与读取权限','cto','核对还原后的原件、授权和余额'],[10,'真实参与者及授权','ops','取得真实授权、初答重答及新题'],[11,'定价与发布材料','pm','补团队结论、负责人及发布凭证']
      ] as const)await ops.createWork(c,u,{kind:'launch',title:name,chapter,ownerId:actors[owner].id,criteria:check,blocker:'需责任岗位填实物与验收回执。'});
      await c.query("INSERT INTO staff_seed_log(name) VALUES('staff-ledgers-v1')");
    }
    for(const historical of await list(c,"SELECT l.* FROM legacy_anomalies l WHERE NOT EXISTS(SELECT 1 FROM legacy_issue_work w WHERE w.label=l.label) ORDER BY label")){
      const w=await ops.createWork(c,u,{kind:'issue',title:historical.label+' · 历史录音缺文字',chapter:10,ownerId:actors.cto.id,criteria:'逐条追溯真实状态、证据和原因。',evidence:historical.origin,reproduction:historical.description,impact:'已有异常，仅可按旧资料核验。'});
      await c.query('INSERT INTO legacy_issue_work(label,work_id) VALUES($1,$2)',[historical.label,w.id]);
    }
  });
}
seed().then(()=>console.log('会议教研与协作材料已核对。')).catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>pool.end());
