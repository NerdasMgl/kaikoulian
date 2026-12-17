'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events');
const {parseEnv}=require('node:util');
const {loadConfig,readConfigFile}=require('../lib/config.cjs');
const {serve,review}=require('../lib/coach-service.cjs');

test('扩容模板覆盖并发参数，环境变量只读取白名单，非法参数报错不回显值',()=>{
 const template=path.join(__dirname,'../deploy/concurrency.env.example');
 const env=parseEnv(fs.readFileSync(template,'utf8'));
 const limits=loadConfig({...env,KKL_ADMIN:'PRIVATE'});
 assert.deepEqual(limits,readConfigFile(template));
 assert.deepEqual([limits.AUTH_CONCURRENCY,limits.UPLOAD_CONCURRENCY,limits.ASR_WORKERS,limits.DEEPSEEK_CONCURRENCY],[4,20,2,4]);
 assert.deepEqual(Object.keys(limits).filter(key=>typeof limits[key]==='number').sort(),Object.keys(env).sort());
 assert.equal(limits.KKL_ADMIN,undefined);
 assert.ok(Object.isFrozen(limits));
 assert.equal(loadConfig({}).ASR_WORKERS,2);
 assert.equal(loadConfig({ASR_WORKERS:'1'}).ASR_WORKERS,1);
 assert.equal(loadConfig({ASR_WORKERS:'4'}).ASR_WORKERS,4);
 assert.equal(loadConfig({UPLOAD_QUEUE_MAX:'0'}).UPLOAD_QUEUE_MAX,0);
 assert.equal(loadConfig({UPLOAD_CONCURRENCY:'37'}).UPLOAD_CONCURRENCY,37);
 assert.equal(loadConfig({AUTH_QUEUE_MAX:'0'}).AUTH_QUEUE_MAX,0);
 for(const [key,value] of [['ASR_WORKERS','0'],['ASR_PYTHON','python'],['ASR_MODEL_DIR','relative'],['AUTH_CONCURRENCY','1.5'],
  ['AI_RETRY_MAX','-1'],['UPLOAD_QUEUE_MAX',''],['UPLOAD_CONCURRENCY','0'],['UPLOAD_TICKET_TTL_SECONDS',0],
  ['UPLOAD_POLL_INTERVAL_MS',99],['DEEPSEEK_CONCURRENCY','1e2'],['DEEPSEEK_TIMEOUT_SECONDS','1000000']]){
  assert.throws(()=>loadConfig({[key]:value}),new RegExp(key))
 }
});

test('独立点评服务按同一配置同时处理 4 路，超额返回忙，处理完成后可复用',async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-ipc-'));
 const key=path.join(folder,'test.key'),socket=path.join(folder,'s');
 fs.writeFileSync(key,'test-only',{mode:0o600});
 const config=loadConfig({KKL_COACH_SOCKET:socket,DEEPSEEK_KEY_FILE:key,DEEPSEEK_CONCURRENCY:4,DEEPSEEK_TIMEOUT_SECONDS:13});
 const barrier=Promise.withResolvers(),all=Promise.withResolvers();
 let current=0;
 const server=serve(config,async({config:settings,question})=>{
  assert.equal(settings.timeoutMs,13000);
  assert.equal(settings.key,'test-only');
  if(++current===4)all.resolve();
  await barrier.promise;
  current--;
  return {rules:Array(7).fill({}),summary:question.id}
 });
 t.after(async()=>{
  barrier.resolve();
  await new Promise(resolve=>server.close(resolve));
  fs.rmSync(folder,{recursive:true,force:true})
 });
 await once(server,'listening');
 const job=id=>review({question:{id},segments:[]},config);
 const requests=Promise.all([1,2,3,4].map(job));
 try{
  await Promise.race([all.promise,requests]);
  await assert.rejects(job(5),{code:'COACH_BUSY'});
 }finally{barrier.resolve()}
 assert.deepEqual((await requests).map(r=>r.summary),[1,2,3,4]);
 assert.equal((await job(6)).summary,6)
});
