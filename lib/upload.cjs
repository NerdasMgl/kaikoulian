'use strict';
const {mkdirSync}=require('node:fs');
const fs=require('node:fs/promises');
const path=require('node:path');
const {Writable}=require('node:stream');
const {finished}=require('node:stream/promises');
const {createGate}=require('./gate.cjs');
const {audioDir,audioFile,audioPart,MAX_AUDIO_BYTES}=require('./audio-storage.cjs');

const error=(codeHTTP,message)=>Object.assign(Error(message),{codeHTTP});
const tooBig=()=>error(413,'提交内容过大');

// Backpressure limits buffered input per active request. Do not pipeline()
// directly from IncomingMessage: destroying it on overflow loses the HTTP 413.
async function spool(req,file,maxBytes,signal){
 let size=0;
 const header=Buffer.alloc(128);
 const sink=new Writable({
  signal,
  write(chunk,encoding,done){
   if(size+chunk.length>maxBytes)return done(tooBig());
   if(size<header.length)chunk.copy(header,size);
   size+=chunk.length;
   file.writeFile(chunk).then(()=>done(),done);
  }
 });
 const complete=finished(sink,{cleanup:true});
 req.pipe(sink);
 try{await complete;return {size,prefix:header.subarray(0,size)}}
 finally{req.unpipe(sink)}
}

async function syncDir(folder){
 const handle=await fs.open(folder,'r');
 try{await handle.sync()}finally{await handle.close()}
}
async function remove(file){
 try{await fs.unlink(file)}catch(e){if(e.code!=='ENOENT')throw e}
}

// Admission is handled by upload-queue before we start reading the body.
function createUploads(limits,dir,maxBytes=MAX_AUDIO_BYTES){
 const folder=audioDir(dir);
 mkdirSync(folder,{recursive:true,mode:0o700});
 const timeout=limits.UPLOAD_TIMEOUT_SECONDS*1000;
 const limit=limits.UPLOAD_CONCURRENCY;
 // Limit the number of parallel file and directory syncs independently.
 const prepare=Math.min(limit,limits.UPLOAD_PREPARE_CONCURRENCY??1);
 const writes=createGate(prepare,limit-prepare,timeout);
 async function store(req,rid,commit,signal){
  const relativePath=audioFile(rid);
  const pending=path.resolve(dir,audioPart(rid)),final=path.resolve(dir,relativePath);
  if(!(await fs.lstat(folder)).isDirectory())throw Error('录音目录无效');
  signal.throwIfAborted();
  const file=await fs.open(pending,'wx',0o600);
  let staged=true,published=false,saved=false;
  try{
   signal.throwIfAborted();
   const {size,prefix}=await spool(req,file,maxBytes,signal);
   const release=await writes.acquire(signal);
   try{
    signal.throwIfAborted();
    await file.sync();
    await file.close();
    signal.throwIfAborted();
    // Publish atomically without replacing an existing recording. SQLite may
    // reference the file only once its bytes and final name are durable.
    await fs.link(pending,final);
    published=true;
    await fs.unlink(pending);
    staged=false;
    await syncDir(folder);
    signal.throwIfAborted();
    const result=commit({prefix,size,relativePath});
    saved=result.created===true;
    return result
   }finally{release()}
  }finally{
   try{await file.close()}
   finally{
    if(staged)await remove(pending);
    if(published&&!saved)await remove(final);
   }
  }
 }
 async function receive(req,rid,commit,parent){
  const control=new AbortController();
  const {signal}=control;
  const abort=()=>control.abort(error(499,'上传已中断'));
  const cancel=()=>parent.reason?.codeHTTP?control.abort(parent.reason):abort();
  const closed=()=>{if(!req.readableEnded)abort()};
  req.once('aborted',abort);
  req.once('error',abort);
  req.once('close',closed);
  if(parent?.aborted)cancel();
  else parent?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(()=>control.abort(error(408,'上传超时，请保留录音并重试')),timeout);
  try{
   signal.throwIfAborted();
   if(req.aborted||req.destroyed)throw error(499,'上传已中断');
   if(Number(req.headers['content-length'])>maxBytes)throw tooBig();
   return await store(req,rid,commit,signal)
  }catch(e){
   // Discard unread bytes without retaining them or destroying the response.
   if(!req.destroyed&&!req.readableEnded)req.resume();
   if(signal.aborted)throw signal.reason;
   if(e.code==='ENOSPC'||e.code==='EDQUOT')throw error(507,'存储空间不足，请保留录音并联系老师');
   throw e
  }finally{
   clearTimeout(timer);
   parent?.removeEventListener('abort',cancel);
   req.removeListener('aborted',abort);
   req.removeListener('error',abort);
   req.removeListener('close',closed);
  }
 }
 return {receive,stats:()=>({writes:writes.stats()})}
}
module.exports={createUploads};
