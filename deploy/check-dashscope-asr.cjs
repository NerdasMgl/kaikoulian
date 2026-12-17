'use strict';
// Smoke test for Aliyun DashScope Paraformer-v2 + private OSS temporary relay.
// Uploads a 1-second synthetic silent WAV, runs transcription, verifies OSS cleanup, prints no secrets.
const {createPool}=require('../lib/recognition.cjs');
const {loadConfig}=require('../lib/config.cjs');

async function check(){
 const limits=loadConfig({...process.env,ASR_PROVIDER:'dashscope',ASR_WORKERS:'1'});
 const pool=createPool(limits);
 try{
  const data=Buffer.alloc(32044);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);
  data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);
  data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(data.length-44,40);
  const started=Date.now();
  const segments=await pool.transcribe({data,mime:'audio/wav',start:0,end:1,duration:1});
  console.log('阿里云百炼 + 私有 OSS 临时中转连通校验通过，耗时',Date.now()-started,'ms，返回句数',segments.length);
 }finally{pool.close()}
}

check().catch(e=>{
 console.error('云端转写检查失败',/^ASR_[A-Z_]+$/.test(e?.code)?e.code:'ASR_CHECK');
 process.exitCode=1
});
