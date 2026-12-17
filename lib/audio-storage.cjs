'use strict';
const fs=require('node:fs');
const path=require('node:path');

const MAX_AUDIO_BYTES=45*1024*1024;
function requireId(rid){
 if(typeof rid!=='string'||!/^[a-f0-9]{32}$/.test(rid))throw Error('录音编号不正确');
 return rid
}
const audioFile=rid=>'recordings/'+requireId(rid)+'.audio';
const audioPart=rid=>'recordings/.'+requireId(rid)+'.part';
const ownedName=name=>typeof name==='string'&&/^(?:[a-f0-9]{32}\.audio|\.[a-f0-9]{32}\.part)$/.test(name);

function audioDir(dir){
 const folder=path.resolve(dir,'recordings');
 const info=fs.lstatSync(folder,{throwIfNoEntry:false});
 if(info&&!info.isDirectory())throw Error('录音目录无效');
 return folder
}
function audioPath(dir,relativePath,rid){
 // Never use a path from SQLite directly, even during cleanup.
 if(typeof relativePath!=='string'||!relativePath.startsWith('recordings/')||
    !ownedName(relativePath.slice('recordings/'.length))||
    (rid!==undefined&&relativePath!==audioFile(rid)))throw Error('录音路径无效');
 return path.join(audioDir(dir),path.basename(relativePath))
}

// Only called in audio-reader's worker. Allocate exactly the requested range,
// so seeking in a long recording never requires loading the whole recording.
function readAudioFile(dir,relativePath,rid,offset,length){
 const flags=fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK;
 const fd=fs.openSync(audioPath(dir,relativePath,rid),flags);
 try{
  const info=fs.fstatSync(fd);
  if(!info.isFile()||info.nlink!==1||info.size>MAX_AUDIO_BYTES)throw Error('录音文件无效');
  const remaining=Math.max(0,info.size-offset);
  const bytes=new Uint8Array(Math.min(length??remaining,remaining));
  for(let done=0;done<bytes.length;){
   const n=fs.readSync(fd,bytes,done,bytes.length-done,offset+done);
   if(!n)throw Error('录音文件不完整');
   done+=n;
  }
  return bytes
 }finally{fs.closeSync(fd)}
}
module.exports={audioDir,audioPath,audioFile,audioPart,ownedName,readAudioFile,MAX_AUDIO_BYTES};
