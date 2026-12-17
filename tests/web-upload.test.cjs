'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const client=fs.readFileSync(require.resolve('../public/common.js'),'utf8');
const cacheSource=fs.readFileSync(require.resolve('../public/upload-cache.js'),'utf8');
const key='fd'.repeat(32);
const session=()=>({
 active:true,cycleId:'course',notice:{hash:'v1'},uploadTickets:true,uploadCacheKey:key,
 user:{role:'student',acceptedAt:1,acceptedHash:'v1',id:'test-student'}
});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const blob=new Blob(['test voice recording'],{type:'audio/webm'});
const meta={clientId:'client-123',mode:'single',duration:4,marks:[0],qs:['TEST-001'],versions:[1]};

async function page(permits,posts=[],me=session(),indexedDB){
 const log=[],stages=[],visited=[];
 const responses=(data,status=200)=>({status,ok:status<400,json:async()=>data});
 class Upload{
  constructor(){this.upload={};this.headers={}}
  open(method,url){this.url=url}
  setRequestHeader(k,v){this.headers[k]=v}
  send(body){
   log.push({url:this.url,headers:this.headers,body,timeout:this.timeout});
   const [status,response]=posts.shift();
   this.status=status;this.response=response;
   if(!status)this.onerror();else this.onload();
   this.onloadend()
  }
 }
 const ctx={
  XMLHttpRequest:Upload,AbortController,TextEncoder,TextDecoder,Blob,crypto,indexedDB,
  document:{getElementById:()=>({open:false}),addEventListener(){},querySelectorAll:()=>[]},
  addEventListener(){},startStudent(){},stopStudent(){},
  location:{pathname:'/kkl-pilot/',replace:p=>visited.push(p)},
  setTimeout(fn,ms){if(ms<10000)return setImmediate(fn)},clearTimeout:clearImmediate,
  async fetch(url,options){
   if(url.endsWith('/me'))return responses(me);
   log.push({url,headers:options.headers,body:JSON.parse(options.body)});
   if(url.endsWith('/prepare')){
    const next=permits.shift();
    if(next instanceof Error)throw next;
    if(!next)throw Error('unexpected prepare');
    return responses(next,next.http)
   }
   return responses({ok:true})
  }
 };
 ctx.window=ctx;
 vm.createContext(ctx);
 vm.runInContext(cacheSource,ctx);
 vm.runInContext(client,ctx);
 await tick();
 return {ctx,log,visited,stages,submit:()=>ctx.uploadRecording(blob,meta,null,(text,waiting)=>stages.push({text,waiting}))}
}

test('申请、等候、确认上次上传都只带元数据，取得票后才发原始录音',async()=>{
 const p=await page([{status:'queued',position:7,retryAfterMs:100},{status:'uploading'},{status:'ready',ticket:'once'}],[[201,{id:'saved'}]]);
 assert.equal((await p.submit()).id,'saved');
 assert.deepEqual(p.log.map(r=>r.url.split('/').pop()),['prepare','prepare','prepare','recordings']);
 const expected={...meta,studentId:session().user.id};
 for(const r of p.log.slice(0,-1)){
  assert.deepEqual(r.body,expected);
  assert.equal(r.headers['X-Account'],expected.studentId);
  assert.equal(r.headers['X-KKL-Surface'],'student')
 }
 const r=p.log.at(-1);
 assert.equal(r.timeout,300000);
 assert.equal(r.headers['X-Upload-Ticket'],'once');
 assert.deepEqual(JSON.parse(decodeURIComponent(r.headers['X-Recording'])),expected);
 assert.equal(r.body,blob);assert.equal(r.headers['Content-Type'],blob.type);
 assert.ok(p.stages.some(s=>s.waiting&&s.text.includes('第 7 位')));
 assert.equal(p.stages.at(-1).waiting,false)
});

test('响应丢失先查同一份提交，已保存的不会重新传录音',async()=>{
 const p=await page([{status:'ready',ticket:'t1'},{status:'saved',id:'existing'}],[[0]],{...session(),uploadTimeoutSeconds:600});
 assert.equal((await p.submit()).id,'existing');
 assert.equal(p.log.length,3);assert.equal(p.log[1].body,blob);
 assert.equal(p.log[1].timeout,660000);
 assert.deepEqual(p.log[0].body,p.log[2].body)
});

test('过期票重新申请，排队中止会释放名额，失败自动重试有上限',async()=>{
 const p=await page([{status:'ready',ticket:'old'},{status:'ready',ticket:'fresh'}],[[409,{error:'已失效'}],[201,{id:'new'}]]);
 assert.equal((await p.submit()).id,'new');
 assert.equal(p.log.at(-1).headers['X-Upload-Ticket'],'fresh');
 const q=await page([{status:'queued',position:4}]);
 const pending=q.submit();
 await tick();
 q.ctx.cancelUpload();
 await assert.rejects(pending,/已停止等待/);
 assert.equal(q.log.length,2);assert.match(q.log[1].url,/cancel$/);
 assert.deepEqual(q.log[1].body,{studentId:session().user.id,clientId:meta.clientId});
 const down=await page(Array(3).fill(new TypeError('offline')));
 await assert.rejects(down.submit(),/网络/);
 assert.equal(down.log.filter(x=>x.url.endsWith('/prepare')).length,3);
 const full=await page([{http:429,error:'等候区已满'}]);
 await assert.rejects(full.submit(),/已满/);
 assert.equal(full.log.filter(x=>x.url.endsWith('/prepare')).length,1);
 assert.equal(full.log.some(x=>x.body===blob),false)
});

// Only the storage layer is simulated. Encryption and authentication run
// through WebCrypto with real array buffers, keys, metadata and audio bytes.
function database(){
 let next=0;
 const rows=new Map();
 const store={
  getAllKeys:()=>({result:[...rows.keys()]}),get:id=>({result:rows.get(id)}),
  add(row){rows.set(++next,structuredClone(row));return {result:next}},
  clear(){rows.clear()},delete(id){rows.delete(id)}
 };
 const db={close(){},transaction(){
  const tx={objectStore:()=>store};
  queueMicrotask(()=>tx.oncomplete());return tx
 }};
 return {rows,open(){
  const open={result:db};
  queueMicrotask(()=>open.onsuccess());return open
 }}
}
function cache(db,state=session()){
 const ctx={TextEncoder,TextDecoder,crypto,Blob,indexedDB:db,setTimeout(){},clearTimeout(){}};
 ctx.window=ctx;vm.runInNewContext(cacheSource,ctx);
 return ctx.createUploadCache('/kkl-pilot',state)
}
test('当前会话可恢复原始录音和编号，持久化仅包含密文、随机数和期限',async()=>{
 const db=database(),c=cache(db);
 const {id,expires}=await c.save(blob,meta);
 assert.ok(expires>Date.now()&&expires<=Date.now()+86400000);
 const row=db.rows.get(id);
 assert.deepEqual(Object.keys(row).sort(),['data','expires','iv']);
 for(const value of [key,meta.clientId,session().user.id,await blob.text()]){
  assert.equal(Buffer.from(row.data).includes(value),false)
 }
 const reload=await page([],[],session(),db);
 const restored=await reload.ctx.uploadCache.restore();
 assert.deepEqual(JSON.parse(JSON.stringify(restored.meta)),meta);
 assert.equal(restored.blob.type,blob.type);
 assert.equal(await restored.blob.text(),await blob.text());
 await c.remove(id);assert.equal(db.rows.size,0);
 assert.equal(await c.restore(),null)
});
test('换号、换批次、更换登录密钥、篡改或失效都无法恢复，退出时清空缓存',async()=>{
 const db=database(),s=session();
 for(const state of [{...s,user:{...s.user,id:'other'}},{...s,cycleId:'new'},{...s,uploadCacheKey:'12'.repeat(32)},{...s,serverNow:Date.now()+86400100}]){
  assert.ok(await cache(db).save(blob,meta));
  assert.equal(await cache(db,state).restore(),null);
  assert.equal(db.rows.size,0)
 }
 const record=await cache(db).save(blob,meta);
 db.rows.get(record.id).expires++;
 assert.equal(await cache(db).restore(),null);
 const p=await page([],[],s,db);
 assert.ok(await p.ctx.uploadCache.save(blob,meta));
 await p.ctx.logout();assert.equal(db.rows.size,0);assert.deepEqual(p.visited,['/kkl-pilot/'])
});
test('存储不可用或者未收到密钥时，仍可申请并上传',async()=>{
 for(const db of [null,{open(){throw Error('quota')}},database()]){
  const state=session();
  if(db?.rows)delete state.uploadCacheKey;
  const p=await page([{status:'ready',ticket:'once'}],[[201,{id:'ok'}]],state,db);
  assert.ok(!await p.ctx.uploadCache?.save(blob,meta));
  assert.equal((await p.submit()).id,'ok')
 }
});
