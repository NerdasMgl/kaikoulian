'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {start}=require('../server.cjs'),{loadBank}=require('../lib/bank.cjs'),{token}=require('../lib/store.cjs');
const bank=loadBank().filter(q=>q.id==='RG-028'),DAY=86400000;
const form=(action,username,studio=false,invite)=>({action,username,password:'A-'+tokenForTest,studio,...(invite?{invite}:{})}),tokenForTest=token();
const cookieName='__Secure-kklPilot';
async function browser(t){
 const conf={dir:fs.mkdtempSync(path.join(os.tmpdir(),'kkl-surface-')),admin:token(),origin:'https://test.invalid',operator:'测试',contact:'x@example.invalid',prefix:'/kkl-pilot'};
 let now=Date.UTC(2026,11,16),app,port;
 async function stop(){if(app?.server.listening)await new Promise(resolve=>app.server.close(resolve))}
 async function restart(){
  await stop();app=start(conf,bank,()=>now);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));port=app.server.address().port;
 }
 t.after(async()=>{await stop();fs.rmSync(conf.dir,{recursive:true,force:true})});
 await restart();
 const jar=new Map(),ids={};
 const go=surface=>async(p,body,status=200,extra={})=>{
  const headers={host:'test.invalid',origin:conf.origin,cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),'X-KKL':'1','Content-Type':'application/json',...surface&&{'X-KKL-Surface':surface},...ids[surface]&&{'X-Account':ids[surface]},...extra};
  const r=await new Promise((resolve,reject)=>{
   const req=http.request({hostname:'127.0.0.1',port,path:'/api'+p,headers,method:body===undefined?'GET':'POST'},res=>{
    const chunks=[];res.on('data',x=>chunks.push(x));res.on('error',reject);
    res.on('end',()=>resolve({status:res.statusCode,h:res.headers,b:Buffer.concat(chunks)}))
   });req.on('error',reject);req.end(body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body))
  });
  assert.equal(r.status,status,surface+' '+p+' '+r.status);
  for(const ck of r.h['set-cookie']||[]){
   const [k,v]=ck.split(';')[0].split('=');
   assert.match(ck,/; Path=\/kkl-pilot\/; HttpOnly; SameSite=Strict; Max-Age=(0|2592000); Secure$/);
   if(surface)assert.equal(k,cookieName+'-'+surface);
   if(v)jar.set(k,v);else jar.delete(k);
  }
  if(!r.h['content-type']?.startsWith('application/json'))return r.b;
  const result=JSON.parse(r.b);if(p==='/me'&&surface)ids[surface]=result.user?.id;
  return result
 };
 const a=go('studio'),s=go('student'),media=go('');
 await a('/login',{studio:true,code:conf.admin});
 const admin=(await a('/me')).user;await a('/cycle/start',{});
 const invite=(await a('/invite-links',{maxUses:100},201)).code;
 return {a,s,media,jar,admin,invite,restart,advance:n=>now+=n}
}
test('同一浏览器，工作台发码→考生答题→回到原工作台，切后台和重启均不串号',async t=>{
 const {a,s,media,admin,invite,advance,restart,jar}=await browser(t);
 const {codes:[code]}=await a('/invite',{count:1,role:'student'});
 const first=jar.get(cookieName+'-studio');
 await s('/login',{code,studio:false});
 const {notice,user}=await s('/me');assert.equal(user.role,'student');
 await s('/consent',{hash:notice.hash,version:notice.version,agree:true,audio:true});
 const meta={studentId:user.id,clientId:token(),mode:'single',duration:1,qs:['RG-028'],versions:[1],marks:[0]};
 const wav=Buffer.alloc(16044);wav.write('RIFF');wav.write('WAVE',8);
 const {id}=await s('/recordings',wav,201,{'Content-Type':'audio/wav','X-Recording':encodeURIComponent(JSON.stringify(meta))});
 await s('/feedback',{kind:'feature',text:'测试建议'});
 advance(38*60000);
 assert.equal(jar.get(cookieName+'-studio'),first);assert.equal((await a('/me')).user.id,admin.id);
 assert.equal((await a('/records'))[0].id,id);assert.equal((await a('/feedback')).length,1);
 await s('/accounts',undefined,403);
 assert.deepEqual(await media('/audio/'+id+'?studio=0'),wav);
 assert.deepEqual(await media('/audio/'+id+'?studio=1'),wav);
 await a('/login',form('bind','管理员甲',true));await s('/login',form('bind','学员乙'));
 advance(9*DAY);await restart();
 for(let i=0;i<4;i++){
  const [teacher,pupil]=await Promise.all([a('/me'),s('/me')]);
  assert.equal(teacher.user.id,admin.id);assert.equal(pupil.user.id,user.id);assert.equal(pupil.user.acceptedHash,notice.hash)
 }
 await s('/logout',{},409,{'X-Account':admin.id});
 assert.equal((await s('/me')).user.id,user.id);
 await s('/logout',{});assert.equal((await s('/me')).user,null);
 assert.equal((await a('/me')).user.id,admin.id);
 await media('/audio/'+id+'?studio=0',undefined,401);
 assert.deepEqual(await media('/audio/'+id+'?studio=1'),wav);
 await s('/login',form('register','新考生',false,invite));
 await s('/me');await s('/consent',{hash:notice.hash,version:notice.version,agree:true,audio:true});
 await media('/audio/'+id+'?studio=0',undefined,404);
 assert.deepEqual(await media('/audio/'+id+'?studio=1'),wav);
});
test('先考生后工作台，密码登录、独立退出、30 天失效、账号撤回',async t=>{
 const {a,s,admin,invite,advance}=await browser(t);
 await a('/login',form('bind','主管人员',true));await a('/logout',{});
 await s('/login',form('register','同学甲',false,invite));const pupil=(await s('/me')).user;
 await s('/logout',{});await s('/login',form('password','同学甲'));
 await a('/login',form('password','主管人员',true));
 assert.equal((await a('/me')).user.id,admin.id);assert.equal((await s('/me')).user.id,pupil.id);
 await a('/logout',{});assert.equal((await a('/me')).user,null);
 assert.equal((await s('/me')).user.id,pupil.id);
 await a('/login',form('password','主管人员',true));await a('/me');
 advance(29*DAY);assert.equal((await s('/me')).user.id,pupil.id);
 await s('/login',form('password','同学甲'));
 advance(DAY+1);assert.equal((await a('/me')).user,null);assert.equal((await s('/me')).user.id,pupil.id);
 await a('/login',form('password','主管人员',true));
 await s('/withdraw',{confirm:true});assert.equal((await a('/me')).user.id,admin.id);
 assert.equal((await s('/me')).user,null)
});
test('升级时兼容旧管理员会话，旧页面复查、绑定及切换不注销考生',async t=>{
 const {a,s,media,jar,admin,invite}=await browser(t);
 jar.set(cookieName,jar.get(cookieName+'-studio'));jar.delete(cookieName+'-studio');
 assert.equal((await s('/me')).user,null);
 await s('/login',form('register','同学乙',false,invite));const pupil=(await s('/me')).user;
 assert.equal((await media('/me',undefined,200,{'X-Account':admin.id})).user.id,admin.id);
 assert.equal((await a('/me')).user.id,admin.id);
 await a('/login',form('bind','旧管理员',true));
 await a('/logout',{});assert.equal((await a('/me')).user,null);
 assert.equal((await s('/me')).user.id,pupil.id);
 await s('/login',form('register','新老师',true),400);
 await media('/me',undefined,400,{'X-KKL-Surface':'other'})
});
