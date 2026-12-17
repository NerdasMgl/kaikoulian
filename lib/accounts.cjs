'use strict';
const {randomBytes,scrypt,timingSafeEqual}=require('node:crypto');
const {promisify}=require('node:util');
const {hash,id,token}=require('./store.cjs');
const {createGate}=require('./gate.cjs');
const shortCode=()=>randomBytes(12).toString('base64url');

const derive=promisify(scrypt);
const day=86400000;
const signInError='账号或密码有误，请核对登录入口后再试';
const nameError='用户名需 2 至 24 个字，可用中文、字母、数字、下划线、短横线和间隔号';
const busyError='尝试次数过多，请稍后再试';
const reserved=new Set(['项目管理员','管理员','超级管理员','官方','系统','系统管理员','开口练','开口练官方','admin','administrator','system','root']);
function requireOk(ok,msg,status=400){
 if(!ok)throw Object.assign(new Error(msg),{codeHTTP:status})
}
function profile(body){
 const name=typeof body.username==='string'?body.username.normalize('NFKC').trim():'';
 const key=name.toLowerCase();
 const password=body.password;
 const valid=/^[\p{L}\p{N}_·-]{2,24}$/u.test(name)&&/[\p{L}\p{N}]/u.test(name)&&!reserved.has(key);
 const passOk=typeof password==='string'&&password.length<=256&&password.trim()&&
  [...password].length>=8&&[...password].length<=128&&!/[\u0000-\u001f\u007f\p{Cs}]/u.test(password);
 if(body.action==='password')requireOk(valid&&passOk,signInError,401);
 requireOk(valid,nameError);
 requireOk(passOk,'密码需 8 至 128 个字符，不能只填空格');
 if(body.action!=='password')requireOk(password.normalize('NFKC').trim().toLowerCase()!==key,'请使用不同于用户名的密码');
 return {name,key,password}
}

function install({store,clock,user,grant,event,requireActive,limits}){
 const {get,run,all,tx,cycle}=store;
 const gate=createGate(limits.AUTH_CONCURRENCY,limits.AUTH_QUEUE_MAX,limits.AUTH_QUEUE_TIMEOUT_SECONDS*1000);
 const dummySalt=randomBytes(16),dummyVerifier=randomBytes(32);
 async function derivePassword(password,salt,res){
  const controller=new AbortController();
  const disconnect=()=>controller.abort();
  res.once('close',disconnect);
  if(res.destroyed)disconnect();
  let release;
  try{
   release=await gate.acquire(controller.signal);
   controller.signal.throwIfAborted();
   // scrypt cannot be interrupted once started. Keep its slot until it actually finishes.
   const result=await derive(password,salt,32,{N:32768,r:8,p:3,maxmem:48*1024*1024});
   controller.signal.throwIfAborted();
   return result
  }finally{
   res.off('close',disconnect);
   release?.()
  }
 }
 const attempts=new Map(),mask=token();
 function bucket(label,windowMs=60000){
  const now=clock(),key=hash(mask+label);
  let b=attempts.get(key);
  if(!b||b.until<=now){
   if(attempts.size>=8192){
    for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k);
    requireOk(attempts.size<8192,busyError,429)
   }
   b={n:0,until:now+windowMs};attempts.set(key,b)
  }
  return b
 }
 function ensureRole(role,studio){return studio?role==='teacher'||role==='admin':role==='student'}
 function signedIn(req,res,member,round,action){
  requireOk(['admin','teacher','student'].includes(member.role),signInError,401);
  run('INSERT INTO account_logins(uid,lastLoginAt) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET lastLoginAt=excluded.lastLoginAt',member.id,clock());
  event(member,action,member.role==='student'?'考生端':'教研工作台');
  grant(req,res,member.id,member.role==='student'&&round.endAt!==null?round.endAt:clock()+30*day);
  return {ok:true}
 }
 function duringBind(req,studio){
  const m=user(req);
  requireOk(m,'请先登录要绑定的原账号',401);
  requireOk(m.id===req.headers['x-account']&&ensureRole(m.role,studio),'账号已切换，请重新登录原账号',409);
  requireOk(!m.username,'这个账号已经设置过密码，请用用户名登录',409);
  return m
 }
 async function login(req,res,body,round,address){
  const studio=body.studio===true;
  if(!studio)requireActive(round);
  const failures=bucket('ip:'+address);
  requireOk(failures.n<20,busyError,429);
  if(!Object.hasOwn(body,'action')||body.action==='code'){
   const code=typeof body.code==='string'&&body.code.length<=200?body.code.trim():'';
   requireOk(code,'请填写原登录码');
   const m=get('SELECT m.id,m.name,m.role FROM members m LEFT JOIN account_logins a ON a.uid=m.id WHERE m.secret=? AND (m.role=\'admin\' OR a.username IS NULL)',hash(code));
   if(!m||!ensureRole(m.role,studio)){failures.n++;requireOk(false,'登录码无效或已绑定用户名，请核对登录方式',401)}
   return tx(()=>signedIn(req,res,m,round,'登录码登录'))
  }
  const {action}=body;
  requireOk(['register','password','bind'].includes(action)&&typeof body.studio==='boolean','请选择正确的登录方式');
  const {name,key,password}=profile(body);
  const binding=action==='bind';
  const before=binding?duringBind(req,studio):null;
  const isLogin=action==='password';
  const studentRegister=!studio&&action==='register';
  const teacherRegister=studio&&action==='register';
  if(teacherRegister){
   requireOk(store.setting('teacherSignupDisabled')!=='1','当前已关闭教研自主注册，请联系管理员',403);
  }
  const inviteCode=studentRegister&&typeof body.invite==='string'?body.invite.trim():'';
  if(studentRegister){
   requireOk(inviteCode&&inviteCode.length<=64&&/^[A-Za-z0-9_-]+$/.test(inviteCode),'需要老师提供的有效邀请链接才能注册',403);
   const link=get('SELECT id,cycleId,maxUses,usedCount,revokedAt FROM invite_links WHERE code=?',inviteCode);
   requireOk(link&&link.cycleId===round.cycleId,'邀请链接无效或已过期，请联系老师获取最新链接',403);
   requireOk(link.revokedAt===null,'该邀请链接已停用，请联系老师获取新链接',403);
   requireOk(link.usedCount<link.maxUses,'该邀请链接注册人数已满（'+link.maxUses+' 人），已自动失效',403);
  }
  const perName=bucket('user:'+key,5*60000);
  const creating=bucket('signup:'+address);
  if(isLogin)requireOk(perName.n<8,busyError,429);
  else if(!binding){requireOk(creating.n<limits.AUTH_SIGNUPS_PER_IP_MINUTE,busyError,429);creating.n++}
  const prior=isLogin?get('SELECT uid,salt,verifier FROM account_logins WHERE folded=?',key):null;
  const salt=isLogin?prior?.salt||dummySalt:randomBytes(16);
  if(isLogin)perName.n++;
  let verifier;
  try{verifier=await derivePassword(password,salt,res)}catch(e){
   if(isLogin)perName.n--;
   else if(!binding&&e.codeHTTP===429)creating.n--;
   throw e
  }
  // Verify against a dummy digest even for absent users. No user information is
  // returned until both the password and the requested interface are correct.
  const match=isLogin&&timingSafeEqual(verifier,prior?.verifier||dummyVerifier);
  const latest=cycle(clock());
  if(!studio){
   requireActive(latest);
   requireOk(latest.cycleId===round.cycleId,'试用批次已变化，请重新打开页面',410)
  }
  return tx(()=>{
   if(isLogin){
    const m=match&&prior&&get('SELECT m.id,m.role,m.name FROM members m JOIN account_logins a ON a.uid=m.id WHERE m.id=? AND a.folded=? AND a.verifier=?',prior.uid,key,verifier);
    if(!m||(!ensureRole(m.role,studio)&&!(studio&&m.role==='pending'))){failures.n++;requireOk(false,signInError,401)}
    perName.n--;
    if(m.role==='pending')return {pending:true};
    return signedIn(req,res,m,latest,'密码登录')
   }
   if(binding)requireOk(duringBind(req,studio).id===before.id,'原账号已退出',409);
   if(get('SELECT 1 FROM account_logins WHERE folded=?',key)){
    failures.n++;requireOk(false,'这个用户名无法使用，请更换或直接登录',409)
   }
   const member={id:before?.id||id(),role:before?.role||(studio?'pending':'student'),name};
   if(binding){
    // Invalidate every outstanding link to the former bearer credential.
    // The administrator retains the original server-only recovery code.
    run("UPDATE members SET name=?,secret=CASE WHEN role='admin' THEN secret ELSE ? END WHERE id=?",name,hash(token()),member.id);
    run('DELETE FROM sessions WHERE uid=?',member.id);
   }else{
    requireOk(get('SELECT count(*) n FROM members').n<5000,'当前试用人数已满，请联系管理员',429);
    if(studentRegister){
     const claimed=run('UPDATE invite_links SET usedCount=usedCount+1 WHERE code=? AND cycleId=? AND revokedAt IS NULL AND usedCount<maxUses',inviteCode,latest.cycleId);
     requireOk(claimed.changes===1,'该邀请链接注册人数已满或已失效，请联系老师获取新链接',403);
    }
    run('INSERT INTO members(id,name,role,secret) VALUES(?,?,?,?)',member.id,name,member.role,hash(token()))
   }
   run(`INSERT INTO account_logins(uid,username,folded,salt,verifier,createdAt)
    VALUES(?,?,?,?,?,?) ON CONFLICT(uid) DO UPDATE SET username=excluded.username,folded=excluded.folded,
    salt=excluded.salt,verifier=excluded.verifier,createdAt=excluded.createdAt`,member.id,name,key,salt,verifier,clock());
   if(member.role==='pending')return {pending:true};
   return signedIn(req,res,member,latest,binding?'设置用户名及密码':'注册并登录')
  })
 }
 function list(){
  return all(`SELECT m.id,m.role,m.name,a.username,a.createdAt,a.lastLoginAt FROM members m
   LEFT JOIN account_logins a ON a.uid=m.id ORDER BY (m.role='pending') DESC, coalesce(a.lastLoginAt,a.createdAt,0) DESC,m.rowid DESC`)
 }
 function moderate(actor,target,approve){
  requireOk(actor.role==='admin','仅管理员可审核教研申请',403);
  requireOk(typeof target==='string'&&/^[a-f0-9]{32}$/.test(target),'账号编号有误');
  return tx(()=>{
   const m=get("SELECT id,name FROM members WHERE id=? AND role='pending'",target);
   requireOk(m,'该申请已经处理或不存在',409);
   run('DELETE FROM sessions WHERE uid=?',m.id);
   if(approve)run("UPDATE members SET role='teacher' WHERE id=? AND role='pending'",m.id);
   else run("DELETE FROM members WHERE id=? AND role='pending'",m.id);
   event(actor,approve?'通过教研申请':'拒绝教研申请',approve?m.name:'已移除未通过的申请');
   return {ok:true}
  })
 }
 function formatLink(row){
  const remaining=Math.max(0,row.maxUses-row.usedCount);
  return {
   id:row.id,code:row.code,label:row.label,maxUses:row.maxUses,usedCount:row.usedCount,
   remaining,active:row.revokedAt===null&&remaining>0,revokedAt:row.revokedAt,
   createdBy:row.createdBy,createdAt:row.createdAt
  };
 }
 function checkInvite(code,round){
  if(!round.active)return {valid:false,reason:'closed',message:'当前没有开放的试用批次'};
  const clean=typeof code==='string'?code.trim():'';
  if(!clean||clean.length>64||!/^[A-Za-z0-9_-]+$/.test(clean))return {valid:false,reason:'invalid',message:'邀请链接无效，请联系老师获取有效邀请链接'};
  const row=get('SELECT * FROM invite_links WHERE code=? AND cycleId=?',clean,round.cycleId);
  if(!row)return {valid:false,reason:'invalid',message:'邀请链接无效或已过期，请联系老师获取最新链接'};
  if(row.revokedAt!==null)return {valid:false,reason:'revoked',message:'该邀请链接已停用，请联系老师获取新链接'};
  if(row.usedCount>=row.maxUses)return {valid:false,reason:'full',message:'该邀请链接注册人数已满（'+row.maxUses+' 人），已自动失效'};
  return {valid:true,remaining:row.maxUses-row.usedCount,maxUses:row.maxUses,label:row.label};
 }
 function listInviteLinks(round){
  if(!round.active)return [];
  return all('SELECT * FROM invite_links WHERE cycleId=? ORDER BY createdAt DESC',round.cycleId).map(formatLink);
 }
 function createInviteLink(actor,body,round){
  requireOk(actor.role==='admin'||actor.role==='teacher','仅教研人员可生成邀请链接',403);
  requireOk(round.active,'请先由管理员开启试用，再生成邀请链接',409);
  const maxUses=body.maxUses===undefined?100:Number(body.maxUses);
  requireOk(Number.isInteger(maxUses)&&maxUses>=1&&maxUses<=1000,'单条邀请链接人数上限需为 1 至 1000 的整数');
  const label=typeof body.label==='string'?body.label.trim().slice(0,40):'';
  requireOk(get('SELECT count(*) n FROM invite_links WHERE cycleId=?',round.cycleId).n<200,'本轮生成的邀请链接过多，请清理后再试',429);
  const row={id:id(),code:shortCode(),cycleId:round.cycleId,label,maxUses,usedCount:0,revokedAt:null,createdBy:actor.name,createdAt:clock()};
  tx(()=>{
   run('INSERT INTO invite_links VALUES(?,?,?,?,?,?,?,?,?)',row.id,row.code,row.cycleId,row.label,row.maxUses,0,null,row.createdBy,row.createdAt);
   event(actor,'生成邀请链接',(label?label+' · ':'')+'限 '+maxUses+' 人');
  });
  return formatLink(row);
 }
 function revokeInviteLink(actor,targetId,round){
  requireOk(actor.role==='admin'||actor.role==='teacher','仅教研人员可停用邀请链接',403);
  requireOk(round.active,'当前没有开放的试用批次',409);
  requireOk(typeof targetId==='string'&&/^[a-f0-9]{32}$/.test(targetId),'邀请链接编号无效');
  return tx(()=>{
   const row=get('SELECT * FROM invite_links WHERE id=? AND cycleId=?',targetId,round.cycleId);
   requireOk(row,'未找到该邀请链接',404);
   if(row.revokedAt===null){
    run('UPDATE invite_links SET revokedAt=? WHERE id=?',clock(),targetId);
    event(actor,'停用邀请链接',(row.label||row.code.slice(0,6))+'（已用 '+row.usedCount+'/'+row.maxUses+'）');
   }
   return {ok:true};
  });
 }
 function teacherSignupEnabled(){
  return store.setting('teacherSignupDisabled')!=='1';
 }
 function setTeacherSignup(actor,enabled){
  requireOk(actor.role==='admin','仅管理员可开关教研注册链接',403);
  requireOk(typeof enabled==='boolean','请指定开启或关闭');
  tx(()=>{
   if(enabled)run("DELETE FROM settings WHERE key='teacherSignupDisabled'");
   else run("INSERT OR REPLACE INTO settings VALUES('teacherSignupDisabled','1')");
   event(actor,enabled?'开放教研注册链接':'停用教研注册链接','教研工作台');
  });
  return {enabled};
 }
 function removeMember(actor,targetId){
  requireOk(actor.role==='admin','仅管理员可下线成员',403);
  requireOk(typeof targetId==='string'&&/^[a-f0-9]{32}$/.test(targetId),'账号编号有误');
  requireOk(targetId!==actor.id,'不能下线当前管理员账号',409);
  const m=get('SELECT id,name,role FROM members WHERE id=?',targetId);
  requireOk(m,'该成员不存在',404);
  requireOk(m.role!=='admin','不能下线管理员账号',403);
  return {id:m.id,name:m.name,role:m.role};
 }
 function removeTeacher(actor,target){
  tx(()=>{
   run('DELETE FROM members WHERE id=? AND role IN (\'teacher\',\'pending\')',target.id);
   event(actor,'下线教研成员',target.name);
  });
 }
 return {login,list,moderate,checkInvite,listInviteLinks,createInviteLink,revokeInviteLink,teacherSignupEnabled,setTeacherSignup,removeMember,removeTeacher,stats:()=>gate.stats()}
}
module.exports={install};
