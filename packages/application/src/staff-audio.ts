import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {tx} from '../../db/src';
import {storage} from '../../storage/src';
import {accessibleCase,Actor,Db,audit,one,teachers,uuid,conflict,missing} from './staff-base';
async function allowed(c:Db,u:Actor,id:string){
  const answer=await one(c,'SELECT a.id,a.case_id,a.version_id,a.source,a.attempt_id,v.question_id FROM research_answers a JOIN question_versions v ON v.id=a.version_id WHERE a.id=$1',[uuid(id)]);
  await accessibleCase(c,u,answer.case_id);
  if(teachers.includes(u.role))await one(c,'SELECT 1 FROM review_assignments r JOIN question_versions v ON v.id=r.version_id WHERE r.teacher_id=$1 AND v.question_id=$2',[u.id,answer.question_id]);
  return answer;
}
export async function archivedReport(c:Db,u:Actor,id:string){
  await allowed(c,u,id);
  const a=await one(c,'SELECT provenance,source_digest,old_payload FROM staff_archive_examples WHERE answer_id=$1',[id]);
  await audit(c,u,'research.archive.read',id);
  return {provenance:a.provenance,digest:a.source_digest,versions:a.old_payload.map((v:any)=>({format:v.format,model:v.report.model,findings:v.report.findings}))};
}
async function material(c:Db,u:Actor,id:string){
  const a=await allowed(c,u,id);
  if(a.source==='archived_simulation'){
    return one(c,'SELECT object_ref,sha256,NULL AS intervals FROM staff_archive_media WHERE answer_id=$1',[id]);
  }
  if(a.source==='class_recording'){
    return one(c,`SELECT m.object_ref,m.sha256,jsonb_build_array(jsonb_build_object('startMs',s.start_ms,'endMs',s.end_ms)) intervals
      FROM class_segments s JOIN class_media m ON m.id=s.media_id WHERE s.answer_id=$1 AND m.shared_review_at IS NULL AND EXISTS(SELECT 1 FROM class_media_scopes k WHERE k.case_id=$2 AND k.media_id=m.id)`,[id,a.case_id]);
  }
  if(a.source==='app')return one(c,'SELECT m.object_ref,m.sha256,l.intervals FROM attempt_media l JOIN media_assets m ON m.id=l.asset_id WHERE l.attempt_id=$1',[a.attempt_id]);
  return missing();
}
let clips=0;
export async function studyAudio(u:Actor,id:string){
  const a=await tx(c=>material(c,u,id));
  const bytes=await (await storage()).get(a.object_ref);
  if(createHash('sha256').update(bytes).digest('hex')!==a.sha256)conflict('原件校验不一致。');
  const finish=()=>tx(async c=>{await material(c,u,id);await audit(c,u,'research.audio.played',id);});
  if(a.intervals===null){await finish();return {bytes,type:'audio/mp4'};}
  if(clips>=3)conflict('其他研究片段正在准备，请稍后重试。');
  clips++;
  try{
    const folder=await mkdtemp(join(tmpdir(),'kkl-study-'));
    try{
      const file=join(folder,'private');await writeFile(file,bytes,{mode:0o600});
      const clip=await new Promise<Buffer>((resolve,reject)=>{
        const p=spawn(process.env.MEETING_PYTHON||'python3',['packages/application/src/staff-clip.py',file],{stdio:['pipe','pipe','ignore'],timeout:150000});
        const chunks:Buffer[]=[];let size=0;
        p.stdout.on('data',(b:Buffer)=>{size+=b.length;if(size>128*1024*1024)p.kill();else chunks.push(b);});
        p.once('error',reject);p.once('close',code=>code===0?resolve(Buffer.concat(chunks)):reject(Error('无法生成此回答的受控片段。')));
        p.stdin.on('error',()=>{});p.stdin.end(JSON.stringify(a.intervals));
      });
      await finish();return {bytes:clip,type:'audio/wav'};
    }finally{await rm(folder,{recursive:true,force:true});}
  }finally{clips--;}
}
