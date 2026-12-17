'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events');
const {createDashScopeAsrPool,validateDashScopeConfig,ossPresignGet,extractSegments}=require('../lib/dashscope-asr.cjs');
const {createPool}=require('../lib/recognition.cjs');
const {loadConfig}=require('../lib/config.cjs');
const {openDb,buildAiNotice,id}=require('../lib/store.cjs');
const autoMod=require('../lib/auto.cjs');

function wavBytes(size=2048){
 const b=Buffer.alloc(size);
 b.write('RIFF');b.writeUInt32LE(size-8,4);b.write('WAVEfmt ',8);
 return b;
}

test('DashScope 与 OSS 配置严格校验白名单域名和必填项',()=>{
 const base={
  DASHSCOPE_API_KEY:'sk-test-123',
  OSS_BUCKET:'kkl-private-sh',
  OSS_REGION:'cn-shanghai',
  OSS_ACCESS_KEY_ID:'LTAI5tTest',
  OSS_ACCESS_KEY_SECRET:'secret-xyz'
 };
 const cfg=validateDashScopeConfig(base);
 assert.equal(cfg.baseUrl,'https://dashscope.aliyuncs.com');
 assert.equal(cfg.uploadTarget.origin,'https://kkl-private-sh.oss-cn-shanghai.aliyuncs.com');
 assert.equal(cfg.signTarget.origin,'https://kkl-private-sh.oss-cn-shanghai.aliyuncs.com');
 const url=ossPresignGet(cfg,'kkl-tmp/20261217/demo.mp4',1700000000000);
 assert.match(url,/^https:\/\/kkl-private-sh\.oss-cn-shanghai\.aliyuncs\.com\/kkl-tmp\/20261217\/demo\.mp4\?OSSAccessKeyId=LTAI5tTest&Expires=1700000600&Signature=/);

 // Reject SSRF / non-Aliyun / HTTP / malformed bucket
 for(const bad of [
  {...base,DASHSCOPE_API_KEY:''},
  {...base,DASHSCOPE_BASE_URL:'http://dashscope.aliyuncs.com'},
  {...base,DASHSCOPE_BASE_URL:'https://evil.example.com'},
  {...base,OSS_BUCKET:'Bad_Bucket'},
  {...base,OSS_UPLOAD_ENDPOINT:'evil.example.com'},
  {...base,OSS_URL_TTL_SECONDS:'10'}
 ]){
  assert.throws(()=>validateDashScopeConfig(bad),{code:'ASR_CONFIG'});
 }
});

test('extractSegments 正确按毫秒转秒，并在模考跨题边界按词级时间戳精准切分',()=>{
 const transcription={
  transcripts:[{
   channel_id:0,
   sentences:[
    {sentence_id:1,begin_time:100,end_time:3200,text:'第一题开场白。'},
    {sentence_id:2,begin_time:9500,end_time:12500,text:'第一题收尾，第二题开始。',words:[
     {begin_time:9500,end_time:10400,text:'第一题收尾',punctuation:'，'},
     {begin_time:10600,end_time:12500,text:'第二题开始',punctuation:'。'}
    ]},
    {sentence_id:3,begin_time:13000,end_time:18000,text:'第二题主体内容。'},
    {sentence_id:4,begin_time:18500,end_time:19000,text:'。。。'}
   ]
  }]
 };
 const q1=extractSegments(transcription,0,10.5);
 const q2=extractSegments(transcription,10.5,20);
 assert.deepEqual(q1,[
  {id:1,start:0.1,end:3.2,text:'第一题开场白。'},
  {id:2,start:9.5,end:10.4,text:'第一题收尾，'}
 ]);
 assert.deepEqual(q2,[
  {id:1,start:10.6,end:12.5,text:'第二题开始。'},
  {id:2,start:13,end:18,text:'第二题主体内容。'}
 ]);
});

test('完整云端转写链路：私有 OSS 上传 → 百炼异步识别轮询 → 拉取结果 → 立即删除 OSS 临时文件，且模考三题复用单次识别',async t=>{
 const log={puts:[],deletes:[],submits:[],polls:0,fetches:0};
 const objects=new Map();
 let serverPort=0;

 const srv=http.createServer(async(req,res)=>{
  const u=new URL(req.url,`http://127.0.0.1:${serverPort}`);
  const chunks=[];
  for await(const c of req)chunks.push(c);
  const body=Buffer.concat(chunks);

  if(req.method==='PUT'&&u.pathname.startsWith('/kkl-private-sh/')){
   assert.match(req.headers.authorization||'',/^OSS LTAI5tTest:/);
   assert.ok(req.headers['content-md5']);
   const key=u.pathname.slice('/kkl-private-sh/'.length);
   objects.set(key,body);
   log.puts.push({key,bytes:body.length,type:req.headers['content-type']});
   res.writeHead(200);res.end();return;
  }
  if(req.method==='DELETE'&&u.pathname.startsWith('/kkl-private-sh/')){
   assert.match(req.headers.authorization||'',/^OSS LTAI5tTest:/);
   const key=u.pathname.slice('/kkl-private-sh/'.length);
   objects.delete(key);
   log.deletes.push(key);
   res.writeHead(204);res.end();return;
  }
  if(req.method==='POST'&&u.pathname==='/api/v1/services/audio/asr/transcription'){
   assert.equal(req.headers.authorization,'Bearer sk-test-key');
   assert.equal(req.headers['x-dashscope-async'],'enable');
   const payload=JSON.parse(body.toString('utf8'));
   log.submits.push(payload);
   assert.equal(payload.model,'paraformer-v2');
   assert.equal(payload.input.file_urls.length,1);
   assert.match(payload.input.file_urls[0],/OSSAccessKeyId=LTAI5tTest&Expires=\d+&Signature=/);
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify({output:{task_id:'task-mock-001',task_status:'PENDING'}}));
   return;
  }
  if(req.method==='GET'&&u.pathname==='/api/v1/tasks/task-mock-001'){
   log.polls++;
   res.writeHead(200,{'Content-Type':'application/json'});
   if(log.polls===1){
    res.end(JSON.stringify({output:{task_id:'task-mock-001',task_status:'RUNNING'}}));
   }else{
    res.end(JSON.stringify({output:{
     task_id:'task-mock-001',
     task_status:'SUCCEEDED',
     results:[{subtask_status:'SUCCEEDED',transcription_url:`http://127.0.0.1:${serverPort}/result/task-mock-001.json`}]
    }}));
   }
   return;
  }
  if(req.method==='GET'&&u.pathname==='/result/task-mock-001.json'){
   log.fetches++;
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify({
    transcripts:[{
     channel_id:0,
     sentences:[
      {sentence_id:1,begin_time:200,end_time:4000,text:'第一题回答清楚。'},
      {sentence_id:2,begin_time:11000,end_time:15000,text:'第二题措施落地。'},
      {sentence_id:3,begin_time:22000,end_time:28000,text:'第三题应变果断。'}
     ]
    }]
   }));
   return;
  }
  res.writeHead(404);res.end();
 });

 srv.listen(0,'127.0.0.1');
 await once(srv,'listening');
 serverPort=srv.address().port;
 t.after(()=>new Promise(r=>srv.close(r)));

 const limits=loadConfig({ASR_PROVIDER:'dashscope',ASR_MODEL:'paraformer-v2',ASR_WORKERS:'6',ASR_TIMEOUT_SECONDS:'30'});
 const pool=createPool(limits,{
  allowLocalForTest:true,
  config:{
   DASHSCOPE_API_KEY:'sk-test-key',
   DASHSCOPE_BASE_URL:`http://127.0.0.1:${serverPort}`,
   OSS_BUCKET:'kkl-private-sh',
   OSS_REGION:'cn-shanghai',
   OSS_UPLOAD_ENDPOINT:`http://127.0.0.1:${serverPort}`,
   OSS_SIGN_ENDPOINT:`http://127.0.0.1:${serverPort}`,
   OSS_ACCESS_KEY_ID:'LTAI5tTest',
   OSS_ACCESS_KEY_SECRET:'secret-xyz',
   ASR_POLL_INTERVAL_MS:'100'
  }
 });
 t.after(()=>pool.close());

 const audio=wavBytes(4096);
 const [r1,r2,r3]=await Promise.all([
  pool.transcribe({data:audio,mime:'audio/wav',start:0,end:10,duration:30}),
  pool.transcribe({data:audio,mime:'audio/wav',start:10,end:20,duration:30}),
  pool.transcribe({data:audio,mime:'audio/wav',start:20,end:30,duration:30})
 ]);

 assert.deepEqual(r1,[{id:1,start:0.2,end:4,text:'第一题回答清楚。'}]);
 assert.deepEqual(r2,[{id:1,start:11,end:15,text:'第二题措施落地。'}]);
 assert.deepEqual(r3,[{id:1,start:22,end:28,text:'第三题应变果断。'}]);
 // 3 concurrent mock questions share 1 OSS upload, 1 DashScope task, 1 OSS delete!
 assert.equal(log.puts.length,1);
 assert.equal(log.submits.length,1);
 assert.equal(log.deletes.length,1);
 assert.equal(log.puts[0].key,log.deletes[0]);
 assert.equal(objects.size,0);
 assert.equal(pool.stats().mode,'dashscope-oss');
 assert.equal(pool.stats().busy,0);
});

test('免自建 OSS 模式：缓存 getPolicy 凭证复用、403 自动刷新重试，并处理静音返回空数组',async t=>{
 let serverPort=0,resolvedHeader='',wsHeader='',policyCalls=0,uploadCalls=0,failNextUpload403=false;
 const srv=http.createServer(async(req,res)=>{
  const u=new URL(req.url,`http://127.0.0.1:${serverPort}`);
  const chunks=[];for await(const c of req)chunks.push(c);
  if(req.method==='GET'&&u.pathname==='/api/v1/uploads'&&u.searchParams.get('action')==='getPolicy'){
   policyCalls++;
   wsHeader=req.headers['x-dashscope-workspace']||'';
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify({data:{
    upload_host:`http://127.0.0.1:${serverPort}/temp-oss`,
    upload_dir:`dashscope-instant/demo-dir-${policyCalls}`,
    oss_access_key_id:'LTAI5tTemp',
    policy:'cG9saWN5',
    signature:'c2ln',
    expire_in_seconds:300,
    x_oss_object_acl:'private',
    x_oss_forbid_overwrite:'true'
   }}));
   return;
  }
  if(req.method==='POST'&&u.pathname==='/temp-oss'){
   uploadCalls++;
   if(failNextUpload403){failNextUpload403=false;res.writeHead(403);res.end();return}
   res.writeHead(200);res.end();return;
  }
  if(req.method==='POST'&&u.pathname==='/api/v1/services/audio/asr/transcription'){
   resolvedHeader=req.headers['x-dashscope-ossresourceresolve']||'';
   const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   assert.match(payload.input.file_urls[0],/^oss:\/\/dashscope-instant\/demo-dir-\d+\/[0-9a-f]{32}\.wav$/);
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify({output:{task_id:'task-silent',task_status:'PENDING'}}));
   return;
  }
  if(req.method==='GET'&&u.pathname==='/api/v1/tasks/task-silent'){
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify({output:{task_id:'task-silent',task_status:'FAILED',code:'SUCCESS_WITH_NO_VALID_FRAGMENT',results:[{subtask_status:'FAILED'}]}}));
   return;
  }
  res.writeHead(404);res.end();
 });
 srv.listen(0,'127.0.0.1');
 await once(srv,'listening');
 serverPort=srv.address().port;
 t.after(()=>new Promise(r=>srv.close(r)));

 const pool=createDashScopeAsrPool(loadConfig({ASR_PROVIDER:'dashscope',ASR_WORKERS:'4',ASR_TIMEOUT_SECONDS:'10'}),{
  allowLocalForTest:true,
  config:{
   DASHSCOPE_API_KEY:'sk-test-key',
   DASHSCOPE_WORKSPACE:'llm-demo123',
   DASHSCOPE_BASE_URL:`http://127.0.0.1:${serverPort}`,
   ASR_POLL_INTERVAL_MS:'100'
  }
 });
 t.after(()=>pool.close());
 const a1=wavBytes(1024),a2=wavBytes(1040),a3=wavBytes(1056);
 // Two different audios reuse the same cached getPolicy!
 assert.deepEqual(await pool.transcribe({data:a1,mime:'audio/wav',start:0,end:1,duration:1}),[]);
 assert.deepEqual(await pool.transcribe({data:a2,mime:'audio/wav',start:0,end:1,duration:1}),[]);
 assert.equal(policyCalls,1);
 assert.equal(uploadCalls,2);
 // Simulated 403 on cached policy refreshes getPolicy automatically and succeeds.
 failNextUpload403=true;
 assert.deepEqual(await pool.transcribe({data:a3,mime:'audio/wav',start:0,end:1,duration:1}),[]);
 assert.equal(policyCalls,2);
 assert.equal(uploadCalls,4);
 assert.equal(resolvedHeader,'enable');
 assert.equal(wsHeader,'llm-demo123');
 assert.equal(pool.stats().mode,'dashscope-temp');
});

test('云端识别异常（429 限流 / 任务失败 / 撤回中断）均会清理 OSS 临时文件并返回标准错误码',async t=>{
 let mode='429';
 const deletes=[];
 let serverPort=0;
 const srv=http.createServer(async(req,res)=>{
  const u=new URL(req.url,`http://127.0.0.1:${serverPort}`);
  for await(const _ of req){}
  if(req.method==='PUT'){res.writeHead(200);res.end();return}
  if(req.method==='DELETE'){deletes.push(u.pathname);res.writeHead(204);res.end();return}
  if(req.method==='POST'&&u.pathname==='/api/v1/services/audio/asr/transcription'){
   if(mode==='429'){res.writeHead(429);res.end('{}');return}
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify({output:{task_id:'task-err',task_status:'PENDING'}}));
   return;
  }
  if(req.method==='GET'&&u.pathname==='/api/v1/tasks/task-err'){
   res.writeHead(200,{'Content-Type':'application/json'});
   if(mode==='failed')res.end(JSON.stringify({output:{task_id:'task-err',task_status:'FAILED',code:'InvalidAudio'}}));
   else res.end(JSON.stringify({output:{task_id:'task-err',task_status:'RUNNING'}}));
   return;
  }
  res.writeHead(404);res.end();
 });
 srv.listen(0,'127.0.0.1');
 await once(srv,'listening');
 serverPort=srv.address().port;
 t.after(()=>new Promise(r=>srv.close(r)));

 const pool=createDashScopeAsrPool(loadConfig({ASR_PROVIDER:'dashscope',ASR_WORKERS:'2',ASR_TIMEOUT_SECONDS:'10'}),{
  allowLocalForTest:true,
  config:{
   DASHSCOPE_API_KEY:'sk-test-key',
   DASHSCOPE_BASE_URL:`http://127.0.0.1:${serverPort}`,
   OSS_BUCKET:'kkl-private-sh',
   OSS_UPLOAD_ENDPOINT:`http://127.0.0.1:${serverPort}`,
   OSS_SIGN_ENDPOINT:`http://127.0.0.1:${serverPort}`,
   OSS_ACCESS_KEY_ID:'LTAI5tTest',
   OSS_ACCESS_KEY_SECRET:'secret-xyz',
   ASR_POLL_INTERVAL_MS:'100'
  }
 });
 t.after(()=>pool.close());

 await assert.rejects(()=>pool.transcribe({data:wavBytes(1024),mime:'audio/wav',start:0,end:1,duration:1}),{code:'ASR_BUSY'});
 mode='failed';
 await assert.rejects(()=>pool.transcribe({data:wavBytes(1024),mime:'audio/wav',start:0,end:1,duration:1}),{code:'ASR_RECOGNIZE'});
 mode='hang';
 const ac=new AbortController();
 setTimeout(()=>ac.abort(),80);
 await assert.rejects(()=>pool.transcribe({data:wavBytes(1024),mime:'audio/wav',start:0,end:1,duration:1,signal:ac.signal}),{code:'ASR_ABORTED'});
 // Wait briefly for async finally cleanup after abort
 await new Promise(r=>setTimeout(r,80));
 assert.equal(deletes.length,3);
});

test('切换至 dashscope 后 AI 同意说明自动升级为 V1.1，旧版同意需重新确认',()=>{
 const v10=buildAiNotice('local');
 const v11=buildAiNotice('dashscope');
 assert.equal(v10.version,'AI 点评说明 V1.0');
 assert.equal(v11.version,'AI 点评说明 V1.1');
 assert.notEqual(v10.hash,v11.hash);
 assert.match(v11.document,/大模型服务（如阿里云、DeepSeek 等）/);
 assert.doesNotMatch(v11.document,/私有对象存储|阿里云百炼|Paraformer|SenseVoice/);

 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-ai-v11-'));
 try{
  const store=openDb(dir);
  const uid=id();
  store.run('INSERT INTO members(id,name,role,secret) VALUES(?,?,?,?)',uid,'测试考生','student','x');
  store.run('INSERT INTO consents(uid,hash,version,at,document) VALUES(?,?,?,?,?)',uid,'h','v',900,'doc');
  // Simulate old V1.0 consent
  store.run('INSERT INTO ai_choices(uid,hash,version,at,document,accepted) VALUES(?,?,?,?,?,1)',uid,v10.hash,v10.version,1000,v10.document);
  const auto=autoMod.install(store,{transcribe:async()=>[],review:async()=>({rules:Array(7).fill({})})},()=>null,()=>2000,loadConfig({ASR_PROVIDER:'dashscope'}));
  assert.equal(auto.notice.version,'AI 点评说明 V1.1');
  // Old V1.0 consent must require re-confirmation (null) under V1.1
  assert.equal(auto.choice(uid),null);
  auto.setChoice(uid,true);
  assert.equal(auto.choice(uid),true);
  auto.close();
  store.db.close();
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
