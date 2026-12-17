'use strict';
const {createAsrPool}=require('./asr-pool.cjs');
const {loadConfig}=require('./config.cjs');

function createPool(limits=loadConfig()){
 return createAsrPool({
  workers:limits.ASR_WORKERS,
  timeoutMs:limits.ASR_TIMEOUT_SECONDS*1000,
  command:limits.ASR_PYTHON,
  args:['-I','-B',require.resolve('./speech.py'),'--worker'],
  // Never pass server credentials or the rest of process.env to Python.
  env:{LANG:'C.UTF-8',PATH:'/usr/bin:/bin',ASR_MODEL_DIR:limits.ASR_MODEL_DIR,
   OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',MKL_NUM_THREADS:'1',NUMEXPR_NUM_THREADS:'1'}
 });
}

// Compatibility helper for standalone callers. The server owns its long-lived pool.
async function speech(input,limits=loadConfig()){
 const pool=createPool({...limits,ASR_WORKERS:1});
 try{return await pool.transcribe(input)}finally{pool.close()}
}
module.exports={createPool,speech};
