'use strict';
// On the server only. Read admin credentials locally; never print them or the session.
const fs=require('node:fs'),https=require('node:https'),assert=require('node:assert/strict');
const conf=Object.fromEntries(fs.readFileSync('/etc/kkl-pilot.env','utf8').trim().split('\n').map(s=>[s.split('=')[0],s.slice(s.indexOf('=')+1)]));
const o=new URL(conf.KKL_ORIGIN),prefix=conf.KKL_PATH;
assert.equal(o.protocol,'https:');assert.equal(prefix,'/kkl-pilot');
let cookie='',uid='';
function visit(path,body,surface='studio'){
 const headers={Host:o.host,Origin:o.origin,'X-KKL':'1','X-KKL-Surface':surface,'Content-Type':'application/json'};
 if(cookie)headers.Cookie=cookie;
 if(uid)headers['X-Account']=uid;
 return new Promise((resolve,reject)=>{
  const req=https.request({hostname:'127.0.0.1',servername:'',checkServerIdentity:(_,cert)=>require('node:tls').checkServerIdentity(o.hostname,cert),path:prefix+'/api'+path,headers,method:body?'POST':'GET',timeout:15000},res=>{
   const h=res.headers['set-cookie']?.[0];if(h)cookie=h.split(';')[0];
   let raw='';res.setEncoding('utf8');res.on('data',b=>raw+=b);
   res.on('end',()=>{try{if(res.statusCode!==200)throw Error('HTTP '+res.statusCode);resolve(JSON.parse(raw))}catch(e){reject(Error(path+' HTTP '+res.statusCode))}})
  });req.on('error',reject);req.on('timeout',()=>req.destroy());req.end(body?JSON.stringify(body):undefined);
 })
}
(async()=>{
 let state=await visit('/health');assert.equal(state.app,'kaikoulian');assert.equal(state.ok,true);
 try{
  await visit('/login',{studio:true,code:conf.KKL_ADMIN});
  const {user}=await visit('/me');assert.equal(user.role,'admin');uid=user.id;
  if(process.argv.includes('--check-members')){
   assert.ok(cookie.startsWith('__Secure-kklPilot-studio='),'missing isolated studio cookie');
   assert.equal((await visit('/me',undefined,'student')).user,null);
   assert.equal((await visit('/me')).user.id,uid);
   assert.ok((await visit('/accounts')).some(m=>m.id===uid&&m.lastLoginAt));
   console.log('OK: isolated studio session, alternate student scope anonymous, member login audit');
  }
  const qs=await visit('/questions'),sampleId=qs.some(x=>x.id==='RG-028')?'RG-028':qs[0].id,q=await visit('/questions/'+sampleId);
  const live=qs.filter(x=>x.live).length;assert.ok(qs.length>=1);assert.equal(live,qs.length);assert.ok(q.rubric.rules.length>=3&&q.rubric.rules.length<=8);
  if(process.argv.includes('--open-first')&&!state.active){
   assert.ok(!state.ended&&!state.cycleId);state=await visit('/cycle/start',{})
  }
  const s=await visit('/summary');
  if(process.argv.includes('--check-ai')){assert.equal(s.aiEnabled,true);console.log('AI enabled, records:',s.records,'consents:',s.consents)}
  console.log('HTTPS OK, authenticated admin, live:',live,'sample:',q.id,'rules:',q.rubric.rules.length,'cycle active:',s.active,'scheduled expiry:',s.endAt!==null)
 }finally{if(cookie)await visit('/logout',{})}
})().catch(e=>{console.error('Site verification failed',e.message.slice(0,120));process.exitCode=1})
