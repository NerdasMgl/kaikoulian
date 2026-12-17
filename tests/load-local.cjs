'use strict';
// No remote target, production config, real recordings, keys or paid APIs.
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {once}=require('node:events');
const {setTimeout:sleep}=require('node:timers/promises');
const {start}=require('../server.cjs');
const {token}=require('../lib/store.cjs');
const {loadConfig}=require('../lib/config.cjs');

const count=Number(process.argv[2]||300);
const duration=Number(process.argv[3]||3);
assert.ok(Number.isInteger(count)&&count>=1&&count<=300,'用法：node tests/load-local.cjs [人数 1-300] [秒数 3-360]');
assert.ok(Number.isInteger(duration)&&duration>=3&&duration<=360,'合成录音时长需为 3 至 360 秒');
const host='127.0.0.1',origin='http://'+host;
function client(port){
 let cookie='',uid='';
 return async(endpoint,body,audio,ticket)=>{
  const headers={host,origin,cookie,'X-KKL':'1','X-Account':uid,'Content-Type':audio?'audio/wav':'application/json'};
  if(audio)headers['X-Recording']=encodeURIComponent(JSON.stringify(body));
  if(ticket)headers['X-Upload-Ticket']=ticket;
  const result=await new Promise((resolve,reject)=>{
   const req=http.request({hostname:host,port,path:'/api/'+endpoint,headers,method:body?'POST':'GET'},res=>{
    const chunks=[];
    res.on('data',d=>chunks.push(d));res.on('error',reject);
    res.on('end',()=>{
     if(res.statusCode>=300)return reject(Error(endpoint+' HTTP '+res.statusCode));
     if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0];
     const bytes=Buffer.concat(chunks);
     if(endpoint.startsWith('audio/'))return resolve(bytes);
     try{resolve(JSON.parse(bytes))}catch{reject(Error('invalid response: '+endpoint))}
    })
   });
   req.setTimeout(180000,()=>req.destroy(Error('local timeout')));
   req.on('error',reject);req.end(audio||(body?JSON.stringify(body):undefined))
  });
  if(endpoint==='me')uid=result.user.id;
  return result
 }
}
function wav(){
 const b=Buffer.alloc(44+duration*16000);
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);
 b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);
 b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);
 return b
}
async function run(){
 const limits=loadConfig();
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-local-load-'));
 const admin=token(),peak={asr:0,deepseek:0},running={asr:0,deepseek:0};
 let overlap=false;
 async function fake(stage,ms,result){
  peak[stage]=Math.max(peak[stage],++running[stage]);
  if(running.asr&&running.deepseek)overlap=true;
  try{await sleep(ms);return result}finally{running[stage]--}
 }
 const ai={
  transcribe:({start,end})=>fake('asr',5,[{start,end,text:'本地测试'}]),
  review:({question})=>fake('deepseek',15,{rules:question.rubric.rules.map(r=>({title:r.title})),score:70})
 };
 let app;
 try{
  app=start({admin,dir,origin,operator:'QA',contact:'test@example.invalid',ai,limits});
  app.server.listen(0,host);await once(app.server,'listening');
  const port=app.server.address().port,owner=client(port);
  await owner('login',{code:admin,studio:true});await owner('me');
  const {cycleId}=await owner('cycle/start',{});
  const users=Array.from({length:count},(_,i)=>({
   auth:{username:'本地练习'+i,password:token(),studio:false},api:client(port),clientId:token()
  }));
  async function burst(name,action){
   const begin=performance.now();
   const results=await Promise.allSettled(users.map(async (u,i)=>{
    await action(u,i);return Math.round(performance.now()-begin)
   }));
   const times=results.filter(x=>x.status==='fulfilled').map(x=>x.value).sort((a,b)=>a-b);
   console.log(name,{ok:times.length,total:count,p95Ms:times[Math.ceil(times.length*.95)-1],lastMs:times.at(-1)});
   const failure=results.find(x=>x.status==='rejected');if(failure)throw failure.reason
  }
  await burst('register',u=>u.api('login',{...u.auth,action:'register'}));
  await burst('login',u=>u.api('login',{...u.auth,action:'password'}));
  await burst('consent',async u=>{
   const {user,notice,aiNotice}=await u.api('me');
   u.uid=user.id;
   await u.api('consent',{agree:true,audio:true,version:notice.version,hash:notice.hash,aiAccepted:true,aiHash:aiNotice.hash})
  });
  const audio=wav();
  await burst('questions',async u=>assert.equal((await u.api('questions')).length,300));
  let bodies=0,sending=0,peakSending=0,maxPosition=0;
  const upload=async u=>{
   const meta={studentId:u.uid,clientId:u.clientId,mode:'mock',duration,marks:[0,duration/3,2*duration/3],
    qs:['RG-028','ZH-001','ZZ-001'],versions:[1,1,1]};
   for(;;){
    const reply=await u.api('uploads/prepare',meta);
    if(u.id){assert.equal(reply.status,'saved');assert.equal(reply.id,u.id);return}
    if(reply.status==='ready'){
     bodies++;
     peakSending=Math.max(peakSending,++sending);
     try{u.id=(await u.api('recordings',meta,audio,reply.ticket)).id;assert.ok(u.id);return}
     finally{sending--}
    }
    assert.equal(reply.status,'queued');
    maxPosition=Math.max(maxPosition,reply.position);
    await sleep(reply.retryAfterMs*(1+0.15*Math.random()))
   }
  };
  await burst('prepare + upload',upload);
  console.log('upload admission',{bodies,peakSending,maxPosition,limit:limits.UPLOAD_CONCURRENCY,queueMax:limits.UPLOAD_QUEUE_MAX});
  assert.ok(maxPosition<=limits.UPLOAD_QUEUE_MAX);
  // Bound the *test client's* playback buffers for large files. All users
  // still start the upload workflow above at once, without a client gate.
  const playbackLimit=Math.min(count,Math.max(1,Math.floor(96*1024*1024/audio.length)));
  const playback=require('../lib/gate.cjs').createGate(playbackLimit,count,180000);
  await burst('playback (client limit '+playbackLimit+')',async u=>{
   const release=await playback.acquire();
   try{assert.ok((await u.api('audio/'+u.id)).equals(audio))}
   finally{release()}
  });
  await burst('duplicate + read',async u=>{
   await upload(u);
   assert.equal((await u.api('records/'+u.id)).ai.length,3)
  });
  await burst('mixed',async (u,i)=>{
   if(i%3===0)return u.api('login',{...u.auth,action:'password'});
   if(i%3===1)return upload(u);
   assert.equal((await u.api('questions')).length,300)
  });
  const end=Date.now()+90000;
  while(true){
   const {n}=app.store.get("SELECT COUNT(*) n FROM ai_tasks WHERE status='ready'");
   if(n===3*count)break;
   if(Date.now()>end||app.store.get("SELECT 1 FROM ai_tasks WHERE status='failed'"))throw Error('完成任务数 '+n+'/'+count*3);
   await sleep(100)
  }
  const stats=await owner('runtime');
  for(const stage of ['asr','deepseek']){
   assert.ok(peak[stage]<=stats[stage].limit);
   assert.equal(stats[stage].queued,0);
   assert.equal(stats[stage].completed,3*count)
  }
  assert.equal(bodies,count);
  assert.equal(stats.upload.running+stats.upload.queued,0);
  assert.equal(app.store.get('SELECT count(*) n FROM audio').n,0);
  assert.equal(app.store.get('SELECT count(*) n FROM audio_files').n,count);
  assert.equal(fs.readdirSync(path.join(dir,'recordings')).length,count);
  assert.equal(app.store.get('SELECT count(*) n FROM ai_tasks').n,count*3);
  console.log('模拟模型',{tasks:count*3,peak,overlap,bytesPerWav:audio.length});
  const closed=await owner('cycle/end',{cycleId,confirm:true});
  assert.equal(closed.verified,true);
  assert.equal(closed.removed.audio,count);
  assert.equal(fs.readdirSync(path.join(dir,'recordings')).length,0);
  console.log('verified cleanup',closed.removed.audio)
 }finally{
  if(app)await new Promise(resolve=>{app.server.close(resolve);app.server.closeAllConnections()});
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
