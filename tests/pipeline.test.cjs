'use strict';
// Real temporary SQLite jobs. No sockets, real recordings, models or API keys.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:sleep,setImmediate:tick}=require('node:timers/promises');
const {openDb}=require('../lib/store.cjs');
const {loadConfig}=require('../lib/config.cjs');
const {install}=require('../lib/auto.cjs');

const lines=({data,start,end})=>[{start,end,text:Buffer.from(data).toString()+':'+start}];
const report=({question,segments})=>({rules:question.rubric.rules,summary:segments[0].text});
const fakeError=code=>Object.assign(Error('do not expose raw diagnostics'),{code});
async function waitFor(predicate,ms=3000){
 const until=Date.now()+ms;
 while(!predicate()){
  if(Date.now()>until)assert.fail('等待任务状态超时');
  await sleep(4)
 }
}
function fixture(t,limits={},provider={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-queue-'));
 const ai={transcribe:lines,review:report,...provider};
 const config=loadConfig(limits);
 const getQ=(id,v)=>({id,body:'Q'+v,rubric:{rules:Array(7).fill(id)}});
 let store,auto;
 function restart(){
  auto?.close();
  store?.db.close();
  store=openDb(dir);
  auto=install(store,ai,getQ,Date.now,config)
 }
 t.after(()=>{auto?.close();store?.db.close();fs.rmSync(dir,{recursive:true,force:true})});
 restart();
 store.begin(Date.now(),{operator:'测试',contact:'test@example.invalid'});
 function add(rid,uid=rid,n=1){
  const qs=Array.from({length:n},(_,i)=>'q'+i);
  if(!auto.choice(uid)){
   store.run("INSERT OR IGNORE INTO members VALUES(?,?,'student',?)",uid,uid,uid);
   store.run("INSERT OR IGNORE INTO consents VALUES(?,'1','test',?,NULL,'test')",uid,Date.now());
   auto.setChoice(uid,true)
  }
  store.run('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)',rid,uid,rid,Date.now(),n===1?'single':'mock',n,
   JSON.stringify(qs),JSON.stringify(qs.map(()=>1)),JSON.stringify(qs.map((_,i)=>i)),'audio/wav',rid.length);
  store.run('INSERT INTO audio VALUES(?,?)',rid,Buffer.from(rid));
  auto.enqueue(uid,rid,qs)
 }
 return {get auto(){return auto},get store(){return store},restart,add,
  job:rid=>store.get('SELECT * FROM ai_tasks WHERE rid=?',rid)}
}

test('300 份三题模考共 900 项，未配置时转写并行 2 路，点评配置 4 路，同题只处理一次',async t=>{
 const blocker=Promise.withResolvers();
 let transcribing=0,maxAsr=0,reviewing=0,maxReviews=0;
 const speech=new Set(),reviews=new Set();
 const f=fixture(t,{DEEPSEEK_CONCURRENCY:4},{
  async transcribe(job){
   maxAsr=Math.max(maxAsr,++transcribing);
   const result=lines(job);
   assert.ok(!speech.has(result[0].text));
   speech.add(result[0].text);
   await tick();transcribing--;return result
  },
  async review(job){
   maxReviews=Math.max(maxReviews,++reviewing);
   assert.ok(!reviews.has(job.segments[0].text));
   reviews.add(job.segments[0].text);
   await blocker.promise;reviewing--;return report(job)
  }
 });
 f.store.tx(()=>{
  for(let i=0;i<300;i++)f.add('r'+i,'u'+i,3);
  f.auto.enqueue('u0','r0',['q0','q1','q2'])
 });
 assert.equal(f.auto.stats().asr.queued,900);
 await waitFor(()=>f.auto.stats().asr.completed===900,20000);
 const busy=f.auto.stats();
 assert.equal(busy.deepseek.running,4);
 assert.equal(busy.deepseek.queued,896);
 assert.equal(maxAsr,2);
 assert.equal(maxReviews,4);
 blocker.resolve();
 await waitFor(()=>f.auto.stats().deepseek.completed===900,20000);
 assert.equal(speech.size,900);
 assert.deepEqual(reviews,speech);
 assert.equal(f.store.get("SELECT COUNT(*) n FROM ai_tasks WHERE status='ready'").n,900);
 assert.equal(f.auto.stats().deepseek.running,0)
});

test('模型热身时不消耗重试次数，转写队列满时保留录音并允许稍后人工重试',async t=>{
 let ready=0,notify;
 const f=fixture(t,{ASR_WORKERS:1,ASR_QUEUE_MAX:1},{available:()=>ready,onAvailable:fn=>{notify=fn}});
 f.add('a');f.add('b');f.add('c');
 await tick();
 assert.equal(f.job('a').attempts,0);
 assert.equal(f.job('b').status,'queued');
 assert.equal(f.job('c').problem,'ASR_QUEUE_FULL');
 assert.equal(f.auto.retry('c','q0'),false);
 assert.match(f.auto.list('c','c',false).c[0].message,/队列已满/);
 assert.equal(f.store.get('SELECT COUNT(*) n FROM audio').n,3);
 ready=1;notify();
 await waitFor(()=>f.job('b').status==='ready');
 assert.equal(f.auto.retry('c','q0'),true);
 assert.equal(f.auto.retry('c','q0'),false);
 await waitFor(()=>f.job('c').status==='ready');
 assert.equal(f.job('c').attempts,1)
});

test('点评队列满时放缓转写，恢复后继续处理积压任务',async t=>{
 const hold=Promise.withResolvers();
 const f=fixture(t,{ASR_WORKERS:4,DEEPSEEK_CONCURRENCY:1,DEEPSEEK_QUEUE_MAX:1},{
  async review(input){await hold.promise;return report(input)}
 });
 for(let i=0;i<8;i++)f.add('item'+i);
 await waitFor(()=>f.auto.stats().deepseek.running===1);
 const {asr,deepseek}=f.auto.stats();
 assert.equal(asr.completed,2);
 assert.equal(asr.queued,6);
 assert.equal(deepseek.queued,1);
 hold.resolve();
 await waitFor(()=>f.auto.stats().deepseek.completed===8);
 assert.equal(f.auto.stats().asr.failed,0)
});

test('两道转写和两道点评同时进行时，撤回授权取消该用户所有在途和排队任务',async t=>{
 const hold=Promise.withResolvers(),signals=[];
 let calls=0;
 const f=fixture(t,{ASR_WORKERS:2,DEEPSEEK_CONCURRENCY:2},{
  async transcribe(input){
   if(++calls>2&&calls<=4){signals.push(input.signal);await hold.promise}
   return lines(input)
  },
  async review(input){
   if(input.segments[0].text.startsWith('item')){signals.push(input.signal);await hold.promise}
   return report(input)
  }
 });
 for(let i=0;i<6;i++)f.add('item'+i,'A');
 f.add('separate','B');
 await waitFor(()=>signals.length===4);
 f.auto.setChoice('A',false);
 assert.ok(signals.every(signal=>signal.aborted));
 // Abandoned providers do not block the other student's work.
 await waitFor(()=>f.job('separate').status==='ready');
 f.auto.setChoice('A',true);
 hold.resolve();await tick();
 const rows=f.store.all("SELECT * FROM ai_tasks WHERE rid LIKE 'item%'");
 assert.equal(rows.length,6);
 assert.ok(rows.every(r=>r.problem==='CANCELLED'&&r.status==='failed'&&!r.report&&!r.segments));
 assert.equal(calls,5)
});

test('转写和点评独立重试，重启时保留退避时刻和已完成转写',async t=>{
 let transcriptions=0,reviews=0;
 const f=fixture(t,{AI_RETRY_MAX:1,AI_RETRY_DELAY_MS:100},{
  transcribe(input){
   if(++transcriptions===1)throw fakeError('ASR_UNAVAILABLE');
   return lines(input)
  },
  review(input){
   if(++reviews===1)throw fakeError('COACH_HTTP_429');
   return report(input)
  }
 });
 f.add('a');
 await waitFor(()=>f.auto.stats().deepseek.retried===1);
 assert.equal(f.auto.stats().asr.retried,1);
 const paused=f.job('a');
 assert.ok(paused.segments);
 assert.equal(paused.status,'queued');
 assert.ok(paused.retryAt>0);
 f.restart();
 assert.equal(f.job('a').retryAt,paused.retryAt);
 await waitFor(()=>f.job('a').status==='ready');
 assert.equal(transcriptions,2);
 assert.equal(reviews,2);
 assert.equal(f.job('a').attempts,1)
});

test('自动重试次数有界，只重试临时错误，内部错误文本不会写入作答',async t=>{
 let calls=0;
 const f=fixture(t,{AI_RETRY_MAX:2,AI_RETRY_DELAY_MS:10},{
  transcribe(input){
   if(Buffer.from(input.data).toString()==='bad')throw fakeError('ASR_DECODE');
   return lines(input)
  },
  review(){calls++;throw fakeError('COACH_NETWORK')}
 });
 f.add('bad');f.add('other');
 await waitFor(()=>f.job('other').status==='failed');
 const stats=f.auto.stats();
 assert.equal(stats.asr.retried,0);assert.equal(stats.asr.failed,1);
 assert.equal(stats.deepseek.retried,2);assert.equal(stats.deepseek.failed,1);
 assert.equal(calls,3);
 assert.equal(f.job('other').problem,'COACH_NETWORK');
 assert.doesNotMatch(JSON.stringify(f.auto.list(null,null,true)),/raw diagnostics/);
 assert.doesNotMatch(JSON.stringify(f.auto.list('other',null,false)),/COACH_NETWORK/)
});

test('超时会释放两个阶段的名额，晚到的结果不会覆盖任务状态',async t=>{
 const slowSpeech=Promise.withResolvers(),slowReview=Promise.withResolvers(),signals=[];
 const f=fixture(t,{ASR_WORKERS:2,ASR_TIMEOUT_SECONDS:1,DEEPSEEK_TIMEOUT_SECONDS:1,AI_RETRY_MAX:0},{
  async transcribe(input){
   if(Buffer.from(input.data).toString()==='a'){signals.push(input.signal);await slowSpeech.promise}
   return lines(input)
  },
  async review(input){
   if(input.segments[0].text==='b:0'){signals.push(input.signal);await slowReview.promise}
   return report(input)
  }
 });
 f.add('a');f.add('b');
 await waitFor(()=>f.job('a').status==='failed'&&f.job('b').status==='failed');
 assert.equal(signals.length,2);assert.ok(signals.every(s=>s.aborted));
 assert.equal(f.auto.stats().asr.running,0);assert.equal(f.auto.stats().deepseek.running,0);
 f.add('c');await waitFor(()=>f.job('c').status==='ready');
 slowSpeech.resolve();slowReview.resolve();await tick();
 assert.equal(f.job('a').problem,'ASR_TIMEOUT');
 assert.equal(f.job('b').problem,'COACH_TIMEOUT');
 assert.ok(f.job('b').segments);assert.equal(f.job('b').report,null)
});

test('旧表升级后续跑中断的点评，不重复发送已完成题或重新转写',async t=>{
 const f=fixture(t,{},{
  transcribe(){throw Error('unexpected transcription')}
 });
 f.add('in-progress');f.add('completed');
 // Emulate the schema on disk before retry scheduling, including an interrupted
 // review and a completed report. No event loop turn before the restart.
 f.store.db.exec(`DROP INDEX ai_due;
  ALTER TABLE ai_tasks DROP COLUMN retries;
  ALTER TABLE ai_tasks DROP COLUMN retryAt;`);
 f.store.run("UPDATE ai_tasks SET attempts=1,segments=?,status='reviewing'",JSON.stringify([{id:1,text:'old',start:0,end:1}]));
 f.store.run("UPDATE ai_tasks SET report=?,status='ready' WHERE rid='completed'",JSON.stringify({summary:'previous'}));
 f.restart();
 await waitFor(()=>f.job('in-progress').status==='ready');
 assert.equal(f.job('in-progress').attempts,2);
 assert.equal(JSON.parse(f.job('in-progress').report).summary,'old');
 assert.equal(JSON.parse(f.job('completed').report).summary,'previous');
 assert.equal(f.auto.stats().deepseek.completed,1);
 assert.equal(f.auto.stats().asr.completed,0);
 assert.equal(f.store.get('PRAGMA foreign_key_check'),undefined)
});

test('同一模考并发三题只读一次录音，另一份录音和后续重试分别读取',async t=>{
 const hold=Promise.withResolvers(),reads=[],inputs=[];
 const f=fixture(t,{ASR_WORKERS:4},{
  async transcribe(input){
   inputs.push(input);
   await hold.promise;
   if(inputs[0]===input)throw fakeError('ASR_DECODE');
   return lines(input)
  }
 });
 f.store.readAudio=async rid=>{
  reads.push(rid);await tick();
  return Buffer.from(rid)
 };
 f.add('mock','student',3);
 f.add('second','student');
 await waitFor(()=>inputs.length===4);
 assert.deepEqual(reads,['mock','second']);
 assert.deepEqual(inputs.map(x=>x.start),[0,1,2,0]);
 assert.ok(inputs.slice(0,3).every(x=>x.data===inputs[0].data));
 assert.equal(inputs[3].data.toString(),'second');
 hold.resolve();
 await waitFor(()=>f.auto.stats().deepseek.completed===3);
 assert.equal(f.auto.retry('mock','q0'),true);
 await waitFor(()=>f.auto.stats().deepseek.completed===4);
 assert.deepEqual(reads,['mock','second','mock']);
 assert.notEqual(inputs[4].data,inputs[0].data)
});

test('读取期间为就绪的进程预留名额，撤回后立即释放，迟到的音频不进入模型',async t=>{
 const delayed=Promise.withResolvers(),reads=[],sent=[];
 let notify,slowRead;
 const f=fixture(t,{ASR_WORKERS:4},{
  available:()=>1,onAvailable:fn=>{notify=fn},
  transcribe(input){sent.push(input.data.toString());return lines(input)}
 });
 f.store.readAudio=async(rid,signal)=>{
  reads.push(rid);
  if(rid==='slow'){slowRead=signal;await delayed.promise}
  return Buffer.from(rid)
 };
 f.add('slow','first',3);
 f.add('next','second');
 await tick();
 notify();await tick();
 assert.deepEqual(reads,['slow']);
 assert.equal(f.auto.stats().asr.running,1);
 f.auto.setChoice('first',false);
 await waitFor(()=>f.job('next').status==='ready');
 assert.equal(slowRead.aborted,true);
 delayed.resolve();await tick();
 assert.deepEqual(reads,['slow','next']);
 assert.deepEqual(sent,['next']);
 assert.equal(f.job('slow').problem,'CANCELLED');
 assert.equal(f.auto.stats().asr.running,0)
});

test('共用读取时先启动的一题超时不会取消后两题，最后一位退出才取消排队',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const delayed=Promise.withResolvers(),signals=[];
 let notify,available=1;
 const f=fixture(t,{ASR_WORKERS:3,ASR_TIMEOUT_SECONDS:1,AI_RETRY_MAX:0},{
  available:()=>available,onAvailable:fn=>{notify=fn}
 });
 f.store.readAudio=(rid,signal)=>{signals.push(signal);return delayed.promise};
 f.add('mock','student',3);
 await tick();
 t.mock.timers.tick(500);
 available=3;notify();await tick();
 assert.equal(f.auto.stats().asr.running,3);
 assert.equal(signals.length,1);
 t.mock.timers.tick(500);await tick();
 assert.equal(f.job('mock').problem,'ASR_TIMEOUT');
 assert.equal(f.auto.stats().asr.running,2);
 assert.equal(signals[0].aborted,false);
 delayed.resolve(Buffer.from('mock'));
 await tick();await tick();
 assert.equal(f.auto.stats().deepseek.completed,2);
 const pending=Promise.withResolvers();
 let shared;
 f.store.readAudio=(rid,signal)=>{shared=signal;return pending.promise};
 f.add('second','another',3);
 await tick();
 assert.equal(f.auto.stats().asr.running,3);
 f.auto.setChoice('another',false);
 await tick();
 assert.equal(shared.aborted,true);
 assert.equal(f.auto.stats().asr.running,0);
 pending.resolve(Buffer.from('second'))
});

test('异步读库结束后重新核对授权版本，已经失效的录音不会转写',async t=>{
 const delayed=Promise.withResolvers();
 let sent=0;
 const f=fixture(t,{ASR_WORKERS:3},{transcribe(input){sent++;return lines(input)}});
 f.store.readAudio=()=>delayed.promise;
 f.add('mock','student',3);
 await tick();
 assert.equal(f.auto.stats().asr.running,3);
 f.store.run('UPDATE ai_choices SET at=at+1 WHERE uid=?','student');
 delayed.resolve(Buffer.from('mock'));
 await waitFor(()=>f.auto.stats().asr.running===0);
 assert.equal(sent,0);
 assert.ok(f.store.all('SELECT problem FROM ai_tasks').every(row=>row.problem==='CANCELLED'))
});

test('读池排队超时与服务异常自动退避重试，非临时错误不会反复读取',async t=>{
 const f=fixture(t,{AI_RETRY_MAX:2,AI_RETRY_DELAY_MS:10});
 const failures=[429,503];
 let missing=0;
 f.store.readAudio=async rid=>{
  if(rid==='missing'){missing++;throw Object.assign(Error(),{codeHTTP:404})}
  if(failures.length)throw Object.assign(Error(),{codeHTTP:failures.shift()});
  return Buffer.from(rid)
 };
 f.add('slow');f.add('missing');
 await waitFor(()=>f.job('slow').status==='ready');
 assert.equal(f.auto.stats().asr.retried,2);
 assert.equal(missing,1);
 assert.equal(f.job('missing').status,'failed')
});
