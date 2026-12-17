'use strict';
const {spawn}=require('node:child_process');

const MAX_AUDIO=45*1024*1024, MAX_HEADER=1024, MAX_REPLY=512000;
const failure=code=>Object.assign(new Error('语音处理失败'),{code});

// Only one request per worker. The durable waiting queue lives in SQLite.
// Requests are one JSON header line followed by exactly "bytes" raw audio bytes.
// Responses are one bounded JSON line, with a matching, process-local numeric id.
function createAsrPool({workers,timeoutMs,command,args,env}){
 const slots=Array.from({length:workers},()=>({ready:false,job:null,failures:0}));
 const detached=process.platform!=='win32';
 let closed=false,sequence=0,restarts=0,onReady=null;
 const available=()=>slots.filter(s=>s.ready&&!s.job).length;

 function settle(slot,error,segments){
  const job=slot.job;
  if(!job)return;
  slot.job=null;
  clearTimeout(job.timer);
  job.signal?.removeEventListener('abort',job.abort);
  if(error)job.reject(failure(error));
  else job.resolve(segments);
 }
 function restart(slot,aborted){
  if(closed)return;
  // A missing model or broken runtime must not cause an endless tight spawn loop.
  const delay=aborted?0:Math.min(30000,250*2**Math.min(7,slot.failures++));
  slot.restart=setTimeout(()=>{restarts++;boot(slot)},delay);
  slot.restart.unref();
 }
 function boot(slot){
  if(closed)return;
  let child;
  try{
   child=spawn(command,args,{env,detached,stdio:['pipe','pipe','ignore']});
  }catch{restart(slot,false);return}
  let buffer=Buffer.alloc(0),stopped=false,aborted=false;
  const startup=setTimeout(()=>stop('ASR_TIMEOUT'),Math.min(60000,timeoutMs));
  function stop(code='ASR_UNAVAILABLE'){
   if(stopped)return;
   stopped=true;
   aborted=code==='ASR_ABORTED';
   clearTimeout(startup);
   slot.ready=false;
   slot.stop=null;
   settle(slot,code);
   // On Linux the Python process and its ffmpeg child share a private group.
   if(child.pid){
    try{
     if(detached)process.kill(-child.pid,'SIGKILL');
     else child.kill('SIGKILL');
    }catch{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')}
   }
  }
  slot.stop=stop;
  slot.send=()=>{
   const job=slot.job;
   if(!job||!slot.ready)return;
   try{
    child.stdin.write(job.header);
    child.stdin.write(job.data);
    job.data=null;
   }catch{stop()}
  };
  child.on('error',()=>stop());
  child.stdin.on('error',()=>stop());
  child.stdout.on('error',()=>stop());
  child.once('close',()=>{
   stop();
   slot.send=null;
   restart(slot,aborted);
  });
  child.stdout.on('data',chunk=>{
   if(stopped)return;
   if(buffer.length+chunk.length>MAX_REPLY)return stop('ASR_INVALID');
   buffer=Buffer.concat([buffer,chunk]);
   const end=buffer.indexOf(10);
   if(end<0)return;
   if(end!==buffer.length-1)return stop('ASR_INVALID');
   let frame;
   try{frame=JSON.parse(buffer.toString('utf8'))}catch{return stop('ASR_INVALID')}
   buffer=Buffer.alloc(0);
   if(!slot.ready){
    if(frame?.ready!==true)return stop('ASR_INVALID');
    clearTimeout(startup);
    slot.ready=true;
    if(slot.job)slot.send();
    else onReady?.();
    return;
   }
   if(!slot.job||frame?.id!==slot.job.id)return stop('ASR_INVALID');
   if(frame.error){
    if(typeof frame.error!=='string'||!/^ASR_(INPUT|AUDIO_SIZE|DECODE|VAD|RECOGNIZE|OUTPUT)$/.test(frame.error))
     return stop('ASR_INVALID');
    settle(slot,frame.error);
   }else{
    if(!Array.isArray(frame.segments))return stop('ASR_INVALID');
    settle(slot,null,frame.segments);
   }
   slot.failures=0;
  });
 }

 function transcribe({data,start,end,duration,mime,signal}){
  if(closed)return Promise.reject(failure('ASR_UNAVAILABLE'));
  if(signal?.aborted)return Promise.reject(failure('ASR_ABORTED'));
  if(!(data instanceof Uint8Array)||data.byteLength<128||data.byteLength>MAX_AUDIO||
     ![start,end,duration].every(Number.isFinite)||typeof mime!=='string'||mime.length>128)
   return Promise.reject(failure('ASR_INPUT'));
  const id=++sequence;
  const header=JSON.stringify({id,start,end,duration,mime,bytes:data.byteLength})+'\n';
  if(Buffer.byteLength(header)>MAX_HEADER)return Promise.reject(failure('ASR_INPUT'));
  const slot=slots.find(s=>s.ready&&!s.job)||slots.find(s=>s.stop&&!s.job);
  if(!slot)return Promise.reject(failure(slots.every(s=>s.job)?'ASR_BUSY':'ASR_UNAVAILABLE'));
  return new Promise((resolve,reject)=>{
   const abort=()=>slot.stop('ASR_ABORTED');
   const timer=setTimeout(()=>slot.stop('ASR_TIMEOUT'),timeoutMs);
   slot.job={id,header,data,resolve,reject,timer,abort,signal};
   signal?.addEventListener('abort',abort,{once:true});
   slot.send();
  });
 }
 function close(){
  closed=true;
  onReady=null;
  for(const slot of slots){
   clearTimeout(slot.restart);
   slot.stop?.('ASR_ABORTED');
  }
 }
 function stats(){
  return {workers,ready:slots.filter(s=>s.ready).length,busy:slots.filter(s=>s.job).length,
   starting:slots.filter(s=>s.stop&&!s.ready).length,restarts};
 }
 slots.forEach(boot);
 return {transcribe,close,stats,available,onAvailable(callback){onReady=callback}};
}
module.exports={createAsrPool};
