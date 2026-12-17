'use strict';
const {isAbsolute}=require('node:path');

// [default, minimum, maximum]. Reject malformed settings before opening SQLite.
// Never copy the full environment (administrator credentials) into worker options.
const ranges={
 UV_THREADPOOL_SIZE:[4,1,128],
 AUTH_CONCURRENCY:[2,1,64],
 AUTH_QUEUE_MAX:[300,0,10000],
 AUTH_QUEUE_TIMEOUT_SECONDS:[120,1,600],
 AUTH_SIGNUPS_PER_IP_MINUTE:[320,1,10000],
 UPLOAD_CONCURRENCY:[8,1,256],
 UPLOAD_PREPARE_CONCURRENCY:[1,1,64],
 UPLOAD_QUEUE_MAX:[300,0,10000],
 UPLOAD_QUEUE_TIMEOUT_SECONDS:[180,1,1800],
 UPLOAD_TICKET_TTL_SECONDS:[30,1,300],
 UPLOAD_POLL_INTERVAL_MS:[1000,100,10000],
 UPLOAD_TIMEOUT_SECONDS:[240,1,1800],
 AUDIO_READ_CONCURRENCY:[2,1,64],
 AUDIO_READ_QUEUE_MAX:[300,0,10000],
 AUDIO_READ_TIMEOUT_SECONDS:[30,1,600],
 ASR_WORKERS:[2,1,256],
 ASR_QUEUE_MAX:[1000,1,100000],
 ASR_TIMEOUT_SECONDS:[200,1,1800],
 DEEPSEEK_CONCURRENCY:[2,1,256],
 DEEPSEEK_QUEUE_MAX:[1000,1,100000],
 DEEPSEEK_TIMEOUT_SECONDS:[150,1,900],
 AI_RETRY_MAX:[2,0,10],
 AI_RETRY_DELAY_MS:[2000,10,300000],
 DAILY_AI_LIMIT:[120,1,10000]
};
const locations={
 ASR_PYTHON:'/opt/kaikoulian-desk/current/venv/bin/python',
 ASR_MODEL_DIR:'/opt/kaikoulian-desk/current/models',
 ASR_CONFIG_FILE:'/etc/kkl-asr/dashscope.env',
 DEEPSEEK_KEY_FILE:'/run/kkl-phone-try-1126-model/deepseek.key',
 KKL_COACH_SOCKET:'/run/kkl-coach/review.sock'
};
const strings={
 ASR_PROVIDER:['local',v=>v==='local'||v==='dashscope','需要填写 local 或 dashscope'],
 ASR_MODEL:['paraformer-v2',v=>/^[\w.:-]{1,128}$/.test(v),'需要填写合法的模型名称']
};
function loadConfig(env=process.env){
 const values={};
 for(const [key,[fallback,min,max]] of Object.entries(ranges)){
  const raw=env[key]===undefined?fallback:env[key];
  const n=Number(raw);
  if(!/^(0|[1-9][0-9]*)$/.test(String(raw))||!Number.isSafeInteger(n)||n<min||n>max)
   throw Error(key+' 需要填写 '+min+' 到 '+max+' 之间的整数');
  values[key]=n;
 }
 for(const [key,fallback] of Object.entries(locations)){
  const value=env[key]===undefined?fallback:env[key];
  if(typeof value!=='string'||!isAbsolute(value)||/[\x00-\x1f]/.test(value))throw Error(key+' 需要填写绝对路径');
  values[key]=value;
 }
 for(const [key,[fallback,check,hint]] of Object.entries(strings)){
  const value=env[key]===undefined?fallback:env[key];
  if(typeof value!=='string'||!check(value))throw Error(key+' '+hint);
  values[key]=value;
 }
 return Object.freeze(values)
}
function readConfigFile(file){
 const env=require('node:util').parseEnv(require('node:fs').readFileSync(file,'utf8'));
 // This file is shared between services. Keep credentials and unrelated
 // environment variables out of it, and catch misspelled settings.
 for(const key of Object.keys(env)){
  if(!Object.hasOwn(ranges,key)&&!Object.hasOwn(locations,key)&&!Object.hasOwn(strings,key))throw Error('并发配置中有未知参数 '+key)
 }
 return loadConfig(env)
}
if(require.main===module){
 const c=process.argv[2]?readConfigFile(process.argv[2]):loadConfig();
 if(c.UV_THREADPOOL_SIZE<=c.AUTH_CONCURRENCY)
  console.warn('密码计算和文件读写共用线程，建议 UV_THREADPOOL_SIZE 比 AUTH_CONCURRENCY 至少多 2。');
 console.log('并发参数校验通过')
}
module.exports={loadConfig,readConfigFile};
