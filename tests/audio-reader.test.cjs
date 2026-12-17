'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setImmediate:nextTurn}=require('node:timers/promises');
const {createAudioReader}=require('../lib/audio-reader.cjs');

function fixture(t,options={},withDB=true){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-audio-reader-'));
 const filename=path.join(dir,'kkl.db');
 const reader=createAudioReader(dir,{
  AUDIO_READ_CONCURRENCY:1,AUDIO_READ_QUEUE_MAX:8,AUDIO_READ_TIMEOUT_SECONDS:5,...options
 });
 let db;
 function open(){
  db=new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=DELETE;
    CREATE TABLE audio(rid TEXT PRIMARY KEY, data BLOB NOT NULL);
    INSERT INTO audio VALUES('first', X'00FF02FE04'), ('second', X'0708');`);
  return db
 }
 t.after(async()=>{
  await reader.close();
  db?.close();
  fs.rmSync(dir,{recursive:true,force:true});
 });
 return {reader,dir,open,db:withDB?open():null}
}

test('只在首次回听时启动，按字节区间或整条读取，主连接删除后不再返回录音',async t=>{
 const {reader,db}=fixture(t);
 assert.equal(reader.stats().workers,0);
 assert.deepEqual(await reader.read('first',1,3),Uint8Array.of(255,2,254));
 assert.deepEqual(await reader.read('first',3),Uint8Array.of(254,4));
 assert.deepEqual(await reader.read('first',0,0),new Uint8Array());
 await assert.rejects(reader.read('first',-1),{codeHTTP:416});
 const blob=Buffer.alloc(2*1024*1024+123,31);
 blob[blob.length-1]=222;
 db.prepare('INSERT INTO audio VALUES(?,?)').run('large',blob);
 const bytes=await reader.read('large');
 assert.ok(bytes instanceof Uint8Array);
 assert.equal(bytes.byteLength,bytes.buffer.byteLength);
 assert.equal(Buffer.compare(bytes,blob),0);
 db.exec("DELETE FROM audio WHERE rid='large'");
 await assert.rejects(reader.read('large'),{codeHTTP:404});
 assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'delete');
 assert.equal(reader.stats().workers,1);
});

test('并发读取时复用有限线程，满员拒绝额外请求，每次响应与请求对应',async t=>{
 const {reader}=fixture(t,{AUDIO_READ_CONCURRENCY:2,AUDIO_READ_QUEUE_MAX:30});
 const requests=Array.from({length:32},(_,i)=>reader.read(i%2?'first':'second',1,1));
 assert.equal(reader.stats().running,2);
 assert.equal(reader.stats().queued,30);
 await assert.rejects(reader.read('first'),{codeHTTP:429});
 const results=await Promise.all(requests);
 results.forEach((result,i)=>assert.deepEqual(result,Uint8Array.of(i%2?255:8)));
 assert.equal(reader.stats().workers,2);
 assert.equal(reader.stats().running,0);
 assert.equal(reader.stats().queued,0);
});

test('取消排队和正在读取的请求，旧数据不会混入下一条录音',async t=>{
 const {reader,db}=fixture(t);
 await reader.read('first');
 db.exec('BEGIN EXCLUSIVE');
 const running=new AbortController(),queued=new AbortController();
 const first=reader.read('first',0,undefined,running.signal);
 await nextTurn();
 const second=reader.read('second',0,undefined,queued.signal);
 assert.equal(reader.stats().queued,1);
 queued.abort();
 await assert.rejects(second,{codeHTTP:499});
 assert.equal(reader.stats().queued,0);
 running.abort();
 await assert.rejects(first,{codeHTTP:499});
 const next=reader.read('second');
 db.exec('ROLLBACK');
 assert.deepEqual(await next,Uint8Array.of(7,8));
});

test('数据库被锁时读取有时限，解锁后可按需启用新线程',async t=>{
 const {reader,db}=fixture(t,{AUDIO_READ_TIMEOUT_SECONDS:1});
 db.exec('BEGIN EXCLUSIVE');
 await assert.rejects(reader.read('first'),{codeHTTP:504});
 db.exec('ROLLBACK');
 assert.deepEqual(await reader.read('second'),Uint8Array.of(7,8));
 assert.equal(reader.stats().workers,1);
});

test('只读连接失败不创建空库或暴露路径，下次读取能恢复',async t=>{
 const {reader,dir,open}=fixture(t,{},false);
 await assert.rejects(reader.read('private-record-id'),e=>{
  assert.equal(e.codeHTTP,503);
  assert.ok(!e.message.includes(dir)&&!e.message.includes('private-record-id'));
  return true
 });
 assert.deepEqual(fs.readdirSync(dir),[]);
 open();
 assert.deepEqual(await reader.read('second'),Uint8Array.of(7,8));
});

test('关闭时终止读取和排队的请求，重复关闭安全且不再启动线程',async t=>{
 const {reader,db}=fixture(t,{AUDIO_READ_QUEUE_MAX:20});
 db.exec('BEGIN EXCLUSIVE');
 const results=Promise.allSettled(Array.from({length:21},()=>reader.read('first')));
 await nextTurn();
 assert.equal(reader.stats().workers,1);
 await Promise.all([reader.close(),reader.close()]);
 for(const result of await results){
  assert.equal(result.status,'rejected');
  assert.equal(result.reason.codeHTTP,503);
 }
 assert.equal(reader.stats().workers,0);
 assert.equal(reader.stats().running,0);
 assert.equal(reader.stats().queued,0);
 await assert.rejects(reader.read('first'),{codeHTTP:503});
 db.exec('ROLLBACK');
});

const {audioDir,audioFile,audioPart,audioPath,ownedName}=require('../lib/audio-storage.cjs');
const rid='0'.repeat(32),other='1'.repeat(32);

test('同一线程优先读取文件，保留全量和区间回听，兼容旧库录音',async t=>{
 const {reader,db,dir}=fixture(t);
 db.exec('CREATE TABLE audio_files(rid TEXT PRIMARY KEY,path TEXT NOT NULL UNIQUE)');
 db.prepare('INSERT INTO audio VALUES(?,?)').run(rid,Buffer.from('legacy'));
 db.prepare('INSERT INTO audio_files VALUES(?,?)').run(rid,audioFile(rid));
 fs.mkdirSync(audioDir(dir));
 const filename=audioPath(dir,audioFile(rid),rid);
 const content=Buffer.alloc(1024*1024+51);
 for(let i=0;i<content.length;i++)content[i]=i%251;
 fs.writeFileSync(filename,content);
 const bytes=await reader.read(rid);
 assert.equal(bytes.buffer.byteLength,content.length);
 assert.equal(Buffer.compare(bytes,content),0);
 assert.deepEqual(await reader.read(rid,5,2),Uint8Array.of(5,6));
 assert.deepEqual(await reader.read(rid,content.length-4),new Uint8Array(content.subarray(-4)));
 assert.deepEqual(await reader.read(rid,0,0),new Uint8Array());
 assert.deepEqual(await reader.read('second'),Uint8Array.of(7,8));
 fs.unlinkSync(filename);
 await assert.rejects(reader.read(rid),{codeHTTP:404});
 db.prepare('DELETE FROM audio_files WHERE rid=?').run(rid);
 assert.equal(Buffer.from(await reader.read(rid)).toString(),'legacy');
 assert.equal(reader.stats().workers,1);
});

test('拒绝非法路径、其他用户文件、临时文件、符号链接和硬链接',async t=>{
 const {reader,db,dir}=fixture(t);
 db.exec('CREATE TABLE audio_files(rid TEXT PRIMARY KEY,path TEXT NOT NULL UNIQUE)');
 const insert=db.prepare('INSERT OR REPLACE INTO audio_files VALUES(?,?)');
 const folder=audioDir(dir);
 fs.mkdirSync(folder);
 const confidential=path.join(dir,'private');
 fs.writeFileSync(confidential,'sample');
 for(const name of [audioPart(rid),audioFile(other)]){
  fs.writeFileSync(audioPath(dir,name),'other');
  assert.ok(ownedName(path.basename(name)));
 }
 for(const invalid of ['../private','recordings/../private',confidential,audioPart(rid),audioFile(other),'']){
  insert.run(rid,invalid);
  await assert.rejects(reader.read(rid),{codeHTTP:503});
  assert.throws(()=>audioPath(dir,invalid,rid));
 }
 assert.throws(()=>audioFile('../private'));
 assert.equal(ownedName('README.md'),false);
 assert.equal(ownedName('../'+path.basename(audioFile(rid))),false);
 const filename=audioPath(dir,audioFile(rid));
 insert.run(rid,audioFile(rid));
 fs.symlinkSync(confidential,filename);
 await assert.rejects(reader.read(rid),{codeHTTP:503});
 fs.unlinkSync(filename);
 fs.linkSync(confidential,filename);
 await assert.rejects(reader.read(rid),{codeHTTP:503});
 fs.renameSync(folder,folder+'-moved');
 fs.symlinkSync(folder+'-moved',folder,'dir');
 assert.throws(()=>audioDir(dir));
 await assert.rejects(reader.read(rid),{codeHTTP:503});
});
