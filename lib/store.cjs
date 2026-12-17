'use strict';
const {DatabaseSync}=require('node:sqlite');
const {randomBytes,createHash}=require('node:crypto');
const {mkdirSync,readdirSync,unlinkSync,openSync,fsyncSync,closeSync}=require('node:fs');
const {audioDir,audioFile,audioPart,audioPath,ownedName}=require('./audio-storage.cjs');
const path=require('node:path');
const id=()=>randomBytes(16).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
const token=()=>randomBytes(18).toString('base64url');
const shdate=ms=>new Date(ms+28800000).toISOString().slice(0,10);
const nextResetAt=ms=>(Math.floor((ms+28800000)/86400000)+1)*86400000-28800000;
// Reports are aggregate only. Teacher accounts and teacher sessions are independent of practice data.
function studentCounts(db){
 const count=sql=>db.prepare('SELECT count(*) AS n FROM '+sql).get().n;
 const ifPresent=(table,where='')=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)?count(table+where):0;
 return {students:count("members WHERE role='student'"),sessions:count("sessions WHERE uid NOT IN (SELECT id FROM members WHERE role IN ('admin','teacher'))"),
  consents:count('consents'),records:count('records'),audio:count('audio')+ifPresent('audio_files'),reviews:count('reviews'),feedback:count('feedback'),events:count('events WHERE owner IS NOT NULL'),
  aiChoices:ifPresent('ai_choices'),aiTasks:ifPresent('ai_tasks'),
  accountCredentials:ifPresent('account_logins'," WHERE uid NOT IN (SELECT id FROM members WHERE role IN ('teacher','admin','pending'))")}
}
const emptyBatch=counts=>Object.values(counts).every(n=>n===0);
function remainingData(db,dir){
 const remaining=studentCounts(db);
 // A missing row alone cannot prove that the corresponding file is gone.
 const table=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
 remaining.pendingAudio=table.get('audio_pending')?db.prepare('SELECT COUNT(*) n FROM audio_pending').get().n:0;
 const tracked=table.get('audio_files')?new Set(db.prepare('SELECT path FROM audio_files').all().map(r=>r.path)):new Set();
 try{
  for(const name of readdirSync(audioDir(dir)))
   if(ownedName(name)&&!tracked.has('recordings/'+name))remaining.audio++;
 }catch(e){if(e.code!=='ENOENT')throw e}
 return remaining
}
function checkRelease(dir){
 // Never call openDb, seed, purge or any schema-changing pragma here.
 const db=new DatabaseSync(path.join(dir,'kkl.db'),{readOnly:true});
 try{
  db.exec('BEGIN');
  const keys=Object.fromEntries(db.prepare("SELECT key,val FROM settings WHERE key IN ('cycleId','endAt','ended','notice')").all().map(x=>[x.key,x.val]));
  const active=!!((keys.cycleId||keys.endAt)&&!keys.ended);
  const remaining=remainingData(db,dir);
  const verified=!active&&!keys.notice&&emptyBatch(remaining);
  db.exec('COMMIT');
  return {active,remaining,verified}
 }finally{db.close()}
}
function openDb(dir) {
 mkdirSync(dir,{recursive:true,mode:0o700});
 const db=new DatabaseSync(path.join(dir,'kkl.db'));
 db.exec(`PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA journal_mode=DELETE; PRAGMA busy_timeout=6000; PRAGMA temp_store=MEMORY;
 CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,val TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,secret TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS account_logins (
  uid TEXT NOT NULL PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  username TEXT, folded TEXT UNIQUE, salt BLOB, verifier BLOB, createdAt INTEGER, lastLoginAt INTEGER,
  CHECK ((username IS NULL AND folded IS NULL AND salt IS NULL AND verifier IS NULL) OR
         (username IS NOT NULL AND folded IS NOT NULL AND salt IS NOT NULL AND length(salt)=16
          AND verifier IS NOT NULL AND length(verifier)=32 AND createdAt IS NOT NULL)));
 CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY,uid TEXT REFERENCES members ON DELETE CASCADE,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS consents(uid TEXT PRIMARY KEY REFERENCES members ON DELETE CASCADE,version TEXT NOT NULL,hash TEXT NOT NULL,at INTEGER NOT NULL,endAt INTEGER,document TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS questions(id TEXT PRIMARY KEY,meta TEXT NOT NULL,version INTEGER NOT NULL, live INTEGER NOT NULL,updatedAt INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS rubrics(qid TEXT REFERENCES questions,version INTEGER NOT NULL,content TEXT NOT NULL,at INTEGER NOT NULL,by TEXT NOT NULL,note TEXT NOT NULL,PRIMARY KEY(qid,version));
 CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,studentId TEXT NOT NULL REFERENCES consents(uid) ON DELETE CASCADE,clientId TEXT NOT NULL,createdAt INTEGER NOT NULL,mode TEXT NOT NULL,duration REAL NOT NULL,qs TEXT NOT NULL,versions TEXT NOT NULL,marks TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL, UNIQUE(studentId,clientId));
 CREATE TABLE IF NOT EXISTS audio(rid TEXT PRIMARY KEY REFERENCES records ON DELETE CASCADE,data BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS audio_files(rid TEXT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,path TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS audio_pending(rid TEXT PRIMARY KEY,op TEXT NOT NULL CHECK(op IN ('write','delete')));
 CREATE TRIGGER IF NOT EXISTS audio_after_delete AFTER DELETE ON audio_files BEGIN
  INSERT INTO audio_pending(rid,op) VALUES(OLD.rid,'delete');
 END;
 CREATE TABLE IF NOT EXISTS reviews(rid TEXT REFERENCES records ON DELETE CASCADE,qid TEXT NOT NULL,text TEXT NOT NULL,score REAL,by TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(rid,qid));
 CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY,studentId TEXT NOT NULL REFERENCES consents(uid) ON DELETE CASCADE,kind TEXT NOT NULL,recordId TEXT REFERENCES records ON DELETE CASCADE,text TEXT NOT NULL,at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS events (at INTEGER NOT NULL,by TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,owner TEXT REFERENCES members ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS invite_links (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  cycleId TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  maxUses INTEGER NOT NULL CHECK(maxUses >= 1 AND maxUses <= 1000),
  usedCount INTEGER NOT NULL DEFAULT 0 CHECK(usedCount >= 0),
  revokedAt INTEGER,
  createdBy TEXT NOT NULL,
  createdAt INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS daily_usage(
  uid TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0 CHECK(used >= 0),
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY(uid, day)
 );
 CREATE INDEX IF NOT EXISTS records_student ON records(studentId,createdAt);
 CREATE INDEX IF NOT EXISTS sessions_uid ON sessions(uid);
 CREATE INDEX IF NOT EXISTS events_owner ON events(owner);
 CREATE INDEX IF NOT EXISTS invite_links_cycle ON invite_links(cycleId,createdAt);`);
 const run=(sql,...args)=>db.prepare(sql).run(...args),get=(sql,...args)=>db.prepare(sql).get(...args),all=(sql,...args)=>db.prepare(sql).all(...args);
 function tx(fn){db.exec('BEGIN IMMEDIATE');try{let r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}
 // The journal contains generated IDs only. It never points at arbitrary files.
 // A write is journaled before streaming, and acknowledged with the record.
 // Deletes are journaled by the same transaction as the cascading DB removal.
 function stageAudio(rid){
  audioFile(rid);
  run("INSERT INTO audio_pending VALUES(?,'write')",rid)
 }
 function saveAudio(rid,file){
  if(file!==audioFile(rid))throw Error('录音编号不匹配');
  run('INSERT INTO audio_files VALUES(?,?)',rid,file);
  if(!run("DELETE FROM audio_pending WHERE rid=? AND op='write'",rid).changes)throw Error('录音暂存记录丢失')
 }
 function discardAudio(rid){
  if(get("SELECT 1 FROM audio_pending WHERE rid=? AND op='write'",rid))cleanFiles([{rid}])
 }
 function cleanFiles(rows){
  if(!rows.length)return;
  const folder=audioDir(dir);
  const referenced=db.prepare('SELECT 1 FROM audio_files WHERE rid=?');
  for(const {rid} of rows){
   if(referenced.get(rid))throw Error('仍有作答引用该录音');
   for(const file of [audioPart(rid),audioFile(rid)]){
    try{unlinkSync(audioPath(dir,file))}
    catch(e){if(e.code!=='ENOENT')throw e}
   }
  }
  // Persist the removal before acknowledging the deletion journal.
  let fd;
  try{fd=openSync(folder,'r');fsyncSync(fd)}
  catch(e){if(e.code!=='ENOENT')throw e}
  finally{if(fd!==undefined)closeSync(fd)}
  const done=db.prepare('DELETE FROM audio_pending WHERE rid=?');
  tx(()=>{for(const {rid} of rows)done.run(rid)})
 }
 // Only the single HTTP owner may recover interrupted writes on startup.
 // The independent purge process must never touch an in-flight upload.
 function recoverAudio(){cleanFiles(all('SELECT rid FROM audio_pending'))}
 function flushDeletes(){cleanFiles(all("SELECT rid FROM audio_pending WHERE op='delete'"))}
 // V1 used a mandatory timestamp. Migrate it without deleting rows referenced by existing recordings.
 if(all("PRAGMA table_info(consents)").some(r=>r.name==='endAt'&&r.notnull)){
  db.exec('PRAGMA foreign_keys=OFF');
  try{
   tx(()=>{
    db.exec(`CREATE TABLE consents_v2(uid TEXT PRIMARY KEY REFERENCES members ON DELETE CASCADE,version TEXT NOT NULL,hash TEXT NOT NULL,at INTEGER NOT NULL,endAt INTEGER,document TEXT NOT NULL);
     INSERT INTO consents_v2 SELECT uid,version,hash,at,endAt,document FROM consents;
     DROP TABLE consents;
     ALTER TABLE consents_v2 RENAME TO consents;`);
    if(get('PRAGMA foreign_key_check'))throw Error('旧批次数据关联校验失败');
   })
  }finally{db.exec('PRAGMA foreign_keys=ON')}
 }
 // Optional AI permission is independent of the original recording consent, including for existing learners.
 db.exec('CREATE TABLE IF NOT EXISTS ai_choices(uid TEXT PRIMARY KEY REFERENCES consents(uid) ON DELETE CASCADE,hash TEXT NOT NULL,version TEXT NOT NULL,at INTEGER NOT NULL,document TEXT NOT NULL,accepted INTEGER NOT NULL CHECK(accepted IN (0,1)))');
 const setting=k=>get('SELECT val FROM settings WHERE key=?',k)?.val;
 const put=(k,v)=>run('INSERT OR REPLACE INTO settings VALUES(?,?)',k,String(v));
 function seed(bank,conf){
  tx(()=>{
   // A pre-cycle installation may already contain a fixed consent deadline.
   // Adopt that exact deadline and notice. Neither startup nor a changed .env extends it.
   if(setting('endAt')&&!setting('cycleId')){
    put('cycleId',id());put('cycleNumber',1);
    if(!setting('ended')){
     const legacy=buildNotice({endAt:+setting('endAt'),version:setting('version'),operator:setting('operator'),contact:setting('contact')});
     put('notice',JSON.stringify(legacy));
    }
   }
   const n=get('SELECT count(*) AS n FROM questions').n;
   if(!n) for(const item of bank){
    const {rubric,...q}=item;
    run('INSERT INTO questions VALUES(?,?,1,1,?)',q.id,JSON.stringify(q),conf.startAt);
    run('INSERT INTO rubrics VALUES(?,1,?,?,?,?)',q.id,JSON.stringify(rubric),conf.startAt,'顶级考官教研','顶级考官版 V1 · 初始细则');
   }
   if(get('SELECT count(*) AS n FROM questions').n!==bank.length)throw Error('数据库题量不匹配');
   if(!get("SELECT 1 FROM members WHERE role='admin'")) run('INSERT INTO members VALUES(?,?,?,?)',id(),'项目管理员','admin',hash(conf.admin));
  });
 }
 // There is at most one active collection round. Before another round can open,
 // all student accounts must have been removed in the same transaction as closure.
 function status(now){
  const fields=Object.fromEntries(all("SELECT key,val FROM settings WHERE key IN ('cycleId','startAt','endAt','ended')").map(r=>[r.key,r.val]));
  const cycleId=fields.cycleId||null,endAt=fields.endAt?Number(fields.endAt):null;
  const ended=Boolean(fields.ended)||(endAt!==null&&now>=endAt);
  return {serverNow:now,cycleId,active:!!cycleId&&!ended,ended,
   startAt:fields.startAt?Number(fields.startAt):null,endAt,endedAt:fields.ended?Number(fields.ended):null}
 }
 function notice(){const raw=setting('notice');return raw?JSON.parse(raw):null}
 function clearStudents(now){
  // Always called in one write transaction. A failure to verify rolls the entire change back.
  const removed=studentCounts(db);
  removed.events=get('SELECT count(*) n FROM events').n;
  run("DELETE FROM members WHERE role='student'");
  run('DELETE FROM events');
  run('DELETE FROM invite_links');
  run("DELETE FROM settings WHERE key='notice'");
  put('ended',now);
  const remaining=studentCounts(db);
  remaining.events=get('SELECT count(*) n FROM events').n;
  if(!emptyBatch(remaining))throw Error('数据清理核验未通过');
  put('removed',JSON.stringify(removed));
 }
 function verification(){
  const remaining=remainingData(db,dir);
  return {removed:JSON.parse(setting('removed')||'{}'),remaining,verified:!!setting('ended')&&!setting('notice')&&emptyBatch(remaining)}
 }
 function purge(now){
  const ended=tx(()=>{
   run('DELETE FROM sessions WHERE expires<=?',now);
   // Only legacy consent notices had an automatic deadline. New cycles end explicitly.
   if(setting('endAt')&&!setting('ended')&&now>=+setting('endAt'))clearStudents(now);
   return Boolean(setting('ended'))
  });
  flushDeletes();
  return ended
 }
 function cycle(now){
  const s=status(now);
  if(s.ended&&!s.endedAt){purge(now);return status(now)}
  return s
 }
 function begin(now,conf){
  return tx(()=>{
   if(status(now).active||setting('cycleId')&&!setting('ended'))return null;
   if(!emptyBatch(remainingData(db,dir)))throw Error('上一轮数据尚未清理');
   const cycleNumber=Number(setting('cycleNumber')||0)+1;
   const row={cycleNumber,cycleId:id(),startAt:now,operator:conf.operator,contact:conf.contact,version:'试用说明 V2.1 · 第 '+cycleNumber+' 轮'};
   for(const [key,value] of Object.entries(row))put(key,value);
   put('notice',JSON.stringify(buildNotice({...row,endAt:null})));
   run("DELETE FROM settings WHERE key IN ('endAt','ended','removed')");
   return status(now)
  })
 }
 function finish(now,cycleId){
  const closed=tx(()=>{
   const current=status(now);
   if(!current.active||current.cycleId!==cycleId)return null;
   clearStudents(now);
   return status(now)
  });
  if(!closed)return null;
  flushDeletes();
  return {...closed,...verification()}
 }
 function dailyQuota(uid,now,limit=120){
  const day=shdate(now),row=get('SELECT used FROM daily_usage WHERE uid=? AND day=?',uid,day);
  const used=row?.used||0;
  return {day,used,limit,remaining:Math.max(0,limit-used),resetAt:nextResetAt(now)}
 }
 function dailyQuotaMap(now,limit=120){
  const day=shdate(now),resetAt=nextResetAt(now),map=new Map();
  for(const r of all('SELECT uid,used FROM daily_usage WHERE day=?',day)){
   map.set(r.uid,{day,used:r.used,limit,remaining:Math.max(0,limit-r.used),resetAt});
  }
  map.empty={day,used:0,limit,remaining:limit,resetAt};
  return map
 }
 function consumeDailyQuota(uid,now,amount,limit=120){
  const day=shdate(now),row=get('SELECT used FROM daily_usage WHERE uid=? AND day=?',uid,day);
  const used=row?.used||0;
  if(used+amount>limit)return false;
  run('INSERT INTO daily_usage(uid,day,used,updatedAt) VALUES(?,?,?,?) ON CONFLICT(uid,day) DO UPDATE SET used=used+excluded.used,updatedAt=excluded.updatedAt',uid,day,amount,now);
  return true
 }
 return {db,run,all,get,tx,seed,setting,purge,cycle,begin,finish,notice,verification,stageAudio,saveAudio,discardAudio,recoverAudio,flushDeletes,dailyQuota,dailyQuotaMap,consumeDailyQuota}
}
function buildNotice(c){
 const legacy=c.endAt!=null;
 const end=legacy?new Date(c.endAt+28800000).toISOString().slice(0,16).replace('T',' '):'';
 const deadline=legacy?'本轮测试截至北京时间 '+end+'。届时停止收集，自动删除测试账号、录音、作答、点评、反馈、关联日志及可追溯的同意记录。测试结束后无法恢复。':
  '仅在测试所需期间保留数据，最迟在开口练正式上线前全部删除。若测试提前结束或测试目的已经实现，届时立即停止收集并清除本轮数据，包括考生账号、登录会话、全部录音、作答、点评、反馈、相关日志和同意记录。你也可随时撤回并立即删除自己的数据。删除后无法恢复。';
 const parts=[
 ['这次测试能做什么','你可以免费使用 300 道面试练习题、模考和基础课。老师可选取提交的作答进行点评。我们通过这次试用检查题目、评分细则和录音功能，改进练习体验。参加完全自愿，不影响报考、考试和课程权益。'],
 ['哪些内容会交给我们',(!c.version.startsWith('试用说明 V2.1 ')?'使用随机编号，不要求姓名、身份证或电话号码。':'系统使用随机编号关联账号，注册时保存用户名和密码的加盐校验值。授权教研人员会看到用户名与登录记录，请用便于老师识别的昵称，无需实名、身份证或电话号码。')+'你主动开始作答时才使用麦克风，主动交卷或计时结束自动交卷时上传录音、题号、题目版本、作答时间和时长。意外中断的片段由你决定是否提交。反馈自愿填写。系统也会保存老师的点评、必要的操作记录、你同意的说明版本和时间。请避免提及真实个人信息和工作秘密。'],
 ['谁能看到','仅项目授权的教研老师和管理员可在受限工作台查看并回听。录音可能包含可识别你的声音，泄露可能影响隐私。请在安静、私密的环境录制。测试数据不公开，不作声纹识别、广告、模型训练或正式考试评价。'],
 ['什么时候删除',deadline],
 ['你随时可以改变决定','不同意可直接关闭。参加后可在“我的 → 测试说明与撤回”查看说明、撤回同意并删除本次数据。查阅、更正、复制或删除等请求可向负责人提出。'],
 ['负责人及联系渠道',c.operator+'　'+c.contact]
 ];
 if(!legacy)parts.push(['试用批次',c.cycleId]);
 const agree='我同意在交卷时上传录音，供授权老师和管理员回听、点评。';
 const document=['开口练 · 自愿试用说明',c.version,...parts.flat(),agree,'同意试用说明并进入'].join('\n');
 return {parts,agree,document,hash:hash(document),version:c.version,endAt:c.endAt}
}
function buildAiNotice(provider='local'){
 const cloud=provider==='dashscope';
 const version=cloud?'AI 点评说明 V1.1':'AI 点评说明 V1.0';
 const parts=[
  ['关于 AI 点评','系统会对新提交的作答进行智能解析与点评，帮助你快速发现答题亮点与不足。AI 点评结果仅供参考，不代表正式考试评分。'],
  ['录音和回答怎么用','你的作答录音和回答内容可能会发送给大模型服务（如阿里云、DeepSeek 等）进行解析和点评。请勿在录音中提及真实姓名、联系方式或工作秘密。'],
  ['怎么关闭和删除','可在“我的 → 测试说明与撤回”随时关闭 AI 点评或撤回同意。关闭后停止未完成的处理，已完成的报告保留；撤回同意后，开口练保存的转写和点评报告会随录音一起清除。']
 ];
 const agree='我同意将作答录音和回答内容发送给大模型服务（如阿里云、DeepSeek 等）进行解析和点评。';
 const document=['开口练 · AI 参考点评',version,...parts.flat(),agree].join('\n');
 return {hash:hash(document),version,parts,document,agree}
}
module.exports={openDb,buildNotice,buildAiNotice,checkRelease,id,hash,token,shdate};
