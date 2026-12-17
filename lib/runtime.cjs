'use strict';
const os=require('node:os');

// One sample per interval, independent of how many administrators poll the endpoint.
function cpuTotals(){
 let total=0,idle=0;
 for(const {times} of os.cpus()){
  total+=times.user+times.nice+times.sys+times.irq+times.idle;
  idle+=times.idle;
 }
 return {total,idle}
}
function monitor(){
 let previous=cpuTotals(),cpuPercent=null;
 const timer=setInterval(()=>{
  const now=cpuTotals(),elapsed=now.total-previous.total;
  if(elapsed>0)cpuPercent=Math.min(100,Math.max(0,Math.round(1000*(1-(now.idle-previous.idle)/elapsed))/10));
  previous=now
 },5000);
 timer.unref();
 return {
  snapshot:()=>({cpuPercent,totalMemoryBytes:os.totalmem(),freeMemoryBytes:os.freemem(),
   nodeRssBytes:process.memoryUsage.rss(),uptimeSeconds:Math.floor(process.uptime())}),
  close:()=>clearInterval(timer)
 }
}

function createAI(limits){
 const coach=require('./coach-service.cjs');
 const pool=require('./recognition.cjs').createPool(limits);
 const asrModel=limits.ASR_PROVIDER==='dashscope'?'阿里云百炼 · '+(limits.ASR_MODEL||'paraformer-v2'):'SenseVoice · 中文';
 return {...pool,review:job=>coach.review(job,limits),asrModel,reviewModel:coach.model}
}
module.exports={monitor,createAI};
