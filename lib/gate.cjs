'use strict';

// FIFO admission with bounded wait. The owner releases its slot in a finally
// block, even when the client has disconnected and work is winding down.
function createGate(limit,queueMax,waitMs){
 if(!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(queueMax)||queueMax<0||
    !Number.isSafeInteger(waitMs)||waitMs<0||waitMs>2147483647)throw RangeError('并发或排队配置无效');
 const waiting=new Set();
 let running=0;
 const busy=()=>Object.assign(Error('当前请求较多，请稍后重试'),{codeHTTP:429});
 const cancelled=()=>Object.assign(Error('请求已取消'),{codeHTTP:499});

 function ticket(){
  let released=false;
  return function release(){
   if(released)return;
   released=true;
   const next=waiting.values().next().value;
   if(next)next(); // Transfer the occupied slot directly to the next waiter.
   else running--;
  }
 }
 async function acquire(signal){
  if(signal?.aborted)throw cancelled();
  if(running<limit){running++;return ticket()}
  if(waiting.size>=queueMax||!waitMs)throw busy();
  return new Promise((resolve,reject)=>{
   function cleanup(){
    waiting.delete(grant);
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
   }
   function grant(){cleanup();resolve(ticket())}
   function abort(){cleanup();reject(cancelled())}
   const timer=setTimeout(()=>{cleanup();reject(busy())},waitMs);
   waiting.add(grant);
   signal?.addEventListener('abort',abort,{once:true});
  })
 }
 return {acquire,stats:()=>({running,queued:waiting.size,limit})}
}

module.exports={createGate};
