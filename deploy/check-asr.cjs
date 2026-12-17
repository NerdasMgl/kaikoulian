'use strict';
// Linux only. Decode one second of artificial silence, without a database or external API.
const {createPool}=require('../lib/recognition.cjs');
const {loadConfig}=require('../lib/config.cjs');
async function check(){
 const pool=createPool({...loadConfig(),ASR_WORKERS:1});
 try{
  const data=Buffer.alloc(32044);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);
  data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);
  data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(data.length-44,40);
  for(let i=0;i<2;i++){
   const segments=await pool.transcribe({data,mime:'audio/wav',start:0,end:1,duration:1});
   if(segments.length||pool.stats().restarts)throw Error()
  }
  console.log('本地模型已加载，两次静音解码通过')
 }finally{pool.close()}
}
check().catch(e=>{console.error('本地模型检查失败',/^ASR_[A-Z_]+$/.test(e.code)?e.code:'ASR_CHECK');process.exitCode=1});
