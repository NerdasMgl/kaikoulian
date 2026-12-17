'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../public/common.js'),'utf8');
const tick=()=>new Promise(done=>setImmediate(done));
const response=(body,status=200)=>({ok:status===200,status,json:async()=>body});

// Exercise the actual shared client. Each simulated page has independent
// lifecycle events, while both use the same origin and API prefix.
async function page(surface='student'){
 const staff=surface==='studio',prefix='/kkl-pilot',id=surface+'-1';
 const snapshot=()=>({
  active:true,cycleId:'round-1',serverNow:Date.now(),notice:{hash:'v1',endAt:null},
  user:{id,role:staff?'teacher':'student',acceptedAt:1,acceptedHash:'v1',aiAccepted:false}
 });
 const requests=[],actions=[],replies=[],root={innerHTML:'',replaceChildren(){this.innerHTML=''}};
 const doc=new EventTarget(),win=new EventTarget();
 Object.assign(doc,{hidden:false,getElementById:k=>k==='root'?root:{open:false},querySelectorAll:()=>[]});
 const start=user=>{actions.push('start '+user.id);root.innerHTML='已进入 '+user.id};
 const stop=()=>actions.push('stop');
 class Upload{
  constructor(){this.upload={};this.headers={}}
  open(method,url){this.method=method;this.url=url}
  setRequestHeader(key,value){this.headers[key]=value}
  send(){requests.push(this);this.status=200;this.response={id:'record-1'};this.onload()}
 }
 const ctx={
  document:doc,addEventListener:win.addEventListener.bind(win),XMLHttpRequest:Upload,
  location:{pathname:prefix+(staff?'/studio':'/'),replace:p=>actions.push('replace '+p),reload:()=>actions.push('reload')},
  setTimeout(){},clearTimeout(){},brandMark(){return ''},scrollTo(){},
  startStudent:start,startStudio:start,[staff?'stopStudio':'stopStudent']:stop,
  async fetch(url,opts){
   requests.push({url,...opts});
   if(url!==prefix+'/api/me')return response({ok:true});
   return replies.length?replies.shift()():response(snapshot())
  }
 };
 ctx.window=ctx;
 vm.runInNewContext(src,ctx);
 await tick();
 const visible=async hidden=>{doc.hidden=hidden;doc.dispatchEvent(new Event('visibilitychange'));await tick()};
 const online=async()=>{win.dispatchEvent(new Event('online'));await tick()};
 function intact(){
  assert.deepEqual(actions,['start '+id]);
  assert.equal(root.innerHTML,'已进入 '+id);
  assert.ok(requests.every(r=>!r.url.endsWith('/logout')))
 }
 intact();
 return {ctx,id,snapshot,actions,replies,requests,visible,online,intact}
}

test('考生和工作台请求各自的会话，首次查询、业务请求、录音上传都携带正确端标识',async()=>{
 for(const surface of ['student','studio']){
  const {ctx,id,requests}=await page(surface);
  await ctx.api('/me');
  await ctx.api('/feedback',{text:'测试'});
  if(surface==='student')await ctx.uploadRecording({type:'audio/webm'},{qid:'example'});
  assert.equal(requests.length,surface==='student'?4:3);
  assert.equal(requests[0].url,'/kkl-pilot/api/me');
  if(surface==='student')assert.equal(requests.at(-1).url,'/kkl-pilot/api/recordings');
  for(const [i,req] of requests.entries()){
   const headers=new Headers(req.headers);
   assert.equal(headers.get('X-KKL-Surface'),surface);
   assert.equal(headers.get('X-Account'),i?id:null)
  }
 }
});

test('切到后台再回来只核对会话，核对中重复聚焦或联网不会重启练习',async()=>{
 const p=await page();
 let finish;
 p.replies.push(()=>new Promise(resolve=>{finish=resolve}));
 await p.visible(true);
 assert.equal(p.requests.length,1);
 await p.visible(false);
 assert.equal(p.requests.length,2);
 await p.visible(true);await p.visible(false);await p.online();
 assert.equal(p.requests.length,2);
 finish(response(p.snapshot()));await tick();p.intact();
 await p.visible(true);await p.visible(false);
 assert.equal(p.requests.length,3);
 assert.ok(p.requests.slice(1).every(r=>r.url==='/kkl-pilot/api/me'&&r.headers['X-Account']===p.id));
 p.intact()
});

test('短暂断网、网关故障及缺少 user 的响应均不会误退出，恢复网络后继续核对',async()=>{
 const p=await page();
 const {user,...incomplete}=p.snapshot();
 for(const fail of [()=>{throw new TypeError('offline')},()=>response({},503),()=>response(incomplete)]){
  const before=p.requests.length;
  p.replies.push(fail);
  await p.visible(true);await p.visible(false);
  assert.equal(p.requests.length,before+1);p.intact();
  await p.online();
  assert.equal(p.requests.length,before+2);
  assert.equal(p.requests.at(-1).url,'/kkl-pilot/api/me');
  p.intact()
 }
});

test('同一轮中明确 user 为 null 时重新加载登录页，不能保留旧账号内容',async()=>{
 const p=await page();
 p.replies.push(()=>response({...p.snapshot(),user:null}));
 await p.visible(true);await p.visible(false);
 assert.deepEqual(p.actions,['start '+p.id,'stop','reload'])
});

test('服务端明确结束本轮时清空旧页面并停止后续复查',async()=>{
 const p=await page();
 p.replies.push(()=>response({...p.snapshot(),notice:null,active:false,ended:true,user:null}));
 await p.visible(true);await p.visible(false);
 assert.deepEqual(p.actions,['start '+p.id,'stop','replace /kkl-pilot/closed#ended']);
 await p.online();await p.visible(true);await p.visible(false);
 assert.equal(p.requests.length,2)
});
