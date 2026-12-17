'use strict';
const {randomBytes}=require('node:crypto');

const error=(codeHTTP,message)=>Object.assign(Error(message),{codeHTTP});
const busy=()=>error(429,'上传人数较多，请保留录音并稍后重试');
const keyOf=(uid,clientId)=>JSON.stringify([uid,clientId]);

// Only small metadata polls wait here. A reservation counts against the same
// limit as an open upload, including uploads from clients without tickets.
function createUploadQueue(limits,clock=Date.now){
 const limit=limits.UPLOAD_CONCURRENCY,queueMax=limits.UPLOAD_QUEUE_MAX;
 const waitMs=limits.UPLOAD_QUEUE_TIMEOUT_SECONDS*1000;
 const ttl=limits.UPLOAD_TICKET_TTL_SECONDS*1000;
 const retryAfterMs=Math.min(limits.UPLOAD_POLL_INTERVAL_MS,Math.floor(ttl/2));
 const idleMs=Math.max(10000,retryAfterMs*6);
 const jobs=new Map(),waiting=new Set(),timedOut=new Map();
 let active=0,closed=false,nextExpiry=Infinity,renumber=false;
 const running=()=>jobs.size-waiting.size;
 function dequeue(job){
  if(waiting.delete(job))renumber=waiting.size>0
 }
 function expires(job,at){
  job.expiresAt=at;
  nextExpiry=Math.min(nextExpiry,at)
 }
 function reserve(job,now){
  dequeue(job);
  job.status='ready';
  job.ticket=randomBytes(24).toString('base64url');
  expires(job,now+ttl)
 }
 function advance(now){
  // Skip the scan on ordinary polls. Drop expired waiters before handing
  // over slots, even when a timer has not fired yet.
  if(now>=nextExpiry){
   nextExpiry=Infinity;
   for(const [key,item] of timedOut){
    if(item.expiresAt<=now)timedOut.delete(key);
    else nextExpiry=Math.min(nextExpiry,item.expiresAt)
   }
   for(const [key,job] of jobs){
    if(job.status==='uploading')continue;
    if(job.expiresAt>now){nextExpiry=Math.min(nextExpiry,job.expiresAt);continue}
    jobs.delete(key);
    dequeue(job);
    if(job.status==='queued'&&now>=job.deadline){
     // Report the timeout on the next poll instead of silently starting
     // another full wait. Keep no context or token, and bound this cache.
     if(timedOut.size>=queueMax)timedOut.delete(timedOut.keys().next().value);
     timedOut.set(key,{uid:job.uid,expiresAt:now+idleMs});
     nextExpiry=Math.min(nextExpiry,now+idleMs)
    }
   }
  }
  while(waiting.size&&running()<limit)reserve(waiting.values().next().value,now)
 }
 const timer=setInterval(()=>advance(clock()),Math.min(retryAfterMs,1000)).unref();
 function prepare(uid,clientId,context){
  if(closed)throw busy();
  const key=keyOf(uid,clientId),now=clock();
  advance(now);
  if(timedOut.delete(key))throw error(429,'排队超时，请保留录音并重试');
  let job=jobs.get(key);
  if(!job){
   const free=running()<limit;
   if(!free&&waiting.size>=queueMax)throw busy();
   job={uid,context,status:'queued',deadline:now+waitMs};
   jobs.set(key,job);
   if(free)reserve(job,now);
   else {waiting.add(job);job.position=waiting.size}
  }
  const {status}=job;
  if(status==='ready')return {status,ticket:job.ticket,expiresAt:job.expiresAt};
  if(status==='uploading')return {status,retryAfterMs};
  expires(job,Math.min(job.deadline,now+idleMs));
  // Cache ranks across polls. Only a departure changes existing positions.
  if(renumber){
   let index=0;
   for(const entry of waiting)entry.position=++index;
   renumber=false
  }
  return {status,position:job.position,retryAfterMs}
 }
 function acquire(uid,clientId,ticket,context){
  if(closed)throw busy();
  const key=keyOf(uid,clientId);
  advance(clock());
  let job=jobs.get(key);
  if(ticket==null){
   if(job||running()>=limit)throw busy();
   timedOut.delete(key);
   job={uid,context};
   jobs.set(key,job)
  }else if(job?.status!=='ready'||ticket!==job.ticket){
   throw error(409,'上传名额已失效，请重新申请')
  }
  job.status='uploading';
  delete job.ticket;
  active++;
  // Active requests own the slot through file cleanup, including on abort.
  function release(){
   if(jobs.get(key)!==job)return;
   jobs.delete(key);
   active--;
   advance(clock())
  }
  return {release,context:job.context}
 }
 function discard(matches){
  for(const [key,job] of jobs){
   if(job.status!=='uploading'&&matches(key,job)){
    jobs.delete(key);
    dequeue(job)
   }
  }
  for(const [key,item] of timedOut)if(matches(key,item))timedOut.delete(key);
  advance(clock())
 }
 function cancel(uid,clientId){
  const target=clientId===undefined?undefined:keyOf(uid,clientId);
  discard((key,job)=>target?key===target:job.uid===uid)
 }
 function clear(){discard(()=>true)}
 function close(){closed=true;clearInterval(timer);clear()}
 function stats(){
  advance(clock());
  return {running:running(),reserved:running()-active,active,queued:waiting.size,limit,queueMax}
 }
 return {prepare,acquire,cancel,clear,close,stats}
}
module.exports={createUploadQueue};
