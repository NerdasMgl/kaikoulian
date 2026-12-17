'use strict';
// One Node service owns this SQLite queue. Store a job once per question.
// A queued job with saved segments needs only the review stage.
const {buildAiNotice}=require('./store.cjs');
const {loadConfig}=require('./config.cjs');
const transient=new Set([
 'ASR_UNAVAILABLE','ASR_TIMEOUT','ASR_BUSY',
 'COACH_BUSY','COACH_NETWORK','COACH_TIMEOUT','COACH_UNAVAILABLE','COACH_RATE_LIMIT','COACH_UPSTREAM'
]);
const maxRounds=4; // Original UI's limit on rounds, separate from automatic retries within a stage.
function install(store,config,getQ,clock,limits=loadConfig({})){
 const notice=buildAiNotice(limits.ASR_PROVIDER);
 const {db,run,get,all,cycle}=store;
 db.exec(`CREATE TABLE IF NOT EXISTS ai_tasks(
  rid TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE, qid TEXT NOT NULL,
  status TEXT NOT NULL,at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,
  asrModel TEXT,reviewModel TEXT,segments TEXT,report TEXT,problem TEXT,
  allowedHash TEXT,allowedAt INTEGER,
  PRIMARY KEY(rid,qid));
  CREATE INDEX IF NOT EXISTS ai_status ON ai_tasks(status,at);`);
 // Additive migration also works when AI is temporarily disabled.
 const columns=all('PRAGMA table_info(ai_tasks)').map(c=>c.name);
 if(!columns.includes('retries'))db.exec('ALTER TABLE ai_tasks ADD COLUMN retries INTEGER NOT NULL DEFAULT 0');
 if(!columns.includes('retryAt'))db.exec('ALTER TABLE ai_tasks ADD COLUMN retryAt INTEGER NOT NULL DEFAULT 0');
 if(!columns.includes('trace'))db.exec('ALTER TABLE ai_tasks ADD COLUMN trace TEXT');
 function parseTrace(raw){try{return raw?JSON.parse(raw):{}}catch{return {}}}
 function saveTrace(rid,qid,patch){
  const cur=parseTrace(get('SELECT trace FROM ai_tasks WHERE rid=? AND qid=?',rid,qid)?.trace);
  const next={...cur,...patch};
  run('UPDATE ai_tasks SET trace=? WHERE rid=? AND qid=?',JSON.stringify(next),rid,qid);
  return next;
 }
 db.exec(`CREATE INDEX IF NOT EXISTS ai_wait_asr ON ai_tasks(at) WHERE status='queued' AND segments IS NULL;
  CREATE INDEX IF NOT EXISTS ai_wait_review ON ai_tasks(at) WHERE status='queued' AND segments IS NOT NULL;
  CREATE INDEX IF NOT EXISTS ai_due ON ai_tasks(retryAt) WHERE status='queued' AND retryAt>0;`);

 const enabled=!!config,ai=config||{};
 let closed=false,planned=false,wake=null,readingAudio=0;
 function stage(status,limit,capacity,seconds,timeoutCode,index,predicate){
  return {status,limit,capacity,timeoutMs:seconds*1000,timeoutCode,index,predicate,
   active:new Set(),completed:0,elapsed:0,retried:0,failed:0};
 }
 const asr=stage('transcribing',limits.ASR_WORKERS,limits.ASR_QUEUE_MAX,limits.ASR_TIMEOUT_SECONDS,'ASR_TIMEOUT','ai_wait_asr','segments IS NULL');
 const deepseek=stage('reviewing',limits.DEEPSEEK_CONCURRENCY,limits.DEEPSEEK_QUEUE_MAX,limits.DEEPSEEK_TIMEOUT_SECONDS,'COACH_TIMEOUT','ai_wait_review','segments IS NOT NULL');
 // SQLite otherwise prefers the older ai_status index and reads through the
 // entire other queue on each poll. Both index and predicate are constants.
 const queued=s=>get(`SELECT COUNT(*) n FROM ai_tasks INDEXED BY ${s.index} WHERE status='queued' AND ${s.predicate}`).n;
 function stats(){
  const snapshot=s=>({running:s.active.size,queued:queued(s),limit:s.limit,queueMax:s.capacity,
   averageMs:s.completed?Math.round(s.elapsed/s.completed):0,completed:s.completed,retried:s.retried,failed:s.failed});
  return {asr:snapshot(asr),deepseek:snapshot(deepseek)}
 }
 // Reserve a downstream slot for each in-flight transcription. If reviews
 // lag, stop taking new ASR work instead of discarding completed transcripts.
 function room(s){
  return s.limit+s.capacity-queued(s)-s.active.size-(s===deepseek?asr.active.size:0)
 }
 function choice(uid){
  const row=get('SELECT * FROM ai_choices WHERE uid=?',uid);
  return row&&row.hash===notice.hash?!!row.accepted:null
 }
 function setChoice(uid,value){
  if(choice(uid)===value)return false;
  const when=Math.max(clock(),(get('SELECT at FROM ai_choices WHERE uid=?',uid)?.at??-1)+1);
  run('INSERT OR REPLACE INTO ai_choices(uid,hash,version,at,document,accepted) VALUES(?,?,?,?,?,?)',uid,notice.hash,notice.version,when,notice.document,+value);
  if(!value)cancel(uid);
  return true
 }
 function enqueue(uid,rid,qs){
  if(!enabled||choice(uid)!==true)return;
  const authorized=get('SELECT at FROM ai_choices WHERE uid=?',uid);
  let free=room(asr);
  const queuedAt=clock();
  for(const q of qs){
   const full=free<=0;
   const initTrace=JSON.stringify({queuedAt,...(full?{failedAt:queuedAt,failedStage:'asr',problem:'ASR_QUEUE_FULL'}:{})});
   const inserted=run(`INSERT INTO ai_tasks(rid,qid,status,problem,at,asrModel,reviewModel,allowedHash,allowedAt,trace)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(rid,qid) DO NOTHING`,
    rid,q,full?'failed':'queued',full?'ASR_QUEUE_FULL':null,queuedAt,ai.asrModel||'SenseVoice',ai.reviewModel||'DeepSeek',notice.hash,authorized.at,initTrace);
   if(inserted.changes)free--
  }
  kick()
 }
 function message(row){
  if(row.problem==='CANCELLED')return '已停止自动处理，仍可查看老师的点评。';
  if(row.problem==='ASR_QUEUE_FULL')return '原声已保留，转写队列已满，老师可以稍后重试。';
  if(row.status==='empty')return '本题没有识别到清晰的作答，未评分。';
  if(row.status==='failed')return row.segments?'原声和转写已保留，AI 点评暂未完成，老师可以重试。':'原声已保留，自动转写暂未完成，老师可以重试。';
  if(row.status==='queued')return row.segments?'等待 AI 点评':'等待自动转写';
  return {transcribing:'正在转写原声',reviewing:'正在按本题细则点评',ready:'AI 点评已完成'}[row.status]||'';
 }
 function list(uid,rid,staff){
  const rows=all('SELECT t.* FROM ai_tasks t JOIN records r ON r.id=t.rid WHERE 1=1'+(uid?' AND r.studentId=?':'')+(rid?' AND r.id=?':'')+' ORDER BY t.rowid',...[uid,rid].filter(Boolean));
  return Object.groupBy(rows.map(row=>{
   const {rid,qid,status,at,attempts,asrModel,reviewModel,segments,report}=row;
   return {rid,qid,status,at,attempts,segments:segments?JSON.parse(segments):[],report:report?JSON.parse(report):null,message:message(row),
    ...(staff?{asrModel,reviewModel,problem:row.problem,canRetry:enabled&&status==='failed'&&row.problem!=='CANCELLED'&&attempts<maxRounds}:{})}
  }),x=>x.rid)
 }
 function interrupt(uid){
  for(const s of [asr,deepseek]){
   for(const task of s.active)if(!uid||task.uid===uid)task.controller.abort()
  }
 }
 function cancel(uid){
  interrupt(uid);
  run(`UPDATE ai_tasks SET status='failed',problem='CANCELLED',at=?,segments=NULL,retryAt=0
   WHERE status IN ('queued','transcribing','reviewing','failed')`+(uid?' AND rid IN (SELECT id FROM records WHERE studentId=?)':''),
   clock(),...(uid?[uid]:[]))
 }
 function retry(rid,qid){
  if(!enabled||typeof qid!=='string')return false;
  const row=get("SELECT t.*,r.studentId FROM ai_tasks t JOIN records r ON r.id=t.rid WHERE t.rid=? AND t.qid=? AND t.status='failed' AND t.attempts<?",rid,qid,maxRounds);
  if(!row||row.problem==='CANCELLED'||!allowed(row)||room(row.segments?deepseek:asr)<=0)return false;
  run("UPDATE ai_tasks SET status='queued',problem=NULL,at=?,attempts=attempts+1,retries=0,retryAt=0 WHERE rid=? AND qid=?",clock(),rid,qid);
  kick();return true
 }
 function allowed(row){
  if(closed||!cycle(clock()).active||row.allowedHash!==notice.hash)return false;
  return !!get('SELECT 1 FROM ai_choices c JOIN records r ON r.studentId=c.uid WHERE r.id=? AND c.uid=? AND c.accepted=1 AND c.hash=? AND c.at=?',row.rid,row.studentId,notice.hash,row.allowedAt)
 }
 function stillAllowed(row){
  if(allowed(row))return true;
  if(!closed)run(`UPDATE ai_tasks SET status='failed',problem='CANCELLED',segments=NULL,retryAt=0,at=?
   WHERE rid=? AND qid=? AND status IN ('queued','transcribing','reviewing')`,clock(),row.rid,row.qid);
  return false
 }
 function kick(){
  if(!enabled||closed||planned)return;
  planned=true;
  setImmediate(()=>{
   planned=false;
   if(closed)return;
   try{pump()}catch{console.error('处理队列暂时不可用')}
  })
 }
 function pump(){
  const now=Date.now();
  fill(deepseek,deepseek.limit-deepseek.active.size,now);
  // A slot is reserved while audio is in transit, before the worker sees it.
  const available=ai.available?ai.available()-readingAudio:asr.limit;
  fill(asr,Math.min(available,asr.limit-asr.active.size,room(deepseek)),now);
  // A single timer, even if many requests were rate-limited together.
  clearTimeout(wake);
  const due=get("SELECT MIN(retryAt) due FROM ai_tasks INDEXED BY ai_due WHERE status='queued' AND retryAt>0 AND retryAt>?",now).due;
  if(due)wake=setTimeout(kick,Math.max(1,due-Date.now())).unref()
 }
 function fill(s,slots,now){
  for(let i=0;i<slots;i++){
   const row=get(`SELECT t.*,r.studentId,r.createdAt,r.duration,r.mime,r.qs,r.versions,r.marks
    FROM ai_tasks t INDEXED BY ${s.index} JOIN records r ON r.id=t.rid
    WHERE t.status='queued' AND ${s.predicate} AND t.retryAt<=? ORDER BY t.at,t.rowid LIMIT 1`,now);
   if(!row)break;
   if(!stillAllowed(row)){kick();continue}
   // Claim synchronously before yielding to the provider.
   const claim=run(`UPDATE ai_tasks SET attempts=max(attempts,1),status=?,at=?,retryAt=0,problem=NULL
    WHERE rid=? AND qid=? AND status='queued'`,s.status,clock(),row.rid,row.qid);
   if(claim.changes)execute(s,row).catch(()=>console.error('无法更新自动任务'))
  }
 }
 function readAudio(task){
  // Only concurrent questions of the same recording share a read-only input.
  // The active jobs own the promise. No cache or cross-record reuse.
  for(const other of asr.active){
   if(other.rid===task.rid&&other.uid===task.uid&&other.audio&&!other.controller.signal.aborted)return other.audio
  }
  const controller=new AbortController();
  const data=store.readAudio?store.readAudio(task.rid,controller.signal):get('SELECT data FROM audio WHERE rid=?',task.rid).data;
  return {controller,data}
 }
 async function sendAudio(row,task,aborted,start,end){
  const {signal}=task.controller;
  let data;
  readingAudio++;
  try{
   task.audio=readAudio(task);
   data=await Promise.race([task.audio.data,aborted])
  }catch(error){
   if(error?.codeHTTP===429)throw Object.assign(Error(),{code:'ASR_BUSY'});
   if(error?.codeHTTP>=500&&error.codeHTTP<600)throw Object.assign(Error(),{code:'ASR_UNAVAILABLE'});
   throw error
  }finally{readingAudio--}
  if(signal.aborted||!stillAllowed(row))return [];
  return ai.transcribe({data,start,end,duration:row.duration,mime:row.mime,signal})
 }
 async function transcribe(row,index,task,aborted){
  const marks=JSON.parse(row.marks),start=marks[index],end=marks[index+1]??row.duration;
  if(index<0||!Number.isFinite(start)||end-start<0.20)return [];
  const result=await sendAudio(row,task,aborted,start,end);
  if(!Array.isArray(result)||result.length>1000)throw Error();
  let last=start;
  return result.map((s,j)=>{
   if(!Number.isFinite(s.start)||!Number.isFinite(s.end)||typeof s.text!=='string'||!s.text.trim()||s.text.length>2400)throw Error();
   const left=Math.max(start,s.start),right=Math.min(end,s.end);
   if(right<=left||left<last-0.01)throw Error();
   last=left;
   return {id:j+1,start:left,end:right,text:s.text.trim()}
  })
 }
 function previousAttempt(row,version){
  const prior=all(`SELECT t.rid,t.report,r.qs,r.versions FROM ai_tasks t JOIN records r ON r.id=t.rid
   WHERE r.studentId=? AND t.qid=? AND t.status='ready' AND t.report IS NOT NULL AND t.rid!=? AND r.createdAt<=?
   ORDER BY r.createdAt DESC, t.rowid DESC LIMIT 5`,row.studentId,row.qid,row.rid,row.createdAt||clock());
  for(const p of prior){
   const idx=JSON.parse(p.qs).indexOf(row.qid);
   if(idx<0||JSON.parse(p.versions)[idx]!==version)continue;
   try{
    const rep=JSON.parse(p.report);
    if(!rep||rep.validity&&rep.validity!=='normal')continue;
    const rules=Array.isArray(rep.rules)?rep.rules.map((r,i)=>({n:i+1,title:r.name,level:r.level})):[];
    const gaps=Array.isArray(rep.gaps)?rep.gaps.slice(0,3).map(g=>({title:g.title,...(Number.isInteger(g.ruleIndex)?{ruleIndex:g.ruleIndex}:{}),next:g.next||''})):[];
    const fillerCount=Array.isArray(rep.delivery?.fillers)?rep.delivery.fillers.reduce((s,f)=>s+(Number(f.count)||0),0):undefined;
    return {
     rules,gaps,
     ...(Number.isFinite(rep.delivery?.speakingSeconds)?{speakingSeconds:rep.delivery.speakingSeconds}:{}),
     ...(Number.isInteger(fillerCount)?{fillerCount}:{})
    };
   }catch{}
  }
  return null;
 }
 async function review(row,index,signal){
  const version=JSON.parse(row.versions)[index];
  const {id,body,kind,rubric}=getQ(row.qid,version,true);
  const {focus,boundary,scoring,decision,redlines,rules}=rubric;
  const previous=previousAttempt(row,version);
  const report=await ai.review({question:{id,body,kind,rubric:{id,focus,boundary,scoring,decision,redlines,rules}},segments:JSON.parse(row.segments),...(previous?{previous}:{}),signal});
  if(!Array.isArray(report?.rules)||report.rules.length<3||report.rules.length>8)throw Error();
  return report
 }
 function failed(s,row,code){
  const retryable=transient.has(code)||/^COACH_HTTP_(408|429|5\d\d)$/.test(code);
  if(retryable&&row.retries<limits.AI_RETRY_MAX){
   const delay=Math.min(300000,limits.AI_RETRY_DELAY_MS*2**row.retries);
   run("UPDATE ai_tasks SET status='queued',at=?,retries=retries+1,retryAt=? WHERE rid=? AND qid=?",clock(),Date.now()+delay,row.rid,row.qid);
   s.retried++
  }else{
   run("UPDATE ai_tasks SET status='failed',problem=?,at=? WHERE rid=? AND qid=?",code,clock(),row.rid,row.qid);
   s.failed++
  }
 }
 async function execute(s,row){
  const controller=new AbortController(),{signal}=controller;
  const task={controller,uid:row.studentId,rid:row.rid};
  s.active.add(task);
  const started=performance.now();
  const stageStartWall=clock();
  const prevTrace=parseTrace(row.trace);
  if(s===asr){
   const queuedAt=prevTrace.queuedAt||row.at||stageStartWall;
   saveTrace(row.rid,row.qid,{queuedAt,asrStartAt:stageStartWall,asrQueueMs:Math.max(0,stageStartWall-queuedAt)});
  }else{
   const reviewWaitFrom=prevTrace.asrEndAt||row.at||stageStartWall;
   saveTrace(row.rid,row.qid,{reviewStartAt:stageStartWall,reviewQueueMs:Math.max(0,stageStartWall-reviewWaitFrom)});
  }
  let timedOut=false;
  const timeout=setTimeout(()=>{timedOut=true;controller.abort()},s.timeoutMs);
  let onAbort;
  const aborted=new Promise((_,reject)=>{
   onAbort=()=>reject(signal.reason);
   signal.addEventListener('abort',onAbort,{once:true})
  });
  try{
   const index=JSON.parse(row.qs).indexOf(row.qid);
   const job=s===asr?transcribe(row,index,task,aborted):review(row,index,signal);
   // Also detach non-cooperative providers, without ever accepting a late reply.
   const result=await Promise.race([job,aborted]);
   if(signal.aborted||!stillAllowed(row))return;
   const elapsedMs=Math.round(performance.now()-started);
   const doneWall=clock();
   if(s===asr){
    saveTrace(row.rid,row.qid,{asrEndAt:doneWall,asrMs:elapsedMs,segmentCount:result.length,...(!result.length?{totalMs:Math.max(elapsedMs,doneWall-(prevTrace.queuedAt||doneWall))}:{})});
    run('UPDATE ai_tasks SET status=?,segments=?,at=?,retries=0 WHERE rid=? AND qid=?',
     result.length?'queued':'empty',result.length?JSON.stringify(result):null,doneWall,row.rid,row.qid)
   }else{
    const baseAt=prevTrace.queuedAt||stageStartWall;
    saveTrace(row.rid,row.qid,{reviewEndAt:doneWall,reviewMs:elapsedMs,totalMs:Math.max(elapsedMs,doneWall-baseAt),failedStage:null,problem:null});
    run("UPDATE ai_tasks SET report=?,status='ready',at=? WHERE rid=? AND qid=?",JSON.stringify(result),doneWall,row.rid,row.qid)
   }
   s.completed++;s.elapsed+=performance.now()-started
  }catch(e){
   if((signal.aborted&&!timedOut)||!stillAllowed(row))return;
   const code=timedOut?s.timeoutCode:/^(COACH|ASR)_[A-Z0-9_]{1,32}$/.test(e?.code)?e.code:'INVALID';
   saveTrace(row.rid,row.qid,{failedAt:clock(),failedStage:s===asr?'asr':'review',problem:code,[s===asr?'asrMs':'reviewMs']:Math.round(performance.now()-started)});
   failed(s,row,code)
  }finally{
   clearTimeout(timeout);
   signal.removeEventListener('abort',onAbort);
   s.active.delete(task);
   // One question timing out must not abort another question's shared read.
   if(task.audio&&signal.aborted&&![...asr.active].some(t=>t.audio===task.audio))task.audio.controller.abort();
   task.audio=null;
   kick()
  }
 }
 if(enabled){
  // Recover only unfinished work. Saved segments determine the correct stage.
  run(`UPDATE ai_tasks SET status=CASE WHEN attempts>=? THEN 'failed' ELSE 'queued' END,
   problem=CASE WHEN attempts>=? THEN 'LIMIT' ELSE NULL END, attempts=min(?,attempts+1)
   WHERE status IN ('transcribing','reviewing')`,maxRounds,maxRounds,maxRounds);
  ai.onAvailable?.(kick);
  kick()
 }
 function traces(limit=80){
  const recs=all(`SELECT r.id,r.studentId,m.name studentName,r.createdAt,r.mode,r.duration,r.size,r.qs,r.versions
   FROM records r JOIN members m ON m.id=r.studentId ORDER BY r.createdAt DESC LIMIT ?`,limit);
  if(!recs.length)return [];
  const byRid=Object.groupBy(all('SELECT * FROM ai_tasks ORDER BY rowid'),x=>x.rid);
  return recs.map(r=>{
   const qs=JSON.parse(r.qs),versions=JSON.parse(r.versions),jobs=byRid[r.id]||[];
   return {
    recordId:r.id,studentId:r.studentId,studentName:r.studentName,createdAt:r.createdAt,
    mode:r.mode,duration:r.duration,size:r.size,qs,versions,
    tasks:qs.map((qid,i)=>{
     const t=jobs.find(x=>x.qid===qid);
     if(!t)return {qid,version:versions[i],status:'none',trace:null};
     const segs=t.segments?JSON.parse(t.segments):[];
     const rep=t.report?JSON.parse(t.report):null;
     const tr=parseTrace(t.trace);
     return {
      qid,version:versions[i],status:t.status,at:t.at,attempts:t.attempts,retries:t.retries,
      problem:t.problem,asrModel:t.asrModel,reviewModel:t.reviewModel,
      segmentCount:segs.length,
      score:rep?.score??null,validity:rep?.validity??null,flags:rep?.flags||[],
      speakingSeconds:rep?.delivery?.speakingSeconds??null,
      trace:Object.keys(tr).length?tr:null
     };
    })
   };
  });
 }
 const guard=enabled?setInterval(kick,25000):null;guard?.unref();
 return {enabled,notice,choice,setChoice,enqueue,cancel,retry,list,traces,stats,
  close(){closed=true;clearInterval(guard);clearTimeout(wake);interrupt()}}
}
module.exports={install};
