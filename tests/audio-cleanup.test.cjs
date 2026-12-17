'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {openDb,checkRelease,id,hash,token}=require('../lib/store.cjs');
const {audioDir,audioPath,audioFile,audioPart}=require('../lib/audio-storage.cjs');

const conf={operator:'测试',contact:'demo@example.invalid'};
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-audio-cleanup-'));
 const folder=audioDir(dir),uid=id();
 let db=openDb(dir);
 t.after(()=>{
  try{db.db.close()}finally{fs.rmSync(dir,{recursive:true,force:true})}
 });
 fs.mkdirSync(folder,{mode:0o700});
 const {cycleId}=db.begin(10,conf);
 const n=db.notice();
 db.run('INSERT INTO members VALUES(?,?,?,?)',uid,'测试','student',hash(token()));
 db.run('INSERT INTO consents VALUES(?,?,?,?,?,?)',uid,n.version,n.hash,11,null,n.document);
 const file=rid=>audioPath(dir,audioFile(rid));
 const part=rid=>audioPath(dir,audioPart(rid));
 function record(rid){
  db.run('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)',rid,uid,id(),12,'single',1,
   '["RG-028"]','[1]','[0]','audio/wav',4);
 }
 function save(){
  const rid=id();
  db.stageAudio(rid);
  fs.writeFileSync(file(rid),'clip');
  db.tx(()=>{record(rid);db.saveAudio(rid,audioFile(rid))});
  return rid
 }
 function restart(){
  db.db.close();
  db=openDb(dir);
  db.recoverAudio();
  return db
 }
 function cli(flag,expected=0){
  const r=spawnSync(process.execPath,[require.resolve('../server.cjs'),flag],{
   encoding:'utf8',env:{KKL_DATA:dir},timeout:15000
  });
  assert.equal(r.status,expected,r.stderr);
  if(flag==='--check-release')return JSON.parse(r.stdout)
 }
 return {dir,folder,uid,cycleId,db,file,part,record,save,restart,cli}
}

test('独立清理只处理已撤销录音，重启才清除中断写入的各阶段文件',t=>{
 const {db,folder,save,restart,file,part,cli}=fixture(t);
 const live=save(),deleted=save();
 db.run('DELETE FROM records WHERE id=?',deleted);
 assert.equal(db.get('SELECT op FROM audio_pending WHERE rid=?',deleted).op,'delete');
 const empty=id(),partial=id(),linked=id(),published=id();
 for(const rid of [empty,partial,linked,published])db.stageAudio(rid);
 fs.writeFileSync(part(partial),'partial');
 fs.writeFileSync(part(linked),'linked');
 fs.linkSync(part(linked),file(linked));
 fs.writeFileSync(file(published),'complete');
 const unrelated=path.join(folder,'other.txt');
 fs.writeFileSync(unrelated,'keep');

 cli('--purge');
 assert.ok(!fs.existsSync(file(deleted)));
 assert.equal(fs.readFileSync(part(partial),'utf8'),'partial');
 assert.equal(fs.readFileSync(part(linked),'utf8'),'linked');
 assert.equal(fs.readFileSync(file(linked),'utf8'),'linked');
 assert.equal(fs.readFileSync(file(published),'utf8'),'complete');
 assert.equal(db.get("SELECT COUNT(*) n FROM audio_pending WHERE op='write'").n,4);

 const reopened=restart();
 reopened.recoverAudio();
 assert.equal(reopened.get('SELECT COUNT(*) n FROM audio_pending').n,0);
 assert.equal(reopened.get('SELECT path FROM audio_files WHERE rid=?',live).path,audioFile(live));
 assert.deepEqual(fs.readdirSync(folder).sort(),[path.basename(file(live)),'other.txt'].sort());
 assert.equal(fs.readFileSync(file(live),'utf8'),'clip');
 assert.equal(fs.readFileSync(unrelated,'utf8'),'keep');
});

test('交卷事务回滚恢复暂存标记，撤回事务回滚保留已提交文件',t=>{
 const {db,uid,save,file,record}=fixture(t);
 const live=save(),failed=id();
 db.stageAudio(failed);
 fs.writeFileSync(file(failed),'test');
 assert.throws(()=>db.tx(()=>{
  record(failed);
  db.saveAudio(failed,audioFile(failed));
  throw Error('提交回滚')
 }),/提交回滚/);
 assert.equal(db.get('SELECT op FROM audio_pending WHERE rid=?',failed).op,'write');
 assert.equal(db.get('SELECT id FROM records WHERE id=?',failed),undefined);
 db.discardAudio(failed);
 assert.ok(!fs.existsSync(file(failed)));
 assert.throws(()=>db.tx(()=>{
  db.run('DELETE FROM members WHERE id=?',uid);
  assert.equal(db.get('SELECT op FROM audio_pending WHERE rid=?',live).op,'delete');
  throw Error('撤回回滚')
 }),/撤回回滚/);
 db.flushDeletes();
 db.recoverAudio();
 assert.equal(db.get('SELECT COUNT(*) n FROM audio_pending').n,0);
 assert.equal(db.get('SELECT path FROM audio_files WHERE rid=?',live).path,audioFile(live));
 assert.equal(fs.readFileSync(file(live),'utf8'),'clip');
});

test('撤回后突发中断，启动恢复待删文件，重复清理容忍文件已不存在',t=>{
 const {db,uid,save,file,restart,dir}=fixture(t);
 const first=save(),second=save();
 db.run('DELETE FROM members WHERE id=?',uid);
 fs.unlinkSync(file(second));
 assert.equal(db.get('SELECT COUNT(*) n FROM audio_files').n,0);
 assert.equal(checkRelease(dir).remaining.pendingAudio,2);
 assert.equal(db.verification().remaining.audio,1);
 const reopened=restart();
 assert.ok(!fs.existsSync(file(first)));
 assert.equal(checkRelease(dir).remaining.pendingAudio,0);
 assert.equal(reopened.verification().remaining.audio,0);
});

test('旧库 BLOB 可参加上线核验，升级时保留，结束批次时新旧格式一并清理',t=>{
 const {db,record,save,file,restart,cycleId,cli}=fixture(t);
 const legacy=id();
 record(legacy);
 db.run('INSERT INTO audio VALUES(?,?)',legacy,Buffer.from('old!'));
 db.db.exec('DROP TABLE audio_files; DROP TABLE audio_pending;');
 assert.equal(cli('--check-release',1).remaining.audio,1);
 assert.equal(db.get("SELECT name FROM sqlite_master WHERE name='audio_pending'"),undefined);
 const reopened=restart();
 assert.equal(Buffer.from(reopened.get('SELECT data FROM audio WHERE rid=?',legacy).data).toString(),'old!');
 const fresh=save();
 assert.equal(reopened.verification().remaining.audio,2);
 const closed=reopened.finish(20,cycleId);
 assert.equal(closed.removed.audio,2);
 assert.equal(closed.verified,true);
 assert.equal(reopened.get('SELECT COUNT(*) n FROM audio').n,0);
 assert.ok(!fs.existsSync(file(fresh)));
 assert.equal(cli('--check-release').verified,true);
});

test('孤立文件和未完成标记分别阻止上线，核验不改文件且不泄露路径',t=>{
 const {db,dir,file,part,cycleId,cli}=fixture(t);
 assert.equal(db.finish(20,cycleId).verified,true);
 const orphan=id(),temp=id(),pending=id();
 fs.writeFileSync(file(orphan),'orphan');
 fs.writeFileSync(part(temp),'partial');
 const report=cli('--check-release',1);
 assert.equal(report.verified,false);
 assert.equal(report.remaining.audio,2);
 assert.ok(!JSON.stringify(report).includes(dir)&&!JSON.stringify(report).includes(orphan));
 assert.equal(db.verification().verified,false);
 assert.throws(()=>db.begin(21,conf),/尚未清理/);
 assert.equal(fs.readFileSync(file(orphan),'utf8'),'orphan');
 assert.equal(fs.readFileSync(part(temp),'utf8'),'partial');
 fs.unlinkSync(file(orphan));
 fs.unlinkSync(part(temp));
 db.stageAudio(pending);
 assert.equal(cli('--check-release',1).remaining.pendingAudio,1);
 assert.equal(db.verification().verified,false);
 db.recoverAudio();
 assert.equal(cli('--check-release').verified,true);
 assert.equal(db.verification().verified,true);
});

test('文件删除失败保留日志并禁止下一批次，修复后独立清理可重试',t=>{
 const {db,cycleId,save,file,cli}=fixture(t);
 const rid=save(),filename=file(rid);
 fs.renameSync(filename,filename+'.saved');
 fs.mkdirSync(filename);
 assert.throws(()=>db.finish(20,cycleId));
 assert.ok(db.setting('ended'));
 assert.equal(db.get('SELECT op FROM audio_pending WHERE rid=?',rid).op,'delete');
 assert.equal(cli('--check-release',1).verified,false);
 assert.throws(()=>db.begin(21,conf),/尚未清理/);
 fs.rmdirSync(filename);
 fs.renameSync(filename+'.saved',filename);
 cli('--purge');
 assert.ok(!fs.existsSync(filename));
 assert.equal(cli('--check-release').verified,true);
 assert.equal(db.verification().verified,true);
 assert.equal(db.begin(22,conf).active,true);
});
