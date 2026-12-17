'use strict';
// Real loopback HTTP, cookies, original question bank and SQLite. Only ASR and the model are replaced.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const {start}=require('../server.cjs'),{loadBank}=require('../lib/bank.cjs');
const {token,hash,buildAiNotice,checkRelease}=require('../lib/store.cjs');
const all=loadBank(),qs=['RG-028','ZZ-001','ZH-001'],bank=qs.map(id=>all.find(q=>q.id===id));
const aiNotice=buildAiNotice(),choice=aiAccepted=>({aiAccepted,aiHash:aiNotice.hash});
const mock={mode:'mock',duration:12,marks:[0,3.5,8],qs,versions:[1,1,1]};
const wav=Buffer.alloc(44+12*16000);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
const lines=({start,end})=>[{text:'模拟作答'+start,start,end}];
const report=({question})=>({score:72,rules:question.rubric.rules.map(({title})=>({title})),summary:question.id+' 的参考点评'});
const retry=(id)=>'/records/'+id+'/ai-retry';
async function waitFor(api,id,...expected){
 let actual;
 const deadline=Date.now()+4000;
 do{
  const result=await api('/records/'+id);
  actual=result.ai.map(item=>item.status);
  if(actual.length===expected.length&&actual.every((s,i)=>s===expected[i]))return result;
  await sleep(10)
 }while(Date.now()<deadline);
 assert.deepEqual(actual,expected,'等待作答任务超时')
}
async function fixture(t,{enabled=true,transcribe=lines,review=report,limits={}}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-ai-http-'));
 // These ordering tests pause a single transcription or review slot.
 // The default multi-worker configuration is exercised in pipeline.test.cjs.
 const conf={dir,origin:'https://kkl.invalid',admin:token(),operator:'教研',contact:'test@example.invalid',
  limits:{AI_RETRY_MAX:0,ASR_WORKERS:1,DEEPSEEK_CONCURRENCY:1,...limits}};
 const calls={speech:[],reviews:[]};
 const ai={asrModel:'离线转写替身',reviewModel:'点评替身',
  transcribe:async input=>{calls.speech.push(input);return transcribe(input,calls.speech.length)},
  review:async input=>{calls.reviews.push(input);return review(input,calls.reviews.length)}
 };
 let app,port,now=Date.UTC(2026,11,16);
 async function close(){if(app?.server.listening)await new Promise(resolve=>app.server.close(resolve))}
 async function restart(on=true){
  await close();
  app=start({...conf,ai:on?ai:null},bank,()=>++now);
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  port=app.server.address().port
 }
 t.after(async()=>{await close();fs.rmSync(dir,{force:true,recursive:true})});
 await restart(enabled);
 async function login(code,studio=false){
  let cookie='';
  async function api(endpoint,body,expected=200,upload=false,ticket){
   const headers={host:'kkl.invalid',origin:conf.origin,cookie,'X-KKL':'1','X-Account':api.uid||'','Content-Type':upload?'audio/wav':'application/json'};
   if(upload)headers['X-Recording']=encodeURIComponent(JSON.stringify(body));
   if(ticket)headers['X-Upload-Ticket']=ticket;
   const {statusCode,headers:response,bytes}=await new Promise((resolve,reject)=>{
    const request=http.request({hostname:'127.0.0.1',port,path:'/api'+endpoint,method:body===undefined?'GET':'POST',headers},res=>{
     const chunks=[];res.on('data',b=>chunks.push(b));res.on('error',reject);
     res.on('end',()=>resolve({statusCode:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}))
    });
    request.on('error',reject);
    if(typeof upload==='function'){
     // The server's route handler has already validated the headers and is waiting for audio.
     app.server.once('request',()=>upload().then(()=>request.end(wav.subarray(44)),err=>{request.destroy();reject(err)}));
     request.write(wav.subarray(0,44))
    }else request.end(upload?wav:JSON.stringify(body))
   });
   assert.equal(statusCode,expected,endpoint+' HTTP '+statusCode+' '+(statusCode===expected?'':bytes.toString('utf8',0,150)));
   if(response['set-cookie'])cookie=response['set-cookie'][0].split(';')[0];
   return response['content-type']?.startsWith('application/json')?JSON.parse(bytes):bytes
  }
  await api('/login',{code,studio});
  const {user,notice}=await api('/me');api.uid=user.id;
  if(!studio){
   api.consent={agree:true,audio:true,hash:notice.hash,version:notice.version};
   api.accept=(accepted,status=200)=>api('/consent',{...api.consent,...(accepted===undefined?{}:choice(accepted))},status);
   api.choose=(accepted,status=200)=>api('/consent?choice=1',choice(accepted),status);
   api.submit=async(meta={},status=201,duringUpload=true)=>(await api('/recordings',{mode:'single',duration:12,marks:[0],qs:[qs[0]],versions:[1],studentId:user.id,clientId:token(),...meta},status,duringUpload)).id
  }
  return api
 }
 const admin=await login(conf.admin,true);
 const {cycleId}=await admin('/cycle/start',{});
 const invite=async(role='student')=>login((await admin('/invite',{role,count:1})).codes[0],role==='teacher');
 const teacher=await invite('teacher');
 return {admin,teacher,invite,cycleId,calls,restart,dir,advance:ms=>{now+=ms},get store(){return app.store},gate:()=>checkRelease(dir)}
}

const submission=student=>({...mock,studentId:student.uid,clientId:token()});
test('真实 HTTP 按名额排队再发送，旧客户端不能插队，掉线核对不重复保存，重启后能回放并撤回',async t=>{
 const f=await fixture(t,{limits:{UPLOAD_CONCURRENCY:1,UPLOAD_QUEUE_MAX:1}});
 const {admin,teacher,invite,dir,restart}=f;
 const a=await invite(),b=await invite(),c=await invite();
 const first=submission(a),second=submission(b),third=submission(c);
 const prepare='/uploads/prepare',send='/recordings';
 assert.equal((await a('/me')).uploadCacheKey,undefined);
 await a(prepare,first,403);await teacher(prepare,first,403);
 for(const s of [a,b,c])await s.accept(false);
 const me=await a('/me');
 assert.equal(me.uploadTickets,true);
 assert.match(me.uploadCacheKey,/^[a-f0-9]{64}$/);
 assert.notEqual((await b('/me')).uploadCacheKey,me.uploadCacheKey);
 assert.equal((await admin('/me')).uploadCacheKey,undefined);
 await b(prepare,first,409);
 const ready=await a(prepare,first);
 assert.equal(ready.status,'ready');
 assert.deepEqual(await a(prepare,first),ready);
 const waiting=await b(prepare,second);
 assert.equal(waiting.status,'queued');assert.equal(waiting.position,1);
 await c(prepare,third,429);
 await c(send,third,429,true);
 await b(send,second,409,true,ready.ticket);
 const {upload}=await admin('/runtime');
 assert.deepEqual([upload.limit,upload.active,upload.reserved,upload.queued,upload.queueMax],[1,0,1,1,1]);
 assert.equal(fs.readdirSync(path.join(dir,'recordings')).length,0);
 await a('/uploads/cancel',first);
 await a(send,first,409,true,ready.ticket);
 const permit=await b(prepare,second);
 assert.equal(permit.status,'ready');
 await c(prepare,third);
 const {id}=await b(send,second,201,async()=>{
  assert.equal((await b(prepare,second)).status,'uploading');
  const {upload}=await admin('/runtime');
  assert.equal(upload.active,1);assert.equal(upload.reserved,0)
 },permit.ticket);
 assert.deepEqual(await b(prepare,second),{status:'saved',id});
 assert.deepEqual(await b(send,second,200,true,permit.ticket),{id});
 assert.equal(f.store.get('SELECT COUNT(*) n FROM audio').n,0);
 assert.equal(f.store.get('SELECT COUNT(*) n FROM audio_files').n,1);
 assert.equal(f.store.get('SELECT COUNT(*) n FROM audio_pending').n,0);
 assert.equal((await c(prepare,third)).status,'ready');
 await c('/withdraw',{confirm:true});
 assert.equal((await admin('/runtime')).upload.running,0);
 await restart();
 assert.equal((await a('/me')).uploadCacheKey,me.uploadCacheKey);
 assert.deepEqual(await b(prepare,second),{status:'saved',id});
 assert.deepEqual(await b('/audio/'+id),wav);
 await a('/audio/'+id,undefined,404);
 await admin('/revoke',{studentId:b.uid,confirm:true});
 assert.deepEqual(fs.readdirSync(path.join(dir,'recordings')),[]);
 assert.equal(f.store.get('SELECT COUNT(*) n FROM audio_pending').n,0)
});

test('票据和作答绑定，排队期间新增的 AI 授权不追溯，清场释放名额并清空文件',async t=>{
 const {admin,invite,cycleId,dir,gate}=await fixture(t,{limits:{UPLOAD_CONCURRENCY:1}});
 const a=await invite(),b=await invite();
 await a.accept(true);await b.accept(false);
 const first=submission(a),second=submission(b);
 const ready=await a('/uploads/prepare',first);
 assert.equal((await b('/uploads/prepare',second)).status,'queued');
 await b.choose(true);
 await a('/recordings',{...first,duration:20},409,true,ready.ticket);
 assert.deepEqual(fs.readdirSync(path.join(dir,'recordings')),[]);
 const permit=await b('/uploads/prepare',second);
 const {id}=await b('/recordings',second,201,true,permit.ticket);
 assert.deepEqual((await b('/records/'+id)).ai,[]);
 await a('/uploads/prepare',first);
 await b('/uploads/prepare',submission(b));
 const closed=await admin('/cycle/end',{cycleId,confirm:true});
 assert.equal(closed.verified,true);assert.equal(closed.removed.audio,1);
 assert.equal(gate().verified,true);
 const {upload}=await admin('/runtime');
 assert.equal(upload.running+upload.queued,0);
 assert.deepEqual(fs.readdirSync(path.join(dir,'recordings')),[])
});

test('旧版考生升级仅补选一次，未选、拒绝、重新提交同一份历史录音均不补做 AI 点评',async t=>{
 const {admin,teacher,invite,restart,calls}=await fixture(t,{enabled:false});
 const s=await invite();
 const off=await s('/me');assert.equal(off.aiEnabled,false);assert.equal(off.aiNotice,null);
 const first=await s.accept();
 const clientId=token(),old=await s.submit({clientId});
 await s.choose(true,409);
 await restart();
 const me=await s('/me');
 assert.equal(me.aiEnabled,true);assert.equal(me.user.aiAccepted,null);
 assert.equal(me.notice.hash,off.notice.hash);assert.equal(me.user.acceptedAt,first.at);
 assert.equal(hash(me.aiNotice.document),me.aiNotice.hash);
 const undecided=await s.submit();
 await s.choose(false);
 const denied=await s.submit();
 await s.accept(true); // replay of the original submit must not reverse an explicit refusal
 assert.equal((await s('/me')).user.aiAccepted,false);
 const [receipt]=await admin('/consents');
 assert.equal(receipt.aiAccepted,false);assert.equal(receipt.aiDocument,aiNotice.document);
 assert.equal(receipt.at,first.at);assert.equal(receipt.document,off.notice.document);
 await s.choose(true);
 assert.equal(await s.submit({clientId},200),old);
 for(const id of [old,undecided,denied]){
  assert.deepEqual((await s('/records/'+id)).ai,[]);
  await teacher(retry(id),{qid:qs[0]},409)
 }
 const next=await s.submit();
 await waitFor(s,next,'ready');
 assert.equal(calls.reviews.length,1);assert.equal(calls.speech.length,1);
 const [after]=await admin('/consents');
 assert.equal(after.aiAccepted,true);assert.equal(after.aiHash,aiNotice.hash);assert.ok(after.aiAt>receipt.aiAt);
 assert.equal(after.at,first.at);assert.equal(after.hash,off.notice.hash);
 await s.choose(true);assert.equal((await admin('/consents'))[0].aiAt,after.aiAt)
});

test('首次明确授权须核验说明和身份，学员只看到自己的作答、转写和报告，老师可复核',async t=>{
 const {admin,teacher,invite,calls}=await fixture(t);
 const a=await invite(),b=await invite();
 await a.choose(true,403);await teacher('/ai-choice',choice(true),403);
 await a('/consent',{...a.consent,...choice(true),aiHash:'过期版本'},409);
 await a.accept('true',409);await a.submit({},403);
 assert.equal((await admin('/consents')).length,0);
 await a.accept(true);await b.accept(false);
 await a('/ai-choice',{aiAccepted:true},409);await b.choose('false',409);
 await b.submit({studentId:a.uid},409);
 const id=await a.submit(),id2=await b.submit();
 const answer=await waitFor(a,id,'ready'),[ai]=answer.ai;
 assert.equal(ai.report.score,72);assert.equal(ai.report.rules.length,bank[0].rubric.rules.length);
 assert.equal(ai.segments[0].text,'模拟作答0');assert.equal(ai.asrModel,undefined);assert.equal(ai.reviewModel,undefined);
 assert.equal(ai.problem,undefined);assert.equal(ai.canRetry,undefined);
 assert.equal(calls.reviews.length,1);assert.equal(calls.speech.length,1);
 const input=calls.reviews[0];
 assert.deepEqual(Object.keys(input).sort(),['question','segments','signal']);
 assert.deepEqual(Object.keys(input.question).sort(),['body','id','kind','rubric']);assert.equal(input.question.rubric.trial,undefined);
 assert.deepEqual(input.segments,ai.segments);assert.equal(JSON.stringify(input).includes(a.uid),false);
 assert.ok(Buffer.from(calls.speech[0].data).equals(wav));
 assert.deepEqual((await b('/records')).map(x=>x.id),[id2]);assert.deepEqual((await b('/records?id='+id2)).ai,[]);
 await b('/records/'+id,undefined,404);await b('/records?id='+id,undefined,404);await b('/audio/'+id,undefined,404);
 await b(retry(id),{qid:qs[0]},403);await a(retry(id),{qid:qs[0]},403);
 await teacher('/consents',undefined,403);await a('/consents',undefined,403);
 const tRec=(await teacher('/records/'+id)).ai[0];
 assert.equal(tRec.canRetry,false);assert.equal(tRec.reviewModel,'点评替身');
 await teacher('/records/'+id+'/review',{qid:qs[0],score:82,text:'老师复核结果'});
 const reviewed=await a('/records?id='+id);
 assert.equal(reviewed.reviews[0].score,82);assert.equal(reviewed.ai[0].report.score,72)
});

test('分段上传中途才授权或关停后再次授权，均不能让在途的原录音进入 AI',async t=>{
 const {invite,calls,teacher}=await fixture(t);
 const s=await invite();await s.accept(false);
 const late=await s.submit({},201,()=>s.choose(true));
 const changed=await s.submit({},201,async()=>{await s.choose(false);await s.choose(true)});
 const valid=await s.submit({},201,()=>s.choose(true)); // repeated positive selection is idempotent
 await waitFor(s,valid,'ready');
 for(const id of [late,changed])assert.deepEqual((await s('/records/'+id)).ai,[]);
 assert.equal(calls.speech.length,1);assert.equal(calls.reviews.length,1);
 await s.submit({},403,()=>s('/withdraw',{confirm:true}));
 assert.deepEqual(await teacher('/records'),[])
});

test('模考按真实切题秒数分别转写，原题细则锁版，缺失分界和无语音均不评分',async t=>{
 const pause=Promise.withResolvers();
 const {teacher,invite,calls}=await fixture(t,{transcribe:async({start,end},attempt)=>{
  if(attempt===1)await pause.promise;
  if(attempt===4)return [];
  return [{start:start-.05,end:end+.1,text:'  第'+attempt+'段  '}]
 }});
 const s=await invite();await s.accept(true);
 await s.submit({...mock,marks:[0,7,3]},400);
 const id=await s.submit(mock);
 await waitFor(s,id,'transcribing','queued','queued');
 const {rubric}=await teacher('/questions/'+qs[0]);
 await teacher('/questions/'+qs[0],{version:1,note:'转写期间发布新版本',rubric:{...rubric,focus:'修订后的评分要求'}});
 pause.resolve();
 const result=await waitFor(s,id,'ready','ready','ready');
 assert.deepEqual(calls.speech.map(({start,end,duration})=>[start,end,duration]),[[0,3.5,12],[3.5,8,12],[8,12,12]]);
 assert.deepEqual(calls.reviews.map(x=>x.question.id),qs);
 assert.deepEqual(calls.reviews.map(x=>x.question.rubric.focus),bank.map(q=>q.rubric.focus));
 assert.deepEqual(result.versions,[1,1,1]);
 for(const [i,a] of result.ai.entries()){
  assert.equal(a.qid,qs[i]);assert.equal(a.report.summary,qs[i]+' 的参考点评');
  assert.deepEqual(a.segments,[{id:1,start:mock.marks[i],end:mock.marks[i+1]??12,text:'第'+(i+1)+'段'}])
 }
 const short=await s.submit({...mock,marks:[0,4],versions:[2,1,1]});
 const reduced=await waitFor(s,short,'empty','ready','empty');
 assert.deepEqual(calls.speech.slice(3).map(({start,end})=>[start,end]),[[0,4],[4,12]]);
 for(const i of [0,2])assert.equal(reduced.ai[i].report,null);
 await teacher(retry(short),{qid:qs[2]},409);
 const latest=await s.submit({versions:[2]});await waitFor(s,latest,'ready');
 assert.equal(calls.reviews.at(-1).question.rubric.focus,'修订后的评分要求');
 assert.equal(calls.reviews.length,5)
});

test('点评失败不泄露服务原文，老师可只重试失败题并复用转写，失败四次后停止',async t=>{
 const {teacher,invite,calls}=await fixture(t,{
  transcribe:(input,count)=>{if(count>=4)throw Error('不应出现在前端的转写异常');return lines(input)},
  review:(input,count)=>{if(count===2)throw Object.assign(Error('不应出现在前端的点评异常'),{code:'COACH_TIMEOUT'});return report(input)}
 });
 const s=await invite();await s.accept(true);
 const id=await s.submit(mock);
 const seen=await waitFor(teacher,id,'ready','failed','ready');
 assert.equal(seen.ai[1].problem,'COACH_TIMEOUT');assert.equal(seen.ai[1].canRetry,true);
 assert.equal(seen.ai[1].segments.length,1);assert.equal(seen.ai[1].report,null);
 const own=await s('/records/'+id);
 assert.doesNotMatch(JSON.stringify(own),/COACH_TIMEOUT|不应出现在前端/);
 assert.doesNotMatch(JSON.stringify(seen),/不应出现在前端/);
 await teacher(retry(id),{qid:qs[0]},409);await teacher(retry(id),{qid:qs[1]});
 const fixed=await waitFor(s,id,'ready','ready','ready');
 assert.deepEqual(fixed.ai.map(x=>x.attempts),[1,2,1]);assert.equal(calls.speech.length,3);
 assert.equal(calls.reviews.length,4);assert.equal(calls.reviews.at(-1).question.id,qs[1]);
 assert.deepEqual(calls.reviews.at(-1).segments,calls.reviews[1].segments);
 await teacher(retry(id),{qid:qs[1]},409);
 const broken=await s.submit();
 for(let attempt=1;attempt<=4;attempt++){
  const {ai:[task]}=await waitFor(teacher,broken,'failed');
  assert.equal(task.attempts,attempt);assert.equal(task.problem,'INVALID');
  assert.equal(task.canRetry,attempt<4);assert.deepEqual(task.segments,[]);
  await teacher(retry(broken),{qid:qs[0]},attempt<4?200:409)
 }
 assert.equal(calls.speech.length,7);assert.equal(calls.reviews.length,4)
});

test('关闭 AI 中断处理中及排队的任务，完成的报告仍在，重开不处理旧录音',async t=>{
 const pause=Promise.withResolvers();
 const {teacher,invite,calls}=await fixture(t,{review:async(input,count)=>{if(count===2)await pause.promise;return report(input)}});
 const s=await invite();await s.accept(true);
 const id=await s.submit(mock);
 const paused=await waitFor(s,id,'ready','reviewing','queued');
 assert.equal(paused.ai[2].segments.length,1); // ASR can finish while review 2 is blocked.
 await s.choose(false);
 assert.equal(calls.reviews[1].signal.aborted,true);
 const disabled=await waitFor(teacher,id,'ready','failed','failed');
 assert.equal(disabled.ai[0].report.score,72);
 for(const task of disabled.ai.slice(1)){
  assert.equal(task.problem,'CANCELLED');assert.equal(task.report,null);assert.deepEqual(task.segments,[]);assert.equal(task.canRetry,false)
 }
 const during=await s.submit();
 await s.choose(true);await teacher(retry(id),{qid:qs[1]},409);
 pause.resolve(); // Even a non-cooperative provider returning now must not write anything.
 const next=await s.submit();await waitFor(s,next,'ready');
 assert.deepEqual((await s('/records/'+during)).ai,[]);
 assert.equal((await s('/records/'+id)).ai[1].report,null);
 assert.equal(calls.speech.length,4);assert.equal(calls.reviews.length,3)
});

test('考生撤回、管理员移除、整轮清理均中止在途任务，迟到的结果跨批次也不会写回',{timeout:15000},async t=>{
 const waits=[Promise.withResolvers(),Promise.withResolvers(),Promise.withResolvers()];
 const started=waits.map(()=>Promise.withResolvers());
 const {admin,teacher,invite,cycleId,calls,gate}=await fixture(t,{transcribe:async(input,count)=>{
  if(count<=waits.length){
   started[count-1].resolve();
   await waits[count-1].promise
  }
  return lines(input)
 }});
 const owners=[];
 for(let i=0;i<3;i++){
  const student=await invite();await student.accept(true);
  const id=await student.submit(mock);
  // The transcribing status includes asynchronous audio reads. Wait for the
  // provider itself so this test covers cancellation during actual inference.
  await started[i].promise;
  await waitFor(student,id,'transcribing','queued','queued');
  assert.equal(gate().remaining.aiTasks,3);assert.equal(gate().remaining.aiChoices,1);
  if(!i)await student('/withdraw',{confirm:true});
  else if(i===1)await admin('/revoke',{studentId:student.uid,confirm:true});
  else{
   const closed=await admin('/cycle/end',{confirm:true,cycleId});
   assert.equal(closed.removed.aiChoices,1);assert.equal(closed.removed.aiTasks,3);
   assert.equal(closed.removed.audio,1);assert.ok(closed.verified);
   assert.ok(Object.values(closed.remaining).every(n=>n===0));
   assert.equal(gate().verified,true);
   await admin('/cycle/start',{})
  }
  assert.equal(calls.speech[i].signal.aborted,true);
  assert.equal(gate().remaining.aiTasks,0);assert.equal(gate().remaining.aiChoices,0);
  await student('/records',undefined,401);await teacher('/records/'+id,undefined,404);
  owners.push(id);
  waits[i].resolve()
 }
 const next=await invite();await next.accept(true);
 const final=await next.submit();await waitFor(next,final,'ready');
 assert.equal(calls.reviews.length,1);assert.deepEqual((await teacher('/records')).map(x=>x.id),[final]);
 for(const id of owners)await teacher('/audio/'+id,undefined,404)
});

test('服务重启后续跑中断任务，复用落盘转写，不重复生成已完成的报告',async t=>{
 const pause=Promise.withResolvers();
 const {invite,restart,calls}=await fixture(t,{review:async(input,count)=>{if(count===2)await pause.promise;return report(input)}});
 const s=await invite();await s.accept(true);
 const id=await s.submit(mock);
 await waitFor(s,id,'ready','reviewing','queued');
 await restart();assert.equal(calls.reviews[1].signal.aborted,true);pause.resolve();
 const result=await waitFor(s,id,'ready','ready','ready');
 assert.deepEqual(result.ai.map(x=>x.attempts),[1,2,1]);
 assert.equal(calls.speech.length,3);
 assert.deepEqual(calls.reviews.map(x=>x.question.id).sort(),[...qs,qs[1]].sort());
 assert.deepEqual(result.ai.map(x=>x.qid),qs);
 await restart();await waitFor(s,id,'ready','ready','ready');
 assert.equal(calls.speech.length,3);assert.equal(calls.reviews.length,4)
});

test('工作台可查询结构化练习全链路 Trace，并用修改后草稿细则对真实作答做只读试评',async t=>{
 const {teacher,invite,calls}=await fixture(t);
 const a=await invite();
 await a.accept(true);
 const rid=await a.submit();
 await waitFor(a,rid,'ready');
 // 1) 结构化全链路 Trace
 const trList=await teacher('/traces');
 assert.equal(trList.length,1);
 assert.equal(trList[0].recordId,rid);
 const task=trList[0].tasks[0];
 assert.equal(task.qid,qs[0]);
 assert.equal(task.status,'ready');
 assert.equal(task.segmentCount,1);
 assert.ok(Number.isFinite(task.trace.asrMs));
 assert.ok(Number.isFinite(task.trace.reviewMs));
 assert.ok(Number.isFinite(task.trace.totalMs));
 // 2) 用未发版草稿对真实录音跑只读试评（不修改考生原记录）
 const qObj=await teacher('/questions/'+qs[0]);
 const draftRubric={...qObj.rubric,focus:'草稿试评新焦点'};
 const dry=await teacher('/questions/'+qs[0]+'/dry-run',{recordId:rid,rubric:draftRubric});
 assert.equal(dry.ok,true);
 assert.equal(dry.baseVersion,1);
 assert.equal(dry.baseReport.score,72);
 assert.equal(dry.report.score,72);
 assert.equal(calls.reviews.at(-1).question.rubric.focus,'草稿试评新焦点');
 // 考生原记录与题库版本号均未被改写
  assert.equal((await teacher('/questions/'+qs[0])).version,1);
  // 3) 两个已发布版本 A/B 对比：A 复用原评报告，B 按 V2 细则重新点评
  await teacher('/questions/'+qs[0],{version:1,note:'A/B 对比用 V2',rubric:{...qObj.rubric,focus:'V2 新焦点'}});
  const before=calls.reviews.length;
  const ab=await teacher('/questions/'+qs[0]+'/dry-run',{recordId:rid,leftVersion:1,rightVersion:2});
  assert.equal(ab.leftVersion,1);assert.equal(ab.rightVersion,2);
  assert.equal(ab.leftReport.score,72);assert.ok(ab.rightReport);
  assert.equal(ab.leftRubric.focus,qObj.rubric.focus);assert.equal(ab.rightRubric.focus,'V2 新焦点');
  assert.equal(calls.reviews.length,before+1,'A 为原评版本时只调用一次点评');
  assert.equal(calls.reviews.at(-1).question.rubric.focus,'V2 新焦点');
  // 反向对比：两版都不是原评报告时各跑一次
  const ba=await teacher('/questions/'+qs[0]+'/dry-run',{recordId:rid,leftVersion:2,rightVersion:1});
  assert.equal(ba.leftVersion,2);assert.equal(ba.rightVersion,1);
  assert.equal(calls.reviews.length,before+3);
});

test('考生每日 AI 练习额度限制、模考剩余不足拦截，以及北京时间次日 00:00 自动重置',async t=>{
 const {admin,invite,advance}=await fixture(t,{limits:{DAILY_AI_LIMIT:3}});
 const s=await invite();
 await s.accept(true);
 const q0=(await s('/me')).user.quota;
 assert.equal(q0.used,0);assert.equal(q0.limit,3);assert.equal(q0.remaining,3);
 assert.deepEqual(await s('/quota'),q0);
 // 1) 单题提交消耗 1 题次
 await s.submit();
 const q1=await s('/quota');
 assert.equal(q1.used,1);assert.equal(q1.remaining,2);
 // 2) 仅剩 2 题次时，3 题模考在 prepare 阶段即被 429 拦截且不扣额度
 const mockErr=await s('/uploads/prepare',{...mock,studentId:s.uid,clientId:token()},429);
 assert.match(mockErr.error,/剩余额度仅剩 2 题次.*模考/);
 assert.equal((await s('/quota')).used,1);
 // 3) 再提交 2 次单题达到上限 3/3
 await s.submit();
 await s.submit();
 const q3=await s('/quota');
 assert.equal(q3.used,3);assert.equal(q3.remaining,0);
 // 4) 达到上限后，单题 prepare 和 recordings 均返回 429
 const overErr=await s('/uploads/prepare',{mode:'single',duration:12,marks:[0],qs:[qs[0]],versions:[1],studentId:s.uid,clientId:token()},429);
 assert.match(overErr.error,/今日 AI 练习额度已用完/);
 await s.submit({},429);
 // 5) 跨过北京时间次日 00:00 后自动重置额度，可继续提交
 advance(86400000);
 const qNext=await s('/quota');
 assert.equal(qNext.used,0);assert.equal(qNext.remaining,3);assert.notEqual(qNext.day,q3.day);
 const ridNext=await s.submit();
 assert.ok(ridNext);
 assert.equal((await s('/quota')).used,1);
 // 6) 管理员 /accounts 接口附带每个考生的今日额度
 const accs=await admin('/accounts');
 const stu=accs.find(m=>m.id===s.uid);
 assert.equal(stu.quota.used,1);assert.equal(stu.quota.limit,3);assert.equal(stu.quota.remaining,2);
});

test('同题复刷自动向点评引擎传入上次观察点档位与改进建议（不含总分）',async t=>{
 const {invite,calls}=await fixture(t,{
  review:({question,previous})=>({
   score:previous?86:66,
   validity:'normal',
   followUp:previous?'上次建议已落实。':'',
   rules:question.rubric.rules.map(({title},i)=>({name:title,level:previous?3:(i===0?2:3),reason:'ok',evidence:[1]})),
   gaps:previous?[]:[{title:'展开偏浅',ruleIndex:1,reason:'缺细节',next:'补充具体调研步骤',evidence:[1]}],
   strengths:[{title:'立意准确',reason:'ok',next:'保持',evidence:[1]}],
   summary:'ok'
  })
 });
 const s=await invite();
 await s.accept(true);
 const rid1=await s.submit();
 await waitFor(s,rid1,'ready');
 assert.equal(calls.reviews[0].previous,undefined,'首次作答不传 previous');
 const rid2=await s.submit();
 await waitFor(s,rid2,'ready');
 const prev=calls.reviews[1].previous;
 assert.ok(prev,'同题二刷自动附带 previous');
 assert.equal(prev.score,undefined);
 assert.equal(prev.gaps[0].title,'展开偏浅');
 assert.equal(prev.rules[0].level,2);
});
