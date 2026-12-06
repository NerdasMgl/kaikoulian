import {meetingRoster} from '../../infra/meeting-roster';
import {pool,tx,startQueue} from '../../packages/db/src';
import {one,list} from '../../packages/application/src/staff-base';
import {scheduleStudy} from '../../packages/application/src/staff-research';
import {randomUUID} from 'node:crypto';
async function main(){
 if(process.env.MEETING_ENV!=='meeting')throw Error('仅独立会议环境');
 const runs=await tx(async c=>{
  const a=await one(c,'SELECT r.id,r.version_id FROM research_answers r JOIN staff_archive_examples z ON z.answer_id=r.id');
  const actor=(await meetingRoster(c)).find(person=>person.role==='ops');
  if(!actor)throw Error('缺少本轮模拟运营身份');
  const rows=[];for(const kind of ['trial','blind']){
   const prior=await list(c,'SELECT id,state,kind FROM research_runs WHERE answer_id=$1 AND kind=$2 AND version_id=$3 ORDER BY created_at DESC LIMIT 1',[a.id,kind,a.version_id]);
   rows.push(prior[0]||await scheduleStudy(c,{...actor,deviceId:randomUUID()} as any,{answerId:a.id,versionId:a.version_id,kind}));
  }return rows;
 });
 console.log(JSON.stringify(runs,null,2));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(async()=>{await (await startQueue()).stop({graceful:false});await pool.end();});
