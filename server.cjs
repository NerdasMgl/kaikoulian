'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {loadBank,validRubric}=require('./lib/bank.cjs');
const {openDb,checkRelease,token,id,hash,shdate}=require('./lib/store.cjs');
const {URL}=require('node:url');
const {loadConfig}=require('./lib/config.cjs');
const {monitor,createAI}=require('./lib/runtime.cjs');
const {createUploads}=require('./lib/upload.cjs');
const {createUploadQueue}=require('./lib/upload-queue.cjs');
const {MAX_AUDIO_BYTES}=require('./lib/audio-storage.cjs');
const {createAudioReader}=require('./lib/audio-reader.cjs');
const DAY=86400000,publicDir=path.join(__dirname,'public');
function fail(code,message){throw Object.assign(new Error(message),{codeHTTP:code})}
function need(test,msg='请检查输入内容',status=400){if(!test)fail(status,msg)}
function str(s,n=2000){need(typeof s==='string'&&s.trim()&&s.length<=n,'请填写 1 至 '+n+' 字');return s.trim()}
function out(res,data,status=200){res.writeHead(status,{'Content-Type':'application/json;charset=utf-8'});res.end(JSON.stringify(data))}
function read(req,limit) {
 return new Promise((resolve,reject)=>{
  let bytes=0,chunks=[];
  function tooBig(){chunks=null;reject(Object.assign(Error('提交内容过大'),{codeHTTP:413}));req.resume()}
  if(Number(req.headers['content-length'])>limit)return tooBig();
  req.on('data',c=>{if(chunks){bytes+=c.length;if(bytes>limit)return tooBig();chunks.push(c)}});
  req.on('end',()=>{if(chunks)resolve(Buffer.concat(chunks))});
  req.on('error',reject);req.on('aborted',()=>reject(Error('aborted')));
 });
}
function json(v){try{return JSON.parse(v)}catch{fail(400,'无法读取提交内容')}}
const mapMime={'audio/webm':'webm','audio/mp4':'mp4','audio/x-m4a':'mp4','audio/m4a':'mp4','audio/ogg':'ogg','audio/wav':'wav','audio/x-wav':'wav'};
function goodAudio(m,b){
 if(b.length<128)return false;
 const prefix=b.toString('ascii',0,4);
 return ({webm:b.readUInt32BE(0)===0x1a45dfa3,mp4:b.toString('ascii',4,8)==='ftyp',ogg:prefix==='OggS',wav:prefix==='RIFF'&&b.toString('ascii',8,12)==='WAVE'})[mapMime[m]]===true
}
function files(res,p){
 const name=['/','/index.html','/closed'].includes(p)?'index.html':p==='/studio'||p==='/studio/'?'studio.html':p.slice(1);
 need(/^[a-zA-Z0-9_-]+\.(html|css|js|webp|svg|png|ico)$/.test(name),'未找到页面',404);
 const loc=path.join(publicDir,name);
 need(fs.existsSync(loc),'未找到页面',404);
 res.setHeader('Content-Type',({js:'text/javascript;charset=utf-8',html:'text/html;charset=utf-8',css:'text/css;charset=utf-8',webp:'image/webp',png:'image/png',svg:'image/svg+xml',ico:'image/x-icon'})[name.split('.').pop()]);
 fs.createReadStream(loc).on('error',()=>res.destroy()).pipe(res)
}
function start(conf,bank=loadBank(),clock=Date.now){
 const limits=loadConfig(conf.limits||{});
 const origin=new URL(conf.origin);
 if(origin.origin!==conf.origin||!(origin.protocol==='https:'||['127.0.0.1','localhost'].includes(origin.hostname)))throw Error('请使用独立 HTTPS 根域名，不要带路径');
 if(!conf.operator||!conf.contact||!conf.admin||conf.admin.length<24)throw Error('需要填写负责人、联系方式，并设置至少 24 位随机管理员码');
 if(conf.prefix&&conf.prefix!=='/kkl-pilot') throw Error('请使用受支持的试用路径');
 const store=openDb(conf.dir);
 const {db,all,get,run,tx,seed,purge,setting,cycle}=store;
 try{seed(bank,{...conf,startAt:clock()});store.recoverAudio();purge(clock())}catch(e){db.close();throw e}
 const secure=origin.protocol==='https:',cookie=secure?(conf.prefix?'__Secure-kklPilot':'__Host-kkl'):'kkl_dev';
 const uploads=createUploads(limits,conf.dir,MAX_AUDIO_BYTES);
 const audioReader=createAudioReader(conf.dir,limits);
 store.readAudio=(rid,signal)=>audioReader.read(rid,0,undefined,signal);
 let ai,auto;
 try{
  ai=conf.ai===true?createAI(limits):conf.ai;
  auto=require('./lib/auto.cjs').install(store,ai,getQ,clock,limits)
 }catch(e){ai?.close?.();audioReader.close();db.close();throw e}
 const tickets=createUploadQueue(limits);
 const receiving=new Set();
 async function stopUploads(uid){
  if(uid)tickets.cancel(uid);else tickets.clear();
  const pending=[];
  for(const job of receiving)if(!uid||job.uid===uid){
   job.cancel.abort(Object.assign(Error(uid?'账号已撤回，已停止上传':'本轮测试已结束'),{codeHTTP:uid?403:410}));
   pending.push(job.done)
  }
  await Promise.allSettled(pending)
 }
 async function removeStudent(uid){
  const change=run("DELETE FROM members WHERE id=? AND role='student'",uid);
  need(change.changes,'该考生已不存在',404);
  auto.cancel(uid);
  await stopUploads(uid);
  store.flushDeletes()
 }
 const system=monitor();
 const count=(sql,...a)=>get(sql,...a).n;
 // Both tabs share a host. Only the server-side membership decides permissions.
 const findUser=digest=>get(`SELECT m.id,m.role,m.name,a.username,c.at AS acceptedAt,c.hash AS acceptedHash
 FROM sessions s JOIN members m ON s.uid=m.id LEFT JOIN consents c ON c.uid=m.id
 LEFT JOIN account_logins a ON a.uid=m.id
 WHERE s.digest=? AND s.expires>? AND m.role IN ('student','teacher','admin')`,digest,clock());
 function identify(req,surface){
  const pairs=(req.headers.cookie||'').split(/; */);
  const readKey=name=>pairs.find(pair=>pair.startsWith(name+'='))?.slice(name.length+1);
  const belongs=m=>m?(m.role==='student'?'student':'studio'):undefined;
  const legacy=readKey(cookie);
  // Older apps send no surface. Prefer their known account when two tabs coexist.
  if(!surface){
   const candidates=['student','studio'].filter(s=>readKey(cookie+'-'+s));
   if(req.headers['x-account'])surface=candidates.find(s=>findUser(hash(readKey(cookie+'-'+s)))?.id===req.headers['x-account']);
   if(!surface){
    const previous=legacy&&findUser(hash(legacy));
    if(previous&&previous.id===req.headers['x-account'])surface=belongs(previous);
    else surface=candidates[0]||belongs(previous)||'student';
   }
  }
  req.kklSurface=surface;
  const secret=readKey(cookie+'-'+surface)||legacy;
  if(secret){
   const digest=hash(secret),current=findUser(digest);
   // Never revoke the other tab's session, including an unexpired legacy cookie.
   if(current&&belongs(current)===surface){
    req.kklDigest=digest;
    if(req.url==='/api/me'&&surface==='student'&&current.acceptedHash)
     req.uploadCacheKey=hash('kkl-upload-cache-v1:'+secret)
   }
  }
 }
 const user=req=>req.kklDigest&&findUser(req.kklDigest);
 const event=(u,action,target,owner=null)=>run('INSERT INTO events VALUES(?,?,?,?,?)',clock(),u.name,action,target,owner|| (u.role==='student'?u.id:null));
 const requireActive=round=>need(round.active,round.ended?'本轮测试已结束，已清理本轮测试数据。':'当前没有开放的试用批次。',410);
 const grant=(req,res,uid,expires)=>{
  if(req.kklDigest)run('DELETE FROM sessions WHERE digest=?',req.kklDigest);
  const secret=uid?token():'',seconds=uid?Math.max(1,Math.ceil((expires-clock())/1000)):0;
  if(uid)run('INSERT INTO sessions VALUES(?,?,?)',hash(secret),uid,expires);
  res.setHeader('Set-Cookie',cookie+'-'+req.kklSurface+'='+secret+'; Path='+(conf.prefix||'')+'/; HttpOnly; SameSite=Strict; Max-Age='+seconds+(secure?'; Secure':''))
 };
 const accounts=require('./lib/accounts.cjs').install({store,clock,user,grant,event,requireActive,limits});
 function runtime(){
  return {system:system.snapshot(),aiEnabled:auto.enabled,auth:accounts.stats(),upload:{...tickets.stats(),...uploads.stats()},
   audioRead:audioReader.stats(),...auto.stats(),workers:ai?.stats?.()||null}
 }
 // Only cache the shared catalog, never per-user or historical responses.
 // Separate visibility scopes and invalidate on local edits or external SQLite writes.
 const catalogs=new Map();
 function sendCatalog(res,staff){
  const version=get('PRAGMA data_version').data_version;
  let entry=catalogs.get(staff);
  if(entry?.version!==version){
   const rows=all('SELECT meta,version,live,updatedAt FROM questions'+(staff?'':' WHERE live=1')+' ORDER BY rowid');
   const items=rows.map(({meta,version,live,updatedAt})=>({...JSON.parse(meta),version,live:!!live,updatedAt}));
   entry={version,bytes:Buffer.from(JSON.stringify(items))};
   catalogs.set(staff,entry)
  }
  res.writeHead(200,{'Content-Type':'application/json;charset=utf-8'});
  res.end(entry.bytes)
 }
 function getQ(q,v=null,staff=false){
  const row=get('SELECT * FROM questions WHERE id=?',q);need(row,'没有这道题',404);
  const version=v||row.version;
  const rubric=get('SELECT * FROM rubrics WHERE qid=? AND version=?',q,version);need(rubric,'细则版本不存在',404);
  const item={...JSON.parse(row.meta),version,live:!!row.live,updatedAt:rubric.at};
  if(staff)Object.assign(item,{rubric:JSON.parse(rubric.content),history:all('SELECT version,at,by,note FROM rubrics WHERE qid=? ORDER BY version DESC',q)});
  return item
 }
 function header(req,res){
  for(const [k,v] of Object.entries({'Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'self'; connect-src 'self'; frame-ancestors 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data: blob:",'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Permissions-Policy':'microphone=(self), camera=(), geolocation=()','Cross-Origin-Resource-Policy':'same-origin'}))res.setHeader(k,v);
 }
 async function route(req,res){
  header(req,res);
  need(req.headers.host===origin.host,'请从已配置的域名访问',403);
  const url=new URL(req.url,conf.origin),p=url.pathname,post=req.method==='POST';
  need(post||['GET','HEAD'].includes(req.method),'方法不支持',405);
  if(p==='/studio/'){res.writeHead(308,{'Location':(conf.prefix||'')+'/studio'});return res.end()}
  if(!p.startsWith('/api/')){need(!post);return files(res,p)}
  if(post){
   need(req.headers['x-kkl']==='1'&&req.headers.origin===conf.origin,'请从当前页面提交',403)
  }
  let surface=req.headers['x-kkl-surface'];
  if(surface!==undefined)need(surface==='student'||surface==='studio','无效的登录入口');
  if(p.startsWith('/api/audio/')&&url.searchParams.has('studio')){
   const media=url.searchParams.get('studio')==='1'?'studio':'student';
   need(!surface||surface===media,'请使用相同的回听入口');surface=media;
  }
  if(p==='/api/logout'&&post){
   identify(req,surface);
   const current=user(req);
   if(current&&req.headers['x-account'])need(req.headers['x-account']===current.id,'当前账号已切换，请刷新后重试',409);
   grant(req,res,null);return out(res,{ok:true})
  }
  let body={};
  if(post&&p!=='/api/recordings'){
   need(req.headers['content-type']?.split(';')[0]==='application/json','请用 JSON 提交',415);
   body=json((await read(req,p==='/api/login'?4096:128*1024)).toString());need(body&&typeof body==='object'&&!Array.isArray(body));
  }
  const round=cycle(clock());
  if(p==='/api/health'&&!post)return out(res,{app:'kaikoulian',ok:true,...round});
  if(p==='/api/login'&&post){
   const requested=body.studio===true?'studio':'student';
   need(!surface||requested===surface,'请使用正确的登录入口');surface=requested;
  }
  identify(req,surface);
  if(p==='/api/me'&&!post){
   const current=user(req)||null;
   if(current?.role==='student'){
    current.aiAccepted=auto.choice(current.id);
    current.quota=store.dailyQuota(current.id,clock(),limits.DAILY_AI_LIMIT);
   }
   const notice=round.active?store.notice():null;
   const uploadCacheKey=notice&&current?.acceptedHash===notice.hash?req.uploadCacheKey:undefined;
   const inviteParam=url.searchParams.get('invite');
   const inviteStatus=inviteParam!==null?accounts.checkInvite(inviteParam,round):undefined;
   return out(res,{...round,user:current,notice,uploadTickets:true,uploadTimeoutSeconds:limits.UPLOAD_TIMEOUT_SECONDS,
    uploadCacheKey,aiEnabled:auto.enabled,aiNotice:auto.enabled?auto.notice:null,dailyAiLimit:limits.DAILY_AI_LIMIT,
    inviteRequired:true,teacherSignupEnabled:accounts.teacherSignupEnabled(),...(inviteStatus!==undefined?{inviteStatus}:{})})
  }
  if(p==='/api/login'&&post){
   const address=conf.proxy?(req.headers['x-real-ip']||req.socket.remoteAddress):req.socket.remoteAddress;
   return out(res,await accounts.login(req,res,body,round,address))
  }
  const u=user(req);need(u,'请重新登录',401);
  if(post||req.headers['x-account'])need(req.headers['x-account']===u.id,'当前账号已切换，请刷新后重试',409);
  const admin=u.role==='admin',staff=admin||u.role==='teacher';
  if(p==='/api/runtime'&&!post){
   need(admin,'仅管理员可查看运行状态',403);
   return out(res,runtime())
  }
  if(p==='/api/accounts'&&!post){
   need(admin,'仅管理员可查看账号',403);
   const usage=store.dailyQuotaMap(clock(),limits.DAILY_AI_LIMIT);
   return out(res,accounts.list().map(m=>m.role==='student'?{...m,quota:usage.get(m.id)||usage.empty}:m))
  }
  if(post&&(p==='/api/accounts/approve'||p==='/api/accounts/reject')){
   return out(res,accounts.moderate(u,body.id,p.endsWith('/approve')))
  }
  if(post&&p==='/api/accounts/remove'){
   need(body.confirm===true,'请确认下线该成员');
   const target=accounts.removeMember(u,body.id);
   if(target.role==='student'){
    await removeStudent(target.id);
    event(u,'下线考生账号',target.name);
   }else{
    accounts.removeTeacher(u,target);
   }
   return out(res,{ok:true,role:target.role})
  }
  if(post&&p==='/api/teacher-signup'){
   return out(res,accounts.setTeacherSignup(u,body.enabled))
  }
  if(p==='/api/cycle/start'&&post){
   need(admin,'仅管理员可开启试用批次',403);
   need(!round.active,'当前批次仍在进行，不能改变已承诺的期限',409);
   need(!Object.hasOwn(body,'days')&&!Object.hasOwn(body,'endAt'),'本轮数据最迟在正式上线前清理，不按固定天数删除');
   const started=store.begin(round.serverNow,conf);
   need(started,'批次已更新，请刷新后重试',409);
   event(u,'开启试用',shdate(started.startAt)+' · 最迟正式上线前清理');
   return out(res,started)
  }
  if(p==='/api/cycle/end'&&post){
   need(admin,'仅管理员可结束本轮试用',403);
   need(body.confirm===true&&typeof body.cycleId==='string','请确认结束本轮并删除本轮考生数据');
   let closed;
   try{closed=store.finish(round.serverNow,body.cycleId)}
   finally{
    if(closed||setting('ended')){auto.cancel();await stopUploads()}
   }
   need(closed,'当前批次已变化，请刷新后查看',409);
   return out(res,{...closed,...store.verification()})
  }
  if(!staff)requireActive(round);
  const notice=staff?null:store.notice();
  function aiSelection(){
   need(auto.enabled&&typeof body.aiAccepted==='boolean'&&body.aiHash===auto.notice.hash,'请重新阅读 AI 点评说明后选择',409)
  }
  if(post&&(p==='/api/ai-choice'||(p==='/api/consent'&&url.searchParams.get('choice')==='1'))){
   need(!staff&&u.acceptedHash===notice.hash,'请先同意试用说明',403);
   aiSelection();
   tx(()=>{if(auto.setChoice(u.id,body.aiAccepted))event(u,body.aiAccepted?'开启 AI 点评':'关闭 AI 点评',auto.notice.version)});
   return out(res,{ok:true,aiAccepted:body.aiAccepted})
  }
  if(p==='/api/consent'&&post){
    need(!staff&&body.agree===true&&body.audio===true&&body.hash===notice.hash&&body.version===notice.version,'请阅读并确认当前版本的试用说明');
    const withAI=auto.enabled&&Object.hasOwn(body,'aiAccepted');
    if(withAI)aiSelection();
    tx(()=>{
    const first=run('INSERT OR IGNORE INTO consents VALUES(?,?,?,?,?,?)',u.id,notice.version,notice.hash,clock(),round.endAt,notice.document);
    need(user(req)?.acceptedHash===notice.hash,'说明已变化，请重新进入',409);
    if(first.changes)event(u,'同意测试及录音处理',notice.version);
    if(withAI&&auto.choice(u.id)===null&&auto.setChoice(u.id,body.aiAccepted))event(u,body.aiAccepted?'开启 AI 点评':'仅老师点评',auto.notice.version);
    });
    return out(res,{ok:true,at:user(req).acceptedAt})
  }
  if(p==='/api/withdraw'&&post){
   need(!staff&&body.confirm===true);
   await removeStudent(u.id);
   grant(req,res,null);return out(res,{ok:true})
  }
  need(staff||u.acceptedHash===notice.hash,'请先阅读并同意试用说明',403);
  if(p==='/api/quota'&&!post){
   need(!staff,'仅考生可查看每日练习额度',403);
   return out(res,store.dailyQuota(u.id,clock(),limits.DAILY_AI_LIMIT))
  }
  if(p==='/api/questions'&&!post){
   return sendCatalog(res,staff)
  }
  const qPath=p.match(/^\/api\/questions\/([A-Z]{2}-\d{3})(\/live|\/dry-run)?$/);
  if(qPath){
   const q=qPath[1],v=url.searchParams.get('version'),cur=getQ(q,null,staff);
   if(!post){
    if(!staff&&(!cur.live||v&&+v!==cur.version))need(get("SELECT 1 FROM records r, json_each(r.qs) j WHERE r.studentId=? AND j.value=? AND json_extract(r.versions,'$['||j.key||']')=?",u.id,q,v?+v:cur.version),'找不到对应记录',404);
    return out(res,getQ(q,v?+v:null,staff))
   }
   need(staff,'仅教研人员可修改',403);
   if(qPath[2]==='/dry-run'){
    need(auto.enabled&&typeof ai?.review==='function','当前未启用 AI 点评服务',503);
    const rid=str(body.recordId,64);
    const taskRow=get('SELECT t.segments,t.report,r.qs,r.versions FROM ai_tasks t JOIN records r ON r.id=t.rid WHERE t.rid=? AND t.qid=?',rid,q);
    need(taskRow&&taskRow.segments,'该条作答暂无语音转写，无法进行细则试评',409);
    const segs=json(taskRow.segments);
    need(Array.isArray(segs)&&segs.length,'该条作答转写为空',409);
    const idx=json(taskRow.qs).indexOf(q);
    const baseVersion=idx>=0?json(taskRow.versions)[idx]:cur.version;
    const baseReport=taskRow.report?json(taskRow.report):null;
    const clean=r=>Object.fromEntries(['id','focus','boundary','scoring','decision','redlines','rules'].filter(k=>r[k]!==undefined).map(k=>[k,r[k]]));
    const rightRubricRaw=body.rubric||getQ(q,Number.isInteger(body.rightVersion)?body.rightVersion:null,true).rubric;
    try{validRubric(rightRubricRaw,q)}catch(e){fail(400,e.message)}
    const rightRubric=clean(rightRubricRaw);
    const leftVersion=Number.isInteger(body.leftVersion)?body.leftVersion:baseVersion;
    const leftRubric=clean(getQ(q,leftVersion,true).rubric);
    const reuseLeft=leftVersion===baseVersion&&!!baseReport;
    const controller=new AbortController(),disconnect=()=>controller.abort();
    res.once('close',disconnect);
    try{
     const runOne=rub=>ai.review({question:{id:q,body:cur.body,kind:cur.kind,rubric:rub},segments:segs,signal:controller.signal});
     const [leftReport,rightReport]=reuseLeft
      ?[baseReport,await runOne(rightRubric)]
      :await Promise.all([runOne(leftRubric),runOne(rightRubric)]);
     return out(res,{
      ok:true,
      leftVersion,leftReport,leftRubric,
      rightVersion:body.rubric?null:(Number.isInteger(body.rightVersion)?body.rightVersion:cur.version),
      rightReport,rightRubric,
      report:rightReport,baseReport:leftReport,baseVersion:leftVersion
     })
    }catch(e){
     fail(502,'试评调用失败（'+(e?.code||'COACH_ERROR')+'），请稍后重试')
    }finally{res.off('close',disconnect)}
   }
   need(body.version===cur.version,'细则已有更新，请重新打开后再编辑',409);
   if(qPath[2]==='/live'){
    need(typeof body.live==='boolean');
    run('UPDATE questions SET live=?,updatedAt=? WHERE id=?',+body.live,clock(),q);
    catalogs.clear();event(u,body.live?'上线':'下线',q);
    return out(res,{live:body.live})
   }
   const note=str(body.note,500);
   if(body.recordId)need(get('SELECT 1 FROM records r,json_each(r.qs) j WHERE r.id=? AND j.value=?',body.recordId,q),'质检样本与题目不符');
   try{validRubric(body.rubric,q)}catch(e){fail(400,e.message)}
   const next=cur.version+1;
   const content=Object.fromEntries(['id','focus','boundary','scoring','decision','redlines','rules'].filter(k=>body.rubric[k]!==undefined).map(k=>[k,body.rubric[k]]));
   tx(()=>{
    run('INSERT INTO rubrics VALUES(?,?,?,?,?,?)',q,next,JSON.stringify(content),clock(),u.name,note);
    run('UPDATE questions SET version=?,updatedAt=? WHERE id=?',next,clock(),q);
    event(u,body.recordId?'针对质检修订细则':'更新细则',q+' · V'+next);
   });
   catalogs.clear();
   return out(res,{version:next})
  }
  if(post&&(p==='/api/recordings'||p==='/api/uploads/prepare'||p==='/api/uploads/cancel')){
   need(!staff,'请使用考生账号',403);
   const sending=p==='/api/recordings';
   let meta=body,mime;
   if(sending){
    mime=(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
    need(Object.hasOwn(mapMime,mime),'请使用支持的录音格式',415);
    try{meta=JSON.parse(decodeURIComponent(req.headers['x-recording']||'{}'))}
    catch{fail(400,'无法读取录音说明')}
   }
   const {clientId,mode,duration,qs,versions,marks,studentId}=meta||{};
   need(studentId===u.id,'请确认录音与登录账号一致',409);
   need(typeof clientId==='string'&&/^[a-zA-Z0-9_-]{8,90}$/.test(clientId),'作答编号无效');
   if(p==='/api/uploads/cancel'){
    tickets.cancel(u.id,clientId);
    return out(res,{ok:true})
   }
   const n=mode==='single'?1:mode==='mock'?3:0;
   need(n&&Number.isFinite(duration)&&duration>0&&duration<=(n===1?620:925),'作答类型或时长有误');
   need(Array.isArray(qs)&&qs.length===n&&qs.every(q=>typeof q==='string')&&new Set(qs).size===n&&Array.isArray(versions)&&versions.length===n,'题号或版本不完整');
   need(Array.isArray(marks)&&marks.length<=n&&marks.every((s,i)=>Number.isFinite(s)&&s<=duration&&(i?s>=marks[i-1]:s===0)),'切题时间不正确');
   const same=()=>get('SELECT id FROM records WHERE studentId=? AND clientId=?',u.id,clientId);
   const existing=same();
   if(existing){if(sending)req.resume();return out(res,sending?existing:{status:'saved',id:existing.id})}
   const quotaMsg=(q,needN)=>q.remaining<=0
    ?'今日 AI 练习额度已用完（'+q.used+' / '+q.limit+' 题次），明日 00:00 自动重置'
    :'今日剩余额度仅剩 '+q.remaining+' 题次，不足本次'+(needN===3?'模考（需 3 题次）':'练习')+'，明日 00:00 自动重置';
   const valid=()=>qs.forEach((q,i)=>need(Number.isInteger(versions[i])&&get('SELECT 1 FROM rubrics r JOIN questions a ON a.id=r.qid WHERE r.qid=? AND r.version=? AND a.live=1',q,versions[i]),'题目已下线或版本无效',409));
   valid();
   const qCheck=store.dailyQuota(u.id,clock(),limits.DAILY_AI_LIMIT);
   need(qCheck.remaining>=n,quotaMsg(qCheck,n),429);
   const getAiAt=()=>auto.enabled&&get('SELECT at FROM ai_choices WHERE uid=? AND accepted=1 AND hash=?',u.id,auto.notice.hash)?.at;
   const context={beforeAI:getAiAt(),signature:hash(JSON.stringify([round.cycleId,mode,duration,qs,versions,marks]))};
   if(!sending)return out(res,tickets.prepare(u.id,clientId,context));
   const lease=tickets.acquire(u.id,clientId,req.headers['x-upload-ticket'],context);
   const rid=id(),job={uid:u.id,cancel:new AbortController()};
   function commit({prefix,size,relativePath}){
    const latest=cycle(clock());requireActive(latest);
    need(latest.cycleId===round.cycleId,'原批次已关闭，不能跨批提交录音',410);
    const current=user(req);
    need(current?.id===u.id&&current.acceptedHash===notice.hash,'账号已退出或撤回，请勿继续交卷',403);
    const duplicate=same();
    if(duplicate)return {id:duplicate.id,created:false};
    valid();
    need(goodAudio(mime,prefix),'录音不完整或格式异常，请重新录制',422);
    need(count('SELECT COUNT(*) n FROM records WHERE studentId=?',u.id)<500,'本轮作答过多，请联系老师',429);
    const {beforeAI}=lease.context;
    tx(()=>{
     const qNow=store.dailyQuota(u.id,clock(),limits.DAILY_AI_LIMIT);
     need(store.consumeDailyQuota(u.id,clock(),n,limits.DAILY_AI_LIMIT),quotaMsg(qNow,n),429);
     run('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)',rid,u.id,clientId,clock(),mode,duration,JSON.stringify(qs),JSON.stringify(versions),JSON.stringify(marks),mime,size);
     store.saveAudio(rid,relativePath);
     if(Number.isFinite(beforeAI)&&beforeAI===getAiAt())auto.enqueue(u.id,rid,qs);
     event(u,n===3?'提交模考':'提交练习',qs.join(' / '))
    });
    return {id:rid,created:true}
   }
   try{
    need(lease.context.signature===context.signature,'作答信息已改变，请重新排队',409);
    need(Number(req.headers['content-length']||0)<=MAX_AUDIO_BYTES,'提交内容过大',413);
    store.stageAudio(rid);
    receiving.add(job);
    job.done=uploads.receive(req,rid,commit,job.cancel.signal);
    let saved;
    try{saved=await job.done}
    finally{if(!saved?.created)store.discardAudio(rid)}
    return out(res,{id:saved.id,quota:store.dailyQuota(u.id,clock(),limits.DAILY_AI_LIMIT)},saved.created?201:200)
   }finally{receiving.delete(job);lease.release()}
  }
  const one=p.match(/^\/api\/records\/([a-f0-9]{32})$/);
  if((p==='/api/records'||one)&&!post){
   const rid=one?.[1]??url.searchParams.get('id');
   if(rid!==null)need(/^[a-f0-9]{32}$/.test(rid),'无此作答',404);
   const guard=' WHERE 1=1'+(staff?'':' AND r.studentId=?')+(rid?' AND r.id=?':''),params=[...(staff?[]:[u.id]),...(rid?[rid]:[])];
   const rows=all('SELECT r.*,m.name FROM records r JOIN members m ON m.id=r.studentId'+guard+' ORDER BY r.createdAt DESC',...params);
   const reviews=Object.groupBy(all('SELECT v.* FROM reviews v JOIN records r ON r.id=v.rid'+guard,...params),v=>v.rid);
   if(rid)need(rows.length===1,'无此作答',404);
   const ai=auto.list(staff?null:u.id,rid,staff);
   const result=rows.map(({clientId,...r})=>({...r,qs:json(r.qs),versions:json(r.versions),marks:json(r.marks),reviews:reviews[r.id]||[],ai:ai[r.id]||[]}));
   return out(res,rid?result[0]:result)
  }
  const clip=p.match(/^\/api\/audio\/([0-9a-f]{32})$/);
  if(clip&&!post){
   const r=get('SELECT studentId,size,mime FROM records WHERE id=?',clip[1]);
   need(r&&(staff||r.studentId===u.id),'无权回听或录音已删除',404);
   const range=req.headers.range;
   let a=0,b=r.size-1;
   if(range){
    const match=range.match(/^bytes=(\d*)-(\d*)$/i);
    if(!match||!(match[1]||match[2])){res.writeHead(416,{'Content-Range':'bytes */'+r.size});return res.end()}
    a=match[1]?Number(match[1]):Math.max(0,r.size-Number(match[2]));b=match[2]&&match[1]?Math.min(b,+match[2]):b;
    if(!Number.isSafeInteger(a)||a>b){res.writeHead(416,{'Content-Range':'bytes */'+r.size});return res.end()}
   }
   let bytes;
   if(req.method==='GET'){
    const controller=new AbortController(),disconnect=()=>controller.abort();
    res.once('close',disconnect);
    try{bytes=await audioReader.read(clip[1],a,b-a+1,controller.signal)}
    finally{res.off('close',disconnect)}
    if(res.destroyed)return;
    need(bytes.length===b-a+1,'录音文件不完整',503);
    // The session or recording may have been revoked while the file was being read.
    need(user(req)?.id===u.id&&get('SELECT 1 FROM records WHERE id=? AND studentId=?',clip[1],r.studentId),'无权回听或录音已删除',404)
   }
   if(range)res.setHeader('Content-Range','bytes '+a+'-'+b+'/'+r.size);
   if(staff&&req.method==='GET'&&a===0)event(u,'调阅录音',clip[1],r.studentId);
   res.writeHead(range?206:200,{'Content-Type':r.mime.startsWith('audio/m4')||r.mime==='audio/x-m4a'?'audio/mp4':r.mime,'Content-Length':b-a+1,'Accept-Ranges':'bytes'});
   return res.end(bytes)
  }
  if(p==='/api/feedback'){
   if(!post)return out(res,all('SELECT f.*,m.name FROM feedback f JOIN members m ON f.studentId=m.id'+(staff?'':' WHERE studentId=?')+' ORDER BY at DESC',...(staff?[]:[u.id])));
   need(!staff&&['review','feature'].includes(body.kind));
   const rid=body.kind==='review'?str(body.recordId,64):null;
   if(rid)need(get('SELECT 1 FROM records WHERE id=? AND studentId=?',rid,u.id),'找不到对应作答',404);
   need(count('SELECT COUNT(*) n FROM feedback WHERE studentId=?',u.id)<200,'已达到测试反馈上限',429);
   run('INSERT INTO feedback VALUES(?,?,?,?,?,?)',id(),u.id,body.kind,rid,str(body.text),clock());event(u,'提交反馈',rid?'点评':'功能');
   return out(res,{ok:true})
  }
  need(staff,'仅教研人员可查看',403);
  const retry=p.match(/^\/api\/records\/([a-f0-9]{32})\/ai-retry$/);
  if(post&&retry){
   requireActive(round);
   const rec=get('SELECT studentId FROM records WHERE id=?',retry[1]);
   need(rec&&auto.retry(retry[1],body.qid),'任务未失败、未获授权、队列已满或已达重试上限',409);
   event(u,'重试 AI 点评',body.qid,rec.studentId);
   return out(res,{ok:true})
  }
  const review=p.match(/^\/api\/records\/([0-9a-f]{32})\/review$/);
  if(post&&review){
   const r=get('SELECT * FROM records WHERE id=?',review[1]);need(r&&json(r.qs).includes(body.qid),'作答不存在或题号不符',404);
   need(body.score==null||(Number.isFinite(body.score)&&body.score>=0&&body.score<=100),'请输入 0 至 100 的分数');
   const prior=get('SELECT at FROM reviews WHERE rid=? AND qid=?',r.id,body.qid);
   if(Object.hasOwn(body,'expectedAt'))need(body.expectedAt===(prior?.at??null),'其他老师已更新点评，请刷新后再提交',409);
   run('INSERT OR REPLACE INTO reviews VALUES(?,?,?,?,?,?)',r.id,body.qid,str(body.text,5000),body.score??null,u.name,clock());event(u,'提交点评',body.qid+' · '+r.id,r.studentId);
   return out(res,{ok:true})
  }
  if(p==='/api/invite-links'&&!post){
   return out(res,accounts.listInviteLinks(round))
  }
  if(p==='/api/invite-links'&&post){
   return out(res,accounts.createInviteLink(u,body,round),201)
  }
  if(p==='/api/invite-links/revoke'&&post){
   return out(res,accounts.revokeInviteLink(u,body.id,round))
  }
  if(p==='/api/invite'&&post){
   need(body.role==='student'||(body.role==='teacher'&&admin),'仅管理员能邀请老师',403);
   if(body.role==='student'){
    need(round.active,'请先由管理员开启试用，再邀请考生',409);
    if(Object.hasOwn(body,'cycleId'))need(body.cycleId===round.cycleId,'当前批次已变化，请刷新后重试',409);
   }
   need(Number.isInteger(body.count)&&body.count>=1&&body.count<=100,'一次最多 100 个邀请码');
   need(count('SELECT COUNT(*) n FROM members')+body.count<=5000,'账号数量已满',409);
   const codes=[];
   tx(()=>{
    for(let i=0;i<body.count;i++){
     const uid=id(),code=token(),name=(body.role==='teacher'?'老师':'考生')+' '+uid.slice(0,6).toUpperCase();
     run('INSERT INTO members VALUES(?,?,?,?)',uid,name,body.role,hash(code));codes.push(code)
    }
    event(u,'新建邀请码',(body.role==='student'?'考生':'老师')+' × '+body.count)
   });
   return out(res,{codes})
  }
  if(p==='/api/revoke'&&post){
   need(admin&&body.confirm===true,'需要项目管理员确认',403);
   await removeStudent(str(body.studentId,64));return out(res,{ok:true})
  }
  if(p==='/api/consents'&&!post){need(admin,'仅项目管理员可查',403);event(u,'查阅同意记录','本轮测试');return out(res,all('SELECT c.*,c.uid studentId,m.name,a.accepted aiAccepted,a.hash aiHash,a.version aiVersion,a.document aiDocument,a.at aiAt FROM consents c JOIN members m ON m.id=c.uid LEFT JOIN ai_choices a ON a.uid=c.uid ORDER BY c.at DESC').map(x=>({...x,aiAccepted:x.aiAccepted==null?null:!!x.aiAccepted})))}
  if(p==='/api/events'&&!post)return out(res,all('SELECT at,by,action,target FROM events ORDER BY rowid DESC LIMIT 200'));
  if(p==='/api/traces'&&!post)return out(res,auto.traces(100));
  if(p==='/api/summary'&&!post){
   // This nine-date chart is independent of retention and all-cycle totals.
   const n=9;
   const rows=all("SELECT date(createdAt/1000,'unixepoch','+8 hours') day, COUNT(DISTINCT studentId) students, COUNT(*) records, SUM(duration) seconds FROM records WHERE createdAt>=? GROUP BY day",round.serverNow-n*DAY);
   const days=Array.from({length:n},(_,i)=>{
    const day=shdate(round.serverNow-(n-i-1)*DAY);
    const row=rows.find(r=>r.day===day);
    return {day,students:row?.students??0,records:row?.records??0,minutes:Math.round((row?.seconds??0)/6)/10}
   });
   const {students,records,seconds}=get('SELECT COUNT(DISTINCT studentId) students,COUNT(*) records,COALESCE(SUM(duration),0) seconds FROM records');
   return out(res,{...round,aiEnabled:auto.enabled,teacherSignupEnabled:accounts.teacherSignupEnabled(),...(admin?{pendingTeachers:count("SELECT COUNT(*) n FROM members WHERE role='pending'"),runtime:runtime()}:{}),...(round.ended?store.verification():{}),students,records,minutes:Math.round(seconds/6)/10,consents:count('SELECT COUNT(*) n FROM consents'),reviewed:count('SELECT COUNT(DISTINCT rid) n FROM reviews'),feedback:count('SELECT COUNT(*) n FROM feedback'),operator:round.active?setting('operator'):conf.operator,contact:round.active?setting('contact'):conf.contact,days})

  }
  fail(404,'接口不存在')
 }
 const server=http.createServer((req,res)=>route(req,res).catch(e=>{
  if(!req.destroyed&&!req.readableEnded)req.resume();
  if(res.destroyed)return;
  if(!e.codeHTTP)console.error('request failed',e.code||e.name);
  if(!res.headersSent)out(res,{error:e.codeHTTP?e.message:'服务暂时不可用，请保留录音并稍后重试'},e.codeHTTP||500);else res.destroy()
 }));
 server.requestTimeout=Math.max(server.requestTimeout,(limits.UPLOAD_TIMEOUT_SECONDS+5)*1000);
 const timer=setInterval(()=>{try{if(purge(clock())){auto.cancel();void stopUploads()}}catch{console.error('自动清理失败，请检查磁盘')}},15000);
 timer.unref();server.on('close',()=>{
  clearInterval(timer);system.close();auto.close();ai?.close?.();audioReader.close();
  if(receiving.size)stopUploads().finally(()=>{tickets.close();db.close()});
  else{tickets.close();db.close()}
 });
 return {server,store,get notice(){return cycle(clock()).active?store.notice():null}}
}
module.exports={start};
if(require.main===module){
 process.umask(0o077);
 const dir=path.resolve(process.env.KKL_DATA||'./private');
 if(process.argv.includes('--check-release')){
  try{
   const result=checkRelease(dir);
   console.log(JSON.stringify(result));
   if(!result.verified)process.exitCode=1
  }catch{console.error('无法核验试用库。请确认 KKL_DATA、数据库及读取权限。');process.exitCode=2}
 } else if(process.argv.includes('--purge')){
  if(!fs.existsSync(path.join(dir,'kkl.db')))process.exit(0);
  const store=openDb(dir);
  try{
   const ended=store.purge(Date.now());
   if(ended&&!store.verification().verified){
    console.error('本轮已结束，仍有待清理数据，请核验录音目录和清理记录。');process.exitCode=1
   }else console.log(ended?'本轮已清理':store.setting('endAt')?'原批次尚未到期':store.setting('cycleId')?'本轮保持开放，正式上线前由管理员清理':'尚未开启试用')
  }finally{store.db.close()}
 } else {
  const {KKL_ADMIN,KKL_OPERATOR,KKL_CONTACT,KKL_ORIGIN,PORT}=process.env;
  const {server}=start({dir,admin:KKL_ADMIN,operator:KKL_OPERATOR,contact:KKL_CONTACT,origin:KKL_ORIGIN,prefix:process.env.KKL_PATH,
   proxy:process.env.KKL_PROXY==='1',ai:process.env.KKL_AI==='1',limits:process.env});
  server.listen(Number(PORT||4298),process.env.KKL_BIND||'127.0.0.1',()=>console.log('开口练试用服务已启动'));
  process.on('SIGTERM',()=>server.close());
  process.on('SIGINT',()=>server.close());
 }
}
