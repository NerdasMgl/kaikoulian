// Exercise the internal HTTP API using freshly generated speech and simulated accounts.
const fs=require('node:fs/promises'),cp=require('node:child_process'),{randomUUID}=require('node:crypto');
const base=process.env.STAFF_CHECK_URL||'http://127.0.0.1:4723/api';
async function main(){
 if(process.env.MEETING_ENV!=='meeting'||!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('隔离环境的本地回归');
 const accounts=JSON.parse(await fs.readFile('.meeting/meeting-accounts.json'));
 async function login(role){const a=accounts.find(a=>a.role===role);const r=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...a,deviceId:randomUUID(),client:'web'})});if(!r.ok)throw Error('登录失败');return r.headers.get('set-cookie').split(';')[0];}
 const cookie=await login('ops');
 async function api(path,body,c=cookie){const file=body instanceof FormData;const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Cookie:c,...(file||!body?{}:{'Content-Type':'application/json'})},body:body?file?body:JSON.stringify(body):undefined});if(!r.ok)throw Error(path+' '+r.status+' '+(await r.text()).slice(0,100));return r;}
 async function json(path,body,c){return (await api(path,body,c)).json();}
 const meta=await json('/ops/meta'),versionId=meta.questions.find(q=>q.question_id==='xj0489').version_id,code='SIM-AUDIO-CLASS-QA';
 let found=(await json('/ops/study')).cases.find(c=>c.code===code);
 if(!found){
  const b=await json('/ops/batches',{label:'模拟课堂原件回归',date:'2026-12-06',build:'meeting.2026-12-06.1',questionScope:'教老人用智能手机',conditions:'macOS 现场合成的语音素材，用于验证课堂导入。',simulated:true});
  found=await json('/ops/cases',{batchId:b.id,code,device:'macOS 合成声音',conditions:'模拟单人课堂原件',simulated:true,setting:'class'});
 }
 let detail=await json('/ops/cases/'+found.id);
 let job=detail.runs.find(r=>r.kind==='asr');
 if(!job){
  const recordedAt=new Date().toISOString(),say='.meeting/staff-class-recording.aiff',file='.meeting/staff-class-recording.m4a';
  cp.execFileSync('/usr/bin/say',['-v','Tingting','-o',say,'我会先问老人平时最想学什么，再请志愿者一对一给他们演示。最后让他们自己再挂一次号，看学会了没有。']);
  cp.execFileSync('/usr/bin/afconvert',['-f','m4af','-d','aac','-b','64000',say,file]);
  const bytes=await fs.readFile(file);const body=new FormData();body.append('audio',new Blob([bytes],{type:'audio/mp4'}),'simulation.m4a');body.append('caseIds',found.id);body.append('recordedAt',recordedAt);body.append('origin','当前 macOS 文本合成录音，模拟班测验收。');
  const uploaded=await json('/ops/class-recordings',body);if(!uploaded.sha256||uploaded.state!=='待整理')throw Error('原件登记错误');
  job=await json('/ops/cases/'+found.id+'/segments',{mediaId:uploaded.id,startMs:300,endMs:7200,versionId,stage:'initial'});
 }
 for(let i=0;i<55;i++){job=await json('/ops/research-runs/'+job.id);if(job.state==='ready')break;if(job.state==='failed')throw Error(job.error);await new Promise(r=>setTimeout(r,1000));}
 if(job.state!=='ready')throw Error('课堂 ASR 未完成');
 detail=await json('/ops/cases/'+found.id);const answer=detail.answers.find(a=>a.id===job.answerId);
 const out=await api('/ops/research-answers/'+answer.id+'/audio');const bytes=Buffer.from(await out.arrayBuffer());if(bytes.readUInt32BE(0)!==0x52494646||!answer.text)throw Error('研究片段或转写缺失');
 const transcriptBefore=answer.transcript_id;
 if(answer.transcript_source!=='staff')await json('/ops/research-answers/'+answer.id+'/transcript',{parentId:transcriptBefore,text:answer.text.trim()+'。',reason:'模拟记录：补上句末标点，保留机器原本。'});
 const refreshed=await json('/ops/cases/'+found.id);
 const result={timestamp:new Date().toISOString(),environment:'独立会议环境，本机 Nest/PG/Worker，macOS TTS 模拟课堂；非真人、非 App 自主作答',case:found.code,answerSource:answer.source,stage:answer.stage,registeredMedia:detail.media.length,sha256:detail.media[0].sha256,clip:[answer.start_ms,answer.end_ms],releasedWavSeconds:(bytes.length-44)/32000,run:{kind:job.kind,status:job.state},rawAsr:answer.text,transcriptSource:refreshed.answers.find(a=>a.id===answer.id).transcript_source};
 await fs.writeFile('meeting/evidence/staff/课堂录音回归.json',JSON.stringify(result,null,2)+'\n');
 console.log('模拟课堂录音导入、区间回听、ASR 和保留原稿的手工修订已通过。');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
