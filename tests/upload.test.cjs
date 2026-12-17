'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {PassThrough}=require('node:stream');
const {once}=require('node:events');
const {audioFile,audioPart,audioPath,audioDir,ownedName}=require('../lib/audio-storage.cjs');
const {createGate}=require('../lib/gate.cjs');
const {createUploads}=require('../lib/upload.cjs');

test('并发排队按先后顺序交接，取消立即腾出位置，重复释放不增加容量',async()=>{
 const gate=createGate(1,2,5000);
 const release=await gate.acquire();
 const controller=new AbortController();
 const dropped=gate.acquire(controller.signal),first=gate.acquire();
 await assert.rejects(gate.acquire(),{codeHTTP:429});
 controller.abort();
 await assert.rejects(dropped,{codeHTTP:499});
 await assert.rejects(gate.acquire(controller.signal),{codeHTTP:499});
 const second=gate.acquire();
 assert.deepEqual(gate.stats(),{running:1,queued:2,limit:1});
 release();release();
 assert.deepEqual(gate.stats(),{running:1,queued:1,limit:1});
 (await first)();
 (await second)();
 assert.deepEqual(gate.stats(),{running:0,queued:0,limit:1});
});

test('排队超时和禁止排队都不占用后续名额',async()=>{
 for(const queueMax of [0,1]){
  const gate=createGate(1,queueMax,10);
  const release=await gate.acquire();
  const waiting=gate.acquire();
  assert.equal(gate.stats().queued,queueMax);
  await assert.rejects(waiting,{codeHTTP:429});
  assert.equal(gate.stats().queued,0);
  release();
  (await gate.acquire())();
 }
});

const rid=i=>i.toString(16).padStart(32,'0');
function fixture(t,options={},max=1024){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-upload-'));
 const folder=audioDir(dir);
 t.after(()=>{
  try{assert.ok(fs.readdirSync(folder).every(name=>ownedName(name)&&name.endsWith('.audio')))}
  finally{fs.rmSync(dir,{recursive:true,force:true})}
 });
 return {...createUploads({
  UPLOAD_CONCURRENCY:1,UPLOAD_PREPARE_CONCURRENCY:1,UPLOAD_TIMEOUT_SECONDS:10,...options
 },dir,max),dir,folder};
}
function request(headers={}){
 const req=new PassThrough();
 req.headers=headers;
 return req;
}
const never=()=>assert.fail('不应保存录音');

test('分块接收只保留前 128 字节，元数据提交前已写入私有文件',async t=>{
 const {receive,stats,dir,folder}=fixture(t,{},1024*1024);
 const content=Buffer.alloc(1024*1024);
 for(let i=0;i<content.length;i++)content[i]=i%251;
 const req=request();
 const result=receive(req,rid(1),({prefix,size,relativePath})=>{
  const name=audioPath(dir,relativePath,rid(1));
  assert.equal(relativePath,audioFile(rid(1)));
  assert.equal(fs.statSync(folder).mode&0o777,0o700);
  assert.equal(fs.statSync(name).mode&0o777,0o600);
  assert.equal(fs.statSync(name).nlink,1);
  assert.deepEqual(fs.readdirSync(folder),[path.basename(name)]);
  assert.deepEqual(prefix,content.subarray(0,128));
  assert.equal(size,content.length);
  assert.deepEqual(fs.readFileSync(name),content);
  return {id:rid(1),created:true}
 });
 req.write(content.subarray(0,7));
 for(let offset=7;offset<content.length;offset+=65535){
  req.write(content.subarray(offset,offset+65535));
 }
 req.end();
 assert.deepEqual(await result,{id:rid(1),created:true});
 assert.deepEqual(fs.readFileSync(audioPath(dir,audioFile(rid(1)))),content);
 assert.equal(stats().writes.running,0);
});

test('校验失败、数据库回滚或交卷重复都会移除未确认文件，重名时保留原件',async t=>{
 const {receive,stats,dir,folder}=fixture(t);
 for(const codeHTTP of [422,500]){
  const invalid=request();
  invalid.end('unknown');
  await assert.rejects(receive(invalid,rid(1),({prefix,size})=>{
   assert.equal(prefix.toString(),'unknown');
   assert.equal(size,7);
   throw Object.assign(Error('invalid'),{codeHTTP})
  }),{codeHTTP});
  assert.deepEqual(fs.readdirSync(folder),[]);
 }
 const duplicate=request();
 duplicate.end('duplicate');
 const saved={id:rid(2),created:false};
 assert.deepEqual(await receive(duplicate,rid(1),()=>saved),saved);
 assert.deepEqual(fs.readdirSync(folder),[]);
 const name=audioPath(dir,audioFile(rid(2)));
 fs.writeFileSync(name,'original');
 const collision=request();
 collision.end('repeated');
 await assert.rejects(receive(collision,rid(2),never),{code:'EEXIST'});
 assert.equal(fs.readFileSync(name,'utf8'),'original');
 assert.equal(stats().writes.running,0);
});

test('两种超限均返回 413，断线清除半成品',async t=>{
 const {receive,stats,folder,dir}=fixture(t);
 const large=request({'content-length':'1025'});
 large.end();
 await assert.rejects(receive(large,rid(1),never),{codeHTTP:413});
 const chunked=request();
 chunked.end(Buffer.alloc(1025));
 await assert.rejects(receive(chunked,rid(1),never),{codeHTTP:413});
 const active=request();
 const held=receive(active,rid(2),never);
 active.write('abc');
 await once(active,'resume');
 assert.ok(fs.existsSync(audioPath(dir,audioPart(rid(2)))));
 active.destroy(Error('socket closed'));
 await assert.rejects(held,{codeHTTP:499});
 assert.equal(stats().writes.running,0);
 assert.deepEqual(fs.readdirSync(folder),[]);
});

test('慢上传超时清理临时文件，保留后续请求处理能力',async t=>{
 const {receive,stats,folder}=fixture(t,{UPLOAD_TIMEOUT_SECONDS:0.08});
 const slow=request();
 slow.write('pending');
 await assert.rejects(receive(slow,rid(1),never),{codeHTTP:408});
 slow.end();
 assert.deepEqual(fs.readdirSync(folder),[]);
 assert.equal(stats().writes.running,0);
});

test('撤回和结束批次可中止尚未接收、在途和已落盘尚未入库的录音',async t=>{
 const {receive,stats,folder}=fixture(t);
 const withdrawal=Object.assign(Error('已撤回'),{codeHTTP:403});
 const ended=Object.assign(Error('本轮已结束'),{codeHTTP:410});
 const controller=new AbortController();
 const pending=request();
 const held=receive(pending,rid(1),never,controller.signal);
 pending.write('abc');
 await once(pending,'resume');
 controller.abort(withdrawal);
 await assert.rejects(held,e=>e===withdrawal);
 pending.end();
 assert.deepEqual(fs.readdirSync(folder),[]);
 const inactive=request();
 inactive.end('stale');
 await assert.rejects(receive(inactive,rid(1),never,controller.signal),e=>e===withdrawal);
 const ready=request(),batch=new AbortController();
 const link=fs.promises.link;
 t.mock.method(fs.promises,'link',async(...args)=>{
  await link(...args);
  batch.abort(ended);
 });
 ready.end('ready');
 await assert.rejects(receive(ready,rid(1),never,batch.signal),e=>e===ended);
 assert.deepEqual(fs.readdirSync(folder),[]);
 assert.equal(stats().writes.running,0);
});

test('磁盘空间耗尽时返回 507 并清理本次上传',async t=>{
 const {receive,folder}=fixture(t);
 t.mock.method(fs.promises,'link',async()=>{throw Object.assign(Error(),{code:'ENOSPC'})});
 const req=request();
 req.end('audio');
 await assert.rejects(receive(req,rid(1),never),{codeHTTP:507});
 assert.deepEqual(fs.readdirSync(folder),[]);
});

test('300 个合成录音在 8 路并发下独立保存，文件与记录一一对应',async t=>{
 const {receive,stats,dir,folder}=fixture(t,{UPLOAD_CONCURRENCY:8});
 await Promise.all(Array.from({length:8},async(_,worker)=>{
  for(let i=worker;i<300;i+=8){
   const req=request();
   req.end(Buffer.from(String(i)));
   const record=await receive(req,rid(i),({size,relativePath})=>{
    assert.equal(relativePath,audioFile(rid(i)));
    assert.equal(size,String(i).length);
    return {id:rid(i),created:true}
   });
   assert.equal(record.id,rid(i));
   assert.equal(fs.readFileSync(audioPath(dir,audioFile(record.id)),'utf8'),String(i));
  }
 }));
 assert.equal(fs.readdirSync(folder).length,300);
 assert.deepEqual(stats().writes,{running:0,queued:0,limit:1});
});

test('文件落盘并发可以和上传接收分开配置',async t=>{
 const {receive,stats}=fixture(t,{UPLOAD_CONCURRENCY:4,UPLOAD_PREPARE_CONCURRENCY:2});
 const barrier=Promise.withResolvers(),both=Promise.withResolvers();
 const link=fs.promises.link;
 let active=0,peak=0;
 t.mock.method(fs.promises,'link',async(...args)=>{
  peak=Math.max(peak,++active);
  if(active===2)both.resolve();
  try{await barrier.promise;await link(...args)}
  finally{active--}
 });
 const jobs=Array.from({length:4},(_,i)=>{
  const req=request();
  req.end(String(i));
  return receive(req,rid(i),()=>({id:rid(i),created:true}))
 });
 try{
  await both.promise;
  assert.equal(stats().writes.running,2);
  assert.equal(stats().writes.limit,2)
 }finally{barrier.resolve()}
 assert.equal((await Promise.all(jobs)).length,4);
 assert.equal(peak,2);
});
