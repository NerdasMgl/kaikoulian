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
 return {...pool,review:job=>coach.review(job,limits),asrModel:'SenseVoice · 中文',reviewModel:coach.model}
}
module.exports={monitor,createAI};
