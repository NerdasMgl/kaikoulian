'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createUploadQueue}=require('../lib/upload-queue.cjs');

function fixture(t,options={}){
 let now=1000;
 const queue=createUploadQueue({
  UPLOAD_CONCURRENCY:1,UPLOAD_QUEUE_MAX:2,UPLOAD_QUEUE_TIMEOUT_SECONDS:180,
  UPLOAD_TICKET_TTL_SECONDS:30,UPLOAD_POLL_INTERVAL_MS:1000,...options
 },()=>now);
 t.after(queue.close);
 return {...queue,tick:ms=>now+=ms}
}

test('等待和预留按账号与录音去重，先来先传，轮询不会覆盖授权快照',t=>{
 const q=fixture(t);
 const first=q.prepare('a','1');
 const context={approvedAt:111};
 assert.deepEqual(q.prepare('b','1',context),{status:'queued',position:1,retryAfterMs:1000});
 assert.equal(q.prepare('c','1').position,2);
 assert.throws(()=>q.prepare('d','1'),{codeHTTP:429});
 assert.deepEqual(q.prepare('a','1'),first);
 assert.equal(q.prepare('b','1',{approvedAt:222}).position,1);
 assert.deepEqual(q.stats(),{limit:1,queueMax:2,reserved:1,active:0,running:1,queued:2});
 const a=q.acquire('a','1',first.ticket);
 assert.deepEqual(q.prepare('a','1'),{status:'uploading',retryAfterMs:1000});
 a.release();a.release();
 assert.equal(q.prepare('c','1').position,1);
 const second=q.prepare('b','1',{approvedAt:333});
 assert.deepEqual(Object.keys(second).sort(),['expiresAt','status','ticket']);
 const b=q.acquire('b','1',second.ticket,{approvedAt:444});
 assert.equal(b.context,context);
 assert.deepEqual(q.stats(),{limit:1,queueMax:2,reserved:0,active:1,running:1,queued:1});
 b.release();
 assert.equal(q.prepare('c','1').status,'ready')
});

test('上传票绑定考生和录音，不能冒领、复用或用旧接口插队',t=>{
 const q=fixture(t,{UPLOAD_CONCURRENCY:2});
 const {ticket}=q.prepare('a','1');
 const {ticket:other}=q.prepare('b','1');
 for(const attempt of [['a','2',ticket],['b','1',ticket],['a','1',''],['a','1',other]]){
  assert.throws(()=>q.acquire(...attempt),{codeHTTP:409})
 }
 assert.throws(()=>q.acquire('a','1'),{codeHTTP:429});
 assert.equal(q.prepare('d','1').position,1);
 assert.throws(()=>q.acquire('c','1'),{codeHTTP:429});
 const a=q.acquire('a','1',ticket);
 assert.throws(()=>q.acquire('a','1',ticket),{codeHTTP:409});
 a.release();
 assert.throws(()=>q.acquire('c','1'),{codeHTTP:429});
 q.cancel('d','1');
 const newTicket=q.prepare('a','1').ticket;
 assert.notEqual(newTicket,ticket);
 assert.throws(()=>q.acquire('a','1',ticket),{codeHTTP:409});
 const retry=q.acquire('a','1',newTicket);
 a.release();
 assert.equal(q.stats().active,1);
 retry.release();
 const legacy=q.acquire('c','1',undefined,42);
 assert.equal(legacy.context,42);
 assert.equal(q.prepare('c','1').status,'uploading');
 legacy.release()
});

test('排队上限为零时仍可预留空闲名额，满额拒绝，取消后立即复用',t=>{
 const q=fixture(t,{UPLOAD_QUEUE_MAX:0});
 assert.equal(q.prepare('a','1').status,'ready');
 assert.throws(()=>q.prepare('a','2'),{codeHTTP:429});
 assert.equal(q.stats().queued,0);
 q.cancel('other','1');
 assert.throws(()=>q.acquire('b','1'),{codeHTTP:429});
 q.cancel('a','1');
 const legacy=q.acquire('b','1');
 assert.throws(()=>q.prepare('a','2'),{codeHTTP:429});
 legacy.release();
 assert.equal(q.prepare('a','2').status,'ready')
});

test('取消中间一份录音后其余位置前移，同账号新提交重新排到队尾',t=>{
 const q=fixture(t,{UPLOAD_QUEUE_MAX:3});
 const first=q.acquire('x','1');
 for(const [i,uid] of ['a','b','c'].entries())assert.equal(q.prepare(uid,'1').position,i+1);
 q.cancel('b','1');
 assert.equal(q.prepare('c','1').position,2);
 assert.equal(q.prepare('b','1').position,3);
 first.release();
 assert.equal(q.prepare('a','1').status,'ready');
 assert.equal(q.prepare('c','1').position,1);
 assert.equal(q.prepare('b','1').position,2)
});

test('票过期自动交给队首且不因查询延期，上传开始后由接收超时负责释放',t=>{
 const q=fixture(t,{UPLOAD_TICKET_TTL_SECONDS:1,UPLOAD_POLL_INTERVAL_MS:10000});
 const first=q.prepare('a','1');
 assert.equal(first.expiresAt,2000);
 assert.equal(q.prepare('b','1').retryAfterMs,500);
 q.tick(999);
 assert.deepEqual(q.prepare('a','1'),first);
 q.tick(1);
 assert.throws(()=>q.acquire('a','1',first.ticket),{codeHTTP:409});
 assert.equal(q.prepare('a','1').position,1);
 const b=q.acquire('b','1',q.prepare('b','1').ticket);
 q.tick(10000);
 assert.equal(q.stats().queued,0);
 assert.equal(q.stats().active,1);
 b.release();
 assert.equal(q.stats().running,0)
});

test('断线的排队者让出位置，轮询不能无限延长总等待，超时后仅提示一次',t=>{
 const q=fixture(t,{UPLOAD_QUEUE_TIMEOUT_SECONDS:15});
 const active=q.acquire('a','1');
 q.prepare('b','1');
 q.prepare('c','1');
 q.tick(6000);
 assert.equal(q.prepare('c','1').position,2);
 q.tick(4000);
 assert.equal(q.prepare('c','1').position,1);
 q.tick(4999);
 assert.equal(q.prepare('c','1').status,'queued');
 q.tick(1);
 active.release();
 assert.equal(q.stats().running,0);
 assert.throws(()=>q.prepare('c','1'),{codeHTTP:429,message:/排队超时/});
 assert.equal(q.prepare('c','1').status,'ready')
});

test('账号撤回、清场和停服放弃等待与预留，正在写文件的请求仍计入并发',t=>{
 const q=fixture(t,{UPLOAD_CONCURRENCY:2});
 const active=q.acquire('a','1');
 const old=q.prepare('a','2');
 q.prepare('a','3');
 q.prepare('b','1');
 q.cancel('a');
 assert.throws(()=>q.acquire('a','2',old.ticket),{codeHTTP:409});
 assert.equal(q.prepare('b','1').status,'ready');
 q.prepare('c','1');
 q.clear();
 assert.deepEqual(q.stats(),{limit:2,queueMax:2,reserved:0,active:1,running:1,queued:0});
 q.prepare('b','1');
 q.close();q.close();
 assert.throws(()=>q.prepare('d','1'),{codeHTTP:429});
 assert.throws(()=>q.acquire('d','1'),{codeHTTP:429});
 active.release();
 assert.equal(q.stats().running,0)
});

test('300 名用户同时申请只预留 20 个名额，之后逐个交接且不漏号',t=>{
 const q=fixture(t,{UPLOAD_CONCURRENCY:20,UPLOAD_QUEUE_MAX:300});
 const users=Array.from({length:300},(_,i)=>'student-'+i);
 const initial=users.map(uid=>q.prepare(uid,'1'));
 assert.equal(initial.filter(x=>x.status==='ready').length,20);
 assert.equal(q.stats().queued,280);
 for(const uid of users){
  const token=q.prepare(uid,'1');
  assert.equal(token.status,'ready');
  const job=q.acquire(uid,'1',token.ticket);
  assert.ok(q.stats().running<=20);
  job.release()
 }
 assert.equal(q.stats().running,0);
 assert.equal(q.stats().queued,0)
});
