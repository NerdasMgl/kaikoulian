'use strict';
const path=require('node:path');
const {setMaxListeners}=require('node:events');
const {Worker,isMainThread,workerData,parentPort}=require('node:worker_threads');
const {createGate}=require('./gate.cjs');
const {readAudioFile}=require('./audio-storage.cjs');

// A worker owns its read-only connection. No writes, PRAGMA journal changes,
// or long-lived read transactions. Bind range offsets in SQLite's 1-based units.
function serve({file}){
 const {DatabaseSync}=require('node:sqlite');
 const db=new DatabaseSync(file,{readOnly:true});
 const dir=path.dirname(file);
 let paths,whole,tail,range;
 // Avoid sitting inside native SQLite busy waits on shutdown. A transient
 // writer lock is retried asynchronously under the parent job's deadline.
 function read(request){
  if(!request){db.close();parentPort.close();return}
  const {rid,offset,length}=request;
  try{
   // Older databases and test fixtures can contain only the BLOB table.
   if(paths===undefined)paths=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='audio_files'").get()
    ?db.prepare('SELECT path FROM audio_files WHERE rid=?'):null;
   const entry=paths?.get(rid);
   if(entry){
    const bytes=readAudioFile(dir,entry.path,rid,offset,length);
    return parentPort.postMessage(bytes,[bytes.buffer]);
   }
   whole??=db.prepare('SELECT data FROM audio WHERE rid=?');
   tail??=db.prepare('SELECT substr(data,?) AS data FROM audio WHERE rid=?');
   range??=db.prepare('SELECT substr(data,?,?) AS data FROM audio WHERE rid=?');
   const row=length!==undefined?range.get(offset+1,length,rid)
    :offset?tail.get(offset+1,rid):whole.get(rid);
   if(!row)return parentPort.postMessage(404);
   // node:sqlite gives each BLOB its own ArrayBuffer. Transfer ownership
   // directly instead of cloning a second large copy into the main thread.
   parentPort.postMessage(row.data,[row.data.buffer]);
  }catch(e){
   if((e.errcode&255)===5)return setTimeout(read,25,request); // SQLITE_BUSY
   if(e.code==='ENOENT')return parentPort.postMessage(404);
   parentPort.postMessage(503)
  }
 }
 parentPort.on('message',read);
}
if(!isMainThread&&workerData?.audioReader)serve(workerData);

const error=(codeHTTP,message)=>Object.assign(Error(message),{codeHTTP});
const unavailable=()=>error(503,'录音暂时无法读取，请稍后重试');
const timedOut=()=>error(504,'读取录音超时，请稍后重试');

function createAudioReader(dir,limits){
 const timeout=limits.AUDIO_READ_TIMEOUT_SECONDS*1000;
 const gate=createGate(limits.AUDIO_READ_CONCURRENCY,limits.AUDIO_READ_QUEUE_MAX,timeout);
 const file=path.resolve(dir,'kkl.db');
 const slots=new Set();
 const shutdown=new AbortController();
 setMaxListeners(0,shutdown.signal);
 let closing;

 function spawn(){
  const worker=new Worker(__filename,{env:{},workerData:{audioReader:true,file}});
  const slot={worker,job:null,stopping:false};
  slots.add(slot);
  worker.on('message',result=>{
   if(slot.stopping||!slot.job)return;
   if(result instanceof Uint8Array)slot.job.finish(null,result);
   else if(result===404)slot.job.finish(error(404,'无权回听或录音已删除'));
   else slot.job.finish(unavailable());
  });
  worker.on('messageerror',()=>stop(slot));
  // A worker error is followed by exit. Never propagate SQLite diagnostics.
  worker.once('error',()=>{slot.stopping=true});
  slot.exited=new Promise(resolve=>worker.once('exit',()=>{
   slots.delete(slot);
   slot.job?.finish(unavailable());
   resolve();
  }));
  return slot
 }
 function stop(slot){
  if(!slot.stopping){
   slot.stopping=true;
   slot.worker.ref();
   if(slot.job)slot.worker.terminate();
   else slot.worker.postMessage(null);
  }
  return slot.exited
 }
 async function read(rid,offset=0,length,signal){
  if(shutdown.signal.aborted)throw unavailable();
  if(typeof rid!=='string'||!rid)throw error(404,'找不到录音');
  if(!Number.isSafeInteger(offset)||offset<0||offset>=2147483647||
     (length!==undefined&&(!Number.isSafeInteger(length)||length<0||length>2147483647)))
   throw error(416,'录音区间无效');
  const cancel=signal?AbortSignal.any([signal,shutdown.signal]):shutdown.signal;
  const deadline=performance.now()+timeout;
  let release;
  try{release=await gate.acquire(cancel)}
  catch(e){throw shutdown.signal.aborted?unavailable():e}
  const cancelled=()=>shutdown.signal.aborted?unavailable():error(499,'请求已取消');
  if(cancel.aborted){release();throw cancelled()}
  if(performance.now()>=deadline){release();throw timedOut()}
  let slot;
  try{slot=Array.from(slots).find(s=>!s.job&&!s.stopping)||spawn()}
  catch{release();throw unavailable()}
  return new Promise((resolve,reject)=>{
   // SQLite reads cannot be interrupted by a stream abort. Reject the caller
   // now but keep this worker occupied until its reply or exit. This prevents
   // a late reply from one user ever being delivered to another user.
   const abort=()=>reject(cancelled());
   const timer=setTimeout(()=>{reject(timedOut());stop(slot)},Math.max(1,deadline-performance.now()));
   slot.job={finish(err,data){
    clearTimeout(timer);
    cancel.removeEventListener('abort',abort);
    slot.job=null;
    slot.worker.unref();
    release();
    if(err)reject(err);else resolve(data)
   }};
   cancel.addEventListener('abort',abort,{once:true});
   slot.worker.ref();
   try{slot.worker.postMessage({rid,offset,length})}
   catch{stop(slot)}
  })
 }
 function close(){
  if(!closing){
   shutdown.abort();
   closing=Promise.all(Array.from(slots,stop)).then(()=>{});
  }
  return closing
 }
 return {read,close,stats:()=>({...gate.stats(),workers:slots.size,queueMax:limits.AUDIO_READ_QUEUE_MAX})}
}
module.exports={createAudioReader};
