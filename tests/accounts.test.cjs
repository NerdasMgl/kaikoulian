'use strict';
// Local HTTP integration tests. All database paths, credentials and samples are disposable.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {start}=require('../server.cjs');
const {loadBank}=require('../lib/bank.cjs');
const {openDb,id,hash,token,buildAiNotice,checkRelease}=require('../lib/store.cjs');
const bank=loadBank().filter(q=>q.id==='RG-028');
const password='蓝天'+token();
const form=(action,username,studio=false,pass=password,invite)=>({action,username,password:pass,studio,...(invite?{invite}:{})});
async function fixture(t,{before}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-accounts-'));
 let now=Date.UTC(2026,11,17,8),app,port;
 const conf={dir,admin:token(),operator:'教研',contact:'test@example.invalid',origin:'https://example.invalid',prefix:'/kkl-pilot'};
 const prior=before?.(conf,now);
 const close=async()=>{if(app?.server.listening)await new Promise(resolve=>app.server.close(resolve))};
 async function boot(){
  await close();app=start(conf,bank,()=>now);
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));port=app.server.address().port
 }
 t.after(async()=>{await close();fs.rmSync(dir,{recursive:true,force:true})});
 await boot();
 function client(cookie='',uid=''){
  const call=async(url,body,status=200,extra={})=>{
   const headers={host:'example.invalid',cookie,origin:conf.origin,'Content-Type':'application/json','X-KKL':'1','X-Account':uid,...extra};
   const result=await new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port,path:'/api'+url,headers,method:body===undefined?'GET':'POST'},res=>{
     const chunks=[];res.on('data',x=>chunks.push(x));res.on('error',reject);
     res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString(),ck:res.headers['set-cookie']?.[0]}))
    });
    req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body))
   });
   assert.equal(result.status,status,url+' '+result.status);
   if(result.ck){
    assert.match(result.ck,/^__Secure-kklPilot-(?:studio|student)=.*Path=\/kkl-pilot\/; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
    cookie=result.ck.split(';')[0]
   }
   const value=JSON.parse(result.body);
   if(url==='/me')uid=value.user?.id||'';
   return value
  };
  call.copy=()=>client(cookie,uid);
  call.login=async(body)=>{const r=await call('/login',body);return r.pending?r:(await call('/me')).user};
  call.consent=async()=>{const {notice}=await call('/me');return call('/consent',{version:notice.version,hash:notice.hash,agree:true,audio:true})};
  return call
 }
 const admin=client(),owner=await admin.login({code:conf.admin,studio:true});
 return {client,admin,owner,conf,prior,boot,store:()=>app.store,advance:ms=>now+=ms}
}

test('考生自助注册、同意前后权限、规范化唯一、登录记录和自主撤回',async t=>{
 const {client,admin,conf,advance,store}=await fixture(t),s=client(),other=client();
 const name='班级-Ａ１·小马',key='班级-a1·小马';
 await s('/login',form('register',name),410);
 await admin('/cycle/start',{});
 await s('/login',form('register',name),403); // 无有效邀请链接拒绝注册
 const link=await admin('/invite-links',{},201);
 assert.equal(link.maxUses,100);assert.equal(link.remaining,100);assert.equal(link.active,true);
 const checkOk=await s('/me?invite='+link.code);
 assert.equal(checkOk.inviteRequired,true);assert.equal(checkOk.inviteStatus.valid,true);assert.equal(checkOk.inviteStatus.remaining,100);
 const m=await s.login({...form('register',name,false,password,link.code),role:'admin',approved:true});
 assert.equal(m.name,'班级-A1·小马');assert.equal(m.username,m.name);assert.equal(m.role,'student');
 assert.equal(m.acceptedAt,null);
 await s('/accounts',undefined,403);await s('/questions',undefined,403);await s('/records',undefined,403);
 await other('/login',form('register',key,false,password,link.code),409);
 await other('/login',form('register',name,true),409);
 const first=await s.consent();assert.equal((await s('/questions')).length,1);
 await s('/feedback',{kind:'feature',text:'反馈'});
 assert.equal((await admin('/feedback'))[0].name,m.name);
 await s('/logout',{});
 assert.equal((await s('/me')).user,null);
 advance(10000);
 const again=await s.login(form('password',key));
 assert.equal(again.id,m.id);assert.equal(again.acceptedAt,first.at);
 const list=await admin('/accounts'),entry=list.find(x=>x.id===m.id);
 assert.equal(entry.lastLoginAt-entry.createdAt,10000);
 assert.deepEqual(Object.keys(entry).sort(),['createdAt','id','lastLoginAt','name','quota','role','username']);
 assert.equal((await admin('/events')).filter(e=>e.by===m.name&&e.action==='密码登录').length,1);
 const p=await other.login(form('register','第二位',false,password,link.code));
 const auth=store().get('SELECT * FROM account_logins WHERE uid=?',m.id),second=store().get('SELECT * FROM account_logins WHERE uid=?',p.id);
 assert.notDeepEqual(auth.salt,second.salt);assert.notDeepEqual(auth.verifier,second.verifier);
 assert.equal(auth.verifier.length,32);assert.equal(auth.salt.length,16);
 assert.equal(fs.readFileSync(path.join(conf.dir,'kkl.db')).includes(Buffer.from(password)),false);
 await other('/withdraw',{confirm:true});
 assert.equal((await other('/me')).user,null);
 assert.equal(checkRelease(conf.dir).remaining.accountCredentials,1);
 await s('/withdraw',{confirm:true});assert.equal((await s('/me')).user,null);
 assert.equal(checkRelease(conf.dir).remaining.accountCredentials,0);
 assert.equal((await admin('/accounts')).some(x=>x.id===m.id),false);
 assert.equal((await admin('/events')).some(x=>x.by===m.name),false);
 assert.equal((await admin('/feedback')).length,0);
 await s('/login',form('password',key),401)
});

test('老师申请待核实，不可借助申请号、伪造角色或残留会话接触试题和录音',async t=>{
 const {client,admin,owner,store}=await fixture(t),teacher=client(),pending=client();
 const username='张老师';
 assert.deepEqual(await teacher.login({...form('register',username,true),role:'admin'}),{pending:true});
 assert.deepEqual(await teacher.login(form('password',username,true)),{pending:true});
 assert.equal((await teacher('/me')).user,null);
 const [{id:pendingId,lastLoginAt}]=(await admin('/accounts')).filter(x=>x.role==='pending');
 assert.equal(lastLoginAt,null);assert.equal((await admin('/summary')).pendingTeachers,1);
 const mockSession=token();
 store().run('INSERT INTO sessions VALUES(?,?,?)',hash(mockSession),pendingId,Date.UTC(2027,0,1));
 const leftover=client('__Secure-kklPilot='+mockSession,pendingId);
 assert.equal((await leftover('/me')).user,null);
 for(const r of [teacher,leftover]){
  await r('/accounts',undefined,401);await r('/questions',undefined,401);await r('/records',undefined,401);
  await r('/accounts/approve',{id:pendingId},401);await r('/login',form('bind','另一个老师',true),401)
 }
 await admin('/accounts/approve',{id:owner.id},409);
 await admin('/accounts/approve',{id:pendingId},409,{'X-Account':pendingId});
 await admin('/accounts/approve',{id:pendingId});
 assert.equal((await leftover('/me')).user,null);
 const approved=await teacher.login(form('password',username,true));
 assert.equal(approved.role,'teacher');assert.equal(approved.id,pendingId);
 assert.ok((await teacher('/questions'))[0].live);
 assert.equal((await teacher('/summary')).pendingTeachers,undefined);
 assert.equal((await admin('/summary')).pendingTeachers,0);
 await teacher('/accounts',undefined,403);
 await admin('/accounts/reject',{id:approved.id},409);
 await pending.login(form('register','另一位教师',true));
 const denied=(await admin('/accounts')).find(x=>x.role==='pending');
 await teacher('/accounts/approve',{id:denied.id},403);
 await teacher('/accounts/reject',{id:denied.id},403);
 await admin('/accounts/reject',{id:denied.id});
 assert.equal(store().get('SELECT 1 FROM account_logins WHERE uid=?',denied.id),undefined);
 await pending('/login',form('password','另一位教师',true),401);
 assert.equal((await admin('/accounts')).some(x=>x.id===denied.id),false);
 const next=await admin('/cycle/start',{});
 await teacher('/login',form('password',username,false),401);
 await admin('/cycle/end',{cycleId:next.cycleId,confirm:true});
 assert.equal((await teacher('/me')).user.id,approved.id);
 assert.equal((await admin('/summary')).verified,true)
});

test('旧库升级保留授权和历史录音，绑定轮换凭据，注销其他设备，关班只清考生',async t=>{
 function before(conf,now){
  const db=openDb(conf.dir);db.seed(bank,{...conf,startAt:now-5000});const round=db.begin(now-4000,conf);
  db.db.exec('DROP TABLE account_logins');
  const uid=id(),code=token(),rid=id(),n=db.notice(),ai=buildAiNotice();
  db.run('INSERT INTO members VALUES(?,?,?,?)',uid,'考生 旧号','student',hash(code));
  db.run('INSERT INTO consents VALUES(?,?,?,?,?,?)',uid,n.version,n.hash,now-3000,null,n.document);
  db.run('INSERT INTO ai_choices VALUES(?,?,?,?,?,?)',uid,ai.hash,ai.version,now-3000,ai.document,1);
  db.run('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)',rid,uid,id(),now-2000,'single',1,'["RG-028"]','[1]','[0]','audio/wav',4);
  db.run('INSERT INTO audio VALUES(?,?)',rid,Buffer.from('test'));
  db.db.close();return {uid,code,rid,n,round}
 }
 const {admin,owner,client,store,boot,conf,prior:{uid,code,rid,n,round}}=await fixture(t,{before});
 const s=client(),b=client(),a=client(),teacher=client(),visitor=client();
 const old=await s.login({code});assert.equal(old.username,null);assert.equal(old.id,uid);assert.equal(old.acceptedHash,n.hash);
 await b.login({code});
 const original=s.copy();
 const bind=form('bind','保留旧记录');
 await visitor('/login',bind,401);await s('/login',bind,409,{'X-Account':owner.id});
 await s('/login',{...bind,studio:true},401); // 考生 Cookie 不作为教研端的登录身份
 await s('/login',bind);
 for(const x of [b,original])assert.equal((await x('/me')).user,null);
 await b('/login',{code},401);
 await s('/login',form('bind','不可以再重设'),409);
 const m=(await s('/me')).user;
 assert.equal(m.id,uid);assert.equal(m.username,bind.username);assert.equal(m.acceptedAt,old.acceptedAt);assert.ok(m.aiAccepted);
 assert.equal((await admin('/consents'))[0].name,bind.username);
 assert.equal((await admin('/records'))[0].name,bind.username);
 assert.equal((await s('/records'))[0].id,rid);
 assert.equal(store().get('SELECT length(data) n FROM audio WHERE rid=?',rid).n,4);
 const tc=(await admin('/invite',{role:'teacher',count:1})).codes[0];
 await teacher.login({code:tc,studio:true});
 const staff=await teacher.login(form('bind','老教师',true));
 await visitor('/login',{code:tc,studio:true},401);
 assert.equal((await admin.login(form('bind','负责人01',true))).id,owner.id);
 assert.equal((await a.login({code:conf.admin,studio:true})).id,owner.id);
 await boot();
 assert.equal((await visitor.login(form('password',bind.username))).id,uid);
 const ended=await admin('/cycle/end',{confirm:true,cycleId:round.cycleId});
 assert.ok(ended.verified);assert.equal(ended.removed.accountCredentials,1);assert.equal(ended.remaining.accountCredentials,0);
 assert.equal(store().get('SELECT COUNT(*) n FROM account_logins').n,2);
 assert.equal((await a.login(form('password','老教师',true))).id,staff.id);
 assert.equal((await s.login(form('password','负责人01',true))).id,owner.id);
 assert.equal(checkRelease(conf.dir).verified,true);
 await admin('/cycle/start',{});await visitor('/login',form('password',bind.username),401)
});

test('账号校验、错误响应一致、节流、并发抢注和登录时切换批次',async t=>{
 const {admin,client,advance,store}=await fixture(t),s=client(),d=client();
 const {cycleId}=await admin('/cycle/start',{});
 const link=await admin('/invite-links',{maxUses:100,label:'测试班'},201);
 for(const key of ['x','管理员','a b','<script>','abc\u202e12','abc\u200b123','a'.repeat(25)]){
  await s('/login',form('register',key,false,password,link.code),400)
 }
 for(const p of ['太短','        ','a'.repeat(129),'abcdefgh'])await s('/login',form('register','abcdefgh',false,p,link.code),400);
 await s('/login',form('register','学员99',false,password,link.code),403,{origin:'https://invalid.example'});
 const register=form('register','学员99',false,password,link.code);
 const race=await Promise.allSettled([s('/login',register),d('/login',register)]);
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(race.find(x=>x.status==='rejected').reason.actual,409);
 assert.equal(store().get("SELECT count(*) n FROM members WHERE role='student'").n,1);
 const unknown=await s('/login',form('password','不存在的学员'),401);
 for(let i=0;i<8;i++)assert.deepEqual(await s('/login',form('password','学员99',false,'错误的密码123'),401),unknown);
 await s('/login',form('password','学员99'),429);
 advance(301000);assert.equal((await s.login(form('password','学员99'))).name,'学员99');
 await admin('/cycle/end',{cycleId,confirm:true});
 await d('/login',form('password','学员99'),410)
});

test('管理员独享运行状态，注册共用地址限额可调，改配置重启保留账号和题库',async t=>{
 const {client,admin,boot,conf}=await fixture(t,{before(conf){
  conf.limits={AUTH_CONCURRENCY:1,AUTH_SIGNUPS_PER_IP_MINUTE:1,UPLOAD_CONCURRENCY:3,ASR_WORKERS:2,DEEPSEEK_CONCURRENCY:4}
 }});
 await admin('/cycle/start',{});
 const link=await admin('/invite-links',{maxUses:100},201);
 await client()('/runtime',undefined,401);
 const status=await admin('/runtime');
 assert.equal((await admin('/summary')).runtime.auth.limit,1);
 assert.deepEqual([status.auth.limit,status.upload.limit,status.asr.limit,status.deepseek.limit],[1,3,2,4]);
 assert.equal(status.workers,null);
 assert.equal(status.aiEnabled,false);
 assert.ok(status.system.totalMemoryBytes>0);
 assert.ok(!JSON.stringify(status).includes(conf.admin));
 const user=client();
 const {id}=await user.login(form('register','并发学员',false,password,link.code));
 await user('/runtime',undefined,403);
 await client()('/login',form('register','临时同学',false,password,link.code),429);
 const teacher=client();
 const {codes}=await admin('/invite',{role:'teacher',count:1});
 await teacher.login({code:codes[0],studio:true});
 await teacher('/runtime',undefined,403);
 assert.equal((await teacher('/summary')).runtime,undefined);
 conf.limits={AUTH_CONCURRENCY:4,AUTH_SIGNUPS_PER_IP_MINUTE:3};
 await boot();
 assert.equal((await admin('/runtime')).auth.limit,4);
 assert.equal((await user('/me')).user.id,id);
 assert.equal((await admin('/questions')).length,1);
 await client().login(form('register','临时同学',false,password,link.code));
 await client().login(form('register','同一出口',false,password,link.code))
});

test('邀请链接并发限额满员自动失效、支持手动停用、结束批次自动清理',async t=>{
 const {client,admin,store}=await fixture(t);
 const {cycleId}=await admin('/cycle/start',{});
 // 1) 满额并发抢注：限额 2 人，5 人并发注册，只能成功 2 人
 const cap2=await admin('/invite-links',{maxUses:2,label:'冲刺小班'},201);
 const racers=Array.from({length:5},(_,i)=>client()('/login',form('register','抢注同学'+i,false,password,cap2.code)));
 const settled=await Promise.allSettled(racers);
 assert.equal(settled.filter(x=>x.status==='fulfilled').length,2);
 assert.equal(settled.filter(x=>x.status==='rejected').length,3);
 assert.equal(store().get("SELECT count(*) n FROM members WHERE role='student'").n,2);
 const checkFull=await client()('/me?invite='+cap2.code);
 assert.equal(checkFull.inviteStatus.valid,false);
 assert.equal(checkFull.inviteStatus.reason,'full');
 // 2) 手动停用：未满员提前停用后立刻失效
 const revLink=await admin('/invite-links',{maxUses:100,label:'外泄测试'},201);
 await client().login(form('register','正常同学',false,password,revLink.code));
 await admin('/invite-links/revoke',{id:revLink.id});
 await client()('/login',form('register','晚来同学',false,password,revLink.code),403);
 const checkRev=await client()('/me?invite='+revLink.code);
 assert.equal(checkRev.inviteStatus.valid,false);
 assert.equal(checkRev.inviteStatus.reason,'revoked');
 // 3) 列表可见且结束批次清空邀请链接
 const listed=await admin('/invite-links');
 assert.equal(listed.length,2);
 await admin('/cycle/end',{cycleId,confirm:true});
 assert.equal(store().get('SELECT count(*) n FROM invite_links').n,0);
});

test('管理员可在成员管理下线考生与老师，并随时停用/重开教研注册链接',async t=>{
 const {client,admin,owner}=await fixture(t);
 await admin('/cycle/start',{});
 const link=await admin('/invite-links',{maxUses:100},201);
 // 1) 考生注册但尚未同意说明 -> 管理员也可直接下线移除
 const stu=client();
 const stuUser=await stu.login(form('register','异常考生',false,password,link.code));
 await admin('/accounts/remove',{id:owner.id,confirm:true},409); // 不能下线自己
 await admin('/accounts/remove',{id:stuUser.id,confirm:true});
 assert.equal((await stu('/me')).user,null);
 await stu('/login',form('password','异常考生'),401);
 // 2) 停用教研注册链接后外部无法提交申请，重开后恢复；并可下线已有老师
 const tClient=client();
 await admin('/teacher-signup',{enabled:false});
 assert.equal((await tClient('/me')).teacherSignupEnabled,false);
 await tClient('/login',form('register','外部老师',true),403);
 await admin('/teacher-signup',{enabled:true});
 assert.equal((await tClient('/me')).teacherSignupEnabled,true);
 const pending=await tClient.login(form('register','内部老师',true));
 assert.equal(pending.pending,true);
 const tid=(await admin('/accounts')).find(x=>x.username==='内部老师').id;
 await admin('/accounts/approve',{id:tid});
 const tLogged=await tClient.login(form('password','内部老师',true));
 assert.equal(tLogged.role,'teacher');
 await admin('/accounts/remove',{id:tid,confirm:true});
 assert.equal((await tClient('/me')).user,null);
 await tClient('/login',form('password','内部老师',true),401);
});
