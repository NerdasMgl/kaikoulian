'use strict';
// Aliyun DashScope Paraformer-v2 ASR.
// Supports two temporary audio relay modes:
//   1. Custom private OSS bucket (PUT -> presigned GET -> immediate DELETE) when OSS_BUCKET is configured.
//   2. DashScope built-in private temporary upload (getPolicy -> multipart POST -> oss:// URI, 48h auto-expire) when OSS_BUCKET is omitted.
// Zero external dependencies (Node 22+). Never log or throw secrets, URLs, or transcripts.
const crypto=require('node:crypto'),fs=require('node:fs');
const {parseEnv}=require('node:util');

const MAX_AUDIO=45*1024*1024;
const MIME_EXT={
 'audio/webm':'webm',
 'audio/mp4':'mp4',
 'audio/x-m4a':'m4a',
 'audio/m4a':'m4a',
 'audio/ogg':'ogg',
 'audio/wav':'wav',
 'audio/x-wav':'wav'
};
const failure=code=>Object.assign(new Error('语音处理失败'),{code});
const delay=(ms,signal)=>new Promise((resolve,reject)=>{
 if(signal?.aborted)return reject(failure('ASR_ABORTED'));
 const timer=setTimeout(()=>{signal?.removeEventListener('abort',onAbort);resolve()},ms);
 const onAbort=()=>{clearTimeout(timer);reject(failure('ASR_ABORTED'))};
 signal?.addEventListener('abort',onAbort,{once:true});
});

function validHost(host,allowLocal=false){
 if(typeof host!=='string'||!host||host.length>253||!/^[a-z0-9.-]+$/i.test(host))return false;
 if(allowLocal&&(host==='127.0.0.1'||host==='localhost'))return true;
 return host.endsWith('.aliyuncs.com');
}

function validateDashScopeConfig(raw,options={}){
 const allowLocal=options.allowLocalForTest===true;
 const pick=k=>typeof raw[k]==='string'?raw[k].trim():'';
 const apiKey=pick('DASHSCOPE_API_KEY');
 const workspace=pick('DASHSCOPE_WORKSPACE');
 const baseUrl=pick('DASHSCOPE_BASE_URL')||(workspace?`https://${workspace}.cn-beijing.maas.aliyuncs.com`:'https://dashscope.aliyuncs.com');
 const region=pick('OSS_REGION')||'cn-shanghai';
 const bucket=pick('OSS_BUCKET');
 const uploadEndpoint=pick('OSS_UPLOAD_ENDPOINT')||pick('OSS_ENDPOINT')||`oss-${region}.aliyuncs.com`;
 const signEndpoint=pick('OSS_SIGN_ENDPOINT')||`oss-${region}.aliyuncs.com`;
 const accessKeyId=pick('OSS_ACCESS_KEY_ID');
 const accessKeySecret=pick('OSS_ACCESS_KEY_SECRET');
 const prefix=(pick('OSS_PREFIX')||'kkl-tmp/').replace(/^\/+/,'');
 const ttl=Number(raw.OSS_URL_TTL_SECONDS===undefined?600:raw.OSS_URL_TTL_SECONDS);
 const pollMs=Number(raw.ASR_POLL_INTERVAL_MS===undefined?400:raw.ASR_POLL_INTERVAL_MS);
 const langRaw=pick('ASR_LANGUAGE_HINTS')||'zh,en';
 const languageHints=langRaw.split(',').map(s=>s.trim()).filter(Boolean);

 if(!apiKey||/\s/.test(apiKey))throw failure('ASR_CONFIG');
 if(workspace&&!/^[a-z0-9_-]{3,64}$/i.test(workspace))throw failure('ASR_CONFIG');
 let base;
 try{base=new URL(baseUrl)}catch{throw failure('ASR_CONFIG')}
 const baseOk=(base.protocol==='https:'&&validHost(base.hostname,false))||
  (allowLocal&&base.protocol==='http:'&&validHost(base.hostname,true));
 if(!baseOk||base.username||base.password||base.search||base.hash)throw failure('ASR_CONFIG');
 if(!Number.isInteger(pollMs)||pollMs<100||pollMs>5000)throw failure('ASR_CONFIG');
 if(!languageHints.length||languageHints.length>8||languageHints.some(x=>!/^[a-z]{2,8}$/i.test(x)))throw failure('ASR_CONFIG');

 const useCustomOss=Boolean(bucket);
 let uploadTarget=null,signTarget=null;
 if(useCustomOss){
  if(!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))throw failure('ASR_CONFIG');
  if(!/^[a-z0-9-]+$/.test(region))throw failure('ASR_CONFIG');
  if(!accessKeyId||/\s/.test(accessKeyId)||!accessKeySecret||/\s/.test(accessKeySecret))throw failure('ASR_CONFIG');
  if(prefix&&!/^[a-zA-Z0-9/_-]{1,128}$/.test(prefix))throw failure('ASR_CONFIG');
  if(!Number.isInteger(ttl)||ttl<60||ttl>3600)throw failure('ASR_CONFIG');
  const parseEndpoint=ep=>{
   if(allowLocal&&/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(ep)){
    const u=new URL(ep);
    return {origin:u.origin,host:u.host,pathStyle:true};
   }
   const clean=ep.replace(/^https:\/\//i,'').replace(/\/+$/,'');
   if(!validHost(clean,false))throw failure('ASR_CONFIG');
   return {origin:`https://${bucket}.${clean}`,host:`${bucket}.${clean}`,pathStyle:false};
  };
  uploadTarget=parseEndpoint(uploadEndpoint);
  signTarget=parseEndpoint(signEndpoint);
 }

 return Object.freeze({
  apiKey,workspace,
  baseUrl:base.origin+base.pathname.replace(/\/+$/,''),
  useCustomOss,region,bucket,uploadTarget,signTarget,
  accessKeyId,accessKeySecret,
  prefix:prefix&&!prefix.endsWith('/')?prefix+'/':prefix,
  ttl,pollMs,languageHints,allowLocal
 });
}

function dashHeaders(cfg,extra={}){
 const headers={Authorization:`Bearer ${cfg.apiKey}`,...extra};
 if(cfg.workspace)headers['X-DashScope-WorkSpace']=cfg.workspace;
 return headers;
}

function ossSign(secret,stringToSign){
 return crypto.createHmac('sha1',secret).update(stringToSign,'utf8').digest('base64');
}

function ossObjectUrl(target,bucket,key){
 const encodedKey=key.split('/').map(encodeURIComponent).join('/');
 return target.pathStyle?`${target.origin}/${bucket}/${encodedKey}`:`${target.origin}/${encodedKey}`;
}

function ossPresignGet(cfg,key,nowMs=Date.now()){
 const expires=Math.floor(nowMs/1000)+cfg.ttl;
 const resource=`/${cfg.bucket}/${key}`;
 const sig=ossSign(cfg.accessKeySecret,`GET\n\n\n${expires}\n${resource}`);
 const base=ossObjectUrl(cfg.signTarget,cfg.bucket,key);
 return `${base}?OSSAccessKeyId=${encodeURIComponent(cfg.accessKeyId)}&Expires=${expires}&Signature=${encodeURIComponent(sig)}`;
}

async function putOssObject(cfg,key,data,contentType,signal,send){
 const md5=crypto.createHash('md5').update(data).digest('base64');
 const date=new Date().toUTCString();
 const resource=`/${cfg.bucket}/${key}`;
 const sig=ossSign(cfg.accessKeySecret,`PUT\n${md5}\n${contentType}\n${date}\n${resource}`);
 const url=ossObjectUrl(cfg.uploadTarget,cfg.bucket,key);
 let res;
 try{
  res=await send(url,{
   method:'PUT',
   redirect:'error',
   headers:{Date:date,'Content-MD5':md5,'Content-Type':contentType,Authorization:`OSS ${cfg.accessKeyId}:${sig}`},
   body:data,
   signal
  });
 }catch{
  if(signal?.aborted)throw failure('ASR_ABORTED');
  throw failure('ASR_UNAVAILABLE');
 }
 try{await res.body?.cancel()}catch{}
 if(!res.ok){
  if(res.status===429)throw failure('ASR_BUSY');
  if(res.status===408)throw failure('ASR_TIMEOUT');
  if(res.status>=500)throw failure('ASR_UNAVAILABLE');
  if(res.status===403||res.status===404)throw failure('ASR_CONFIG');
  throw failure('ASR_UNAVAILABLE');
 }
}

async function deleteOssObject(cfg,key,send){
 const date=new Date().toUTCString();
 const resource=`/${cfg.bucket}/${key}`;
 const sig=ossSign(cfg.accessKeySecret,`DELETE\n\n\n${date}\n${resource}`);
 const url=ossObjectUrl(cfg.uploadTarget,cfg.bucket,key);
 const ctrl=AbortSignal.timeout(10000);
 try{
  const res=await send(url,{
   method:'DELETE',
   redirect:'error',
   headers:{Date:date,Authorization:`OSS ${cfg.accessKeyId}:${sig}`},
   signal:ctrl
  });
  try{await res.body?.cancel()}catch{}
 }catch{
  // Best-effort cleanup; OSS lifecycle rule provides defense-in-depth.
 }
}

async function fetchDashScopePolicy(cfg,model,signal,send){
 let policyRes;
 try{
  policyRes=await send(`${cfg.baseUrl}/api/v1/uploads?action=getPolicy&model=${encodeURIComponent(model)}`,{
   method:'GET',
   redirect:'error',
   headers:dashHeaders(cfg,{'Content-Type':'application/json'}),
   signal
  });
 }catch{
  if(signal?.aborted)throw failure('ASR_ABORTED');
  throw failure('ASR_UNAVAILABLE');
 }
 if(!policyRes.ok){
  try{await policyRes.body?.cancel()}catch{}
  throw failure(mapHttpError(policyRes.status));
 }
 let policyBody;
 try{policyBody=await policyRes.json()}catch{throw failure('ASR_RECOGNIZE')}
 const d=policyBody?.data;
 if(!d||typeof d.upload_host!=='string'||typeof d.upload_dir!=='string'||typeof d.oss_access_key_id!=='string'||typeof d.policy!=='string'||typeof d.signature!=='string'){
  throw failure('ASR_RECOGNIZE');
 }
 let hostUrl;
 try{hostUrl=new URL(d.upload_host)}catch{throw failure('ASR_RECOGNIZE')}
 const hostOk=(hostUrl.protocol==='https:'&&validHost(hostUrl.hostname,false))||
  (cfg.allowLocal&&hostUrl.protocol==='http:'&&validHost(hostUrl.hostname,true));
 if(!hostOk)throw failure('ASR_RECOGNIZE');
 const ttlSec=Number(d.expire_in_seconds);
 const cacheMs=Number.isFinite(ttlSec)&&ttlSec>20?Math.min(300000,(ttlSec-15)*1000):0;
 return {data:d,hostUrl:hostUrl.href,expiresAt:Date.now()+cacheMs};
}

async function getDashScopePolicy(cfg,model,policyCache,forceRefresh,signal,send){
 const cacheKey=`${cfg.baseUrl}|${cfg.workspace}|${model}`;
 if(!forceRefresh&&policyCache){
  const cached=policyCache.get(cacheKey);
  if(cached){
   if(cached.value&&cached.value.expiresAt>Date.now())return cached.value;
   if(cached.pending)return await cached.pending;
  }
 }
 if(policyCache)policyCache.delete(cacheKey);
 const pending=fetchDashScopePolicy(cfg,model,signal,send);
 if(policyCache){
  const slot={pending,value:null};
  policyCache.set(cacheKey,slot);
  pending.then(val=>{
   slot.pending=null;
   if(val.expiresAt>Date.now())slot.value=val;
   else if(policyCache.get(cacheKey)===slot)policyCache.delete(cacheKey);
  },()=>{
   if(policyCache.get(cacheKey)===slot)policyCache.delete(cacheKey);
  });
 }
 return await pending;
}

async function uploadDashScopeTemp(cfg,model,data,ext,contentType,signal,send,policyCache){
 for(let attempt=0;attempt<2;attempt++){
  const policy=await getDashScopePolicy(cfg,model,policyCache,attempt>0,signal,send);
  const d=policy.data;
  const fileName=`${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const objKey=`${d.upload_dir.replace(/\/+$/,'')}/${fileName}`;
  const form=new FormData();
  form.append('OSSAccessKeyId',d.oss_access_key_id);
  form.append('Signature',d.signature);
  form.append('policy',d.policy);
  if(d.x_oss_object_acl!==undefined)form.append('x-oss-object-acl',String(d.x_oss_object_acl));
  if(d.x_oss_forbid_overwrite!==undefined)form.append('x-oss-forbid-overwrite',String(d.x_oss_forbid_overwrite));
  form.append('key',objKey);
  form.append('success_action_status','200');
  form.append('file',new Blob([data],{type:contentType}),fileName);

  let upRes;
  try{
   upRes=await send(policy.hostUrl,{method:'POST',redirect:'error',body:form,signal});
  }catch{
   if(signal?.aborted)throw failure('ASR_ABORTED');
   throw failure('ASR_UNAVAILABLE');
  }
  try{await upRes.body?.cancel()}catch{}
  if(upRes.ok)return `oss://${objKey}`;
  // Cached policy might have expired early due to clock skew; refresh once on 403.
  if(upRes.status===403&&attempt===0&&policyCache)continue;
  throw failure(mapHttpError(upRes.status));
 }
}

function mapHttpError(status){
 if(status===429)return 'ASR_BUSY';
 if(status===408)return 'ASR_TIMEOUT';
 if(status>=500&&status<=599)return 'ASR_UNAVAILABLE';
 if(status===401||status===403)return 'ASR_CONFIG';
 return 'ASR_RECOGNIZE';
}

function hasContent(text){
 return /[\p{L}\p{N}]/u.test(text);
}

function roundMs(sec){
 return Math.round(sec*1000)/1000;
}

function splitLongText(text,left,right){
 const chunks=[];
 const total=text.length,step=2000;
 for(let i=0;i<total;i+=step){
  const part=text.slice(i,i+step).trim();
  if(!part||!hasContent(part))continue;
  const s=roundMs(left+(right-left)*(i/total));
  const e=roundMs(left+(right-left)*(Math.min(total,i+step)/total));
  if(e>s)chunks.push({start:s,end:e,text:part});
 }
 return chunks;
}

function extractSegments(transcription,start,end){
 const transcripts=Array.isArray(transcription?.transcripts)?transcription.transcripts:[];
 if(!transcripts.length)return [];
 const primary=transcripts.find(t=>t?.channel_id===0)||transcripts[0];
 const rawSentences=Array.isArray(primary?.sentences)?primary.sentences:[];
 const items=[];
 for(const sent of rawSentences){
  if(!sent||typeof sent.text!=='string')continue;
  const b=Number(sent.begin_time)/1000,e=Number(sent.end_time)/1000;
  if(!Number.isFinite(b)||!Number.isFinite(e)||e<=b)continue;
  if(e<=start||b>=end)continue;

  const straddles=(b<start||e>end);
  if(straddles&&Array.isArray(sent.words)&&sent.words.length){
   const kept=sent.words.filter(w=>{
    const wb=Number(w?.begin_time)/1000,we=Number(w?.end_time)/1000;
    if(!Number.isFinite(wb)||!Number.isFinite(we)||we<wb)return false;
    const mid=(wb+we)/2;
    return mid>=start&&mid<=end;
   });
   if(!kept.length)continue;
   const text=kept.map(w=>(typeof w.text==='string'?w.text:'')+(typeof w.punctuation==='string'?w.punctuation:'')).join('').trim();
   if(!text||!hasContent(text))continue;
   const left=Math.max(start,Number(kept[0].begin_time)/1000);
   const right=Math.min(end,Number(kept[kept.length-1].end_time)/1000);
   if(right>left)items.push({start:roundMs(left),end:roundMs(right),text});
   continue;
  }

  const mid=(b+e)/2;
  if(mid<start||mid>end)continue;
  const text=sent.text.trim();
  if(!text||!hasContent(text))continue;
  const left=Math.max(start,b),right=Math.min(end,e);
  if(right>left)items.push({start:roundMs(left),end:roundMs(right),text});
 }

 items.sort((a,b)=>a.start-b.start||a.end-b.end);
 const out=[];
 let last=start;
 for(const item of items){
  const left=Math.max(last,item.start);
  const right=Math.min(end,item.end);
  if(right<=left)continue;
  const pieces=item.text.length>2400?splitLongText(item.text,left,right):[{start:roundMs(left),end:roundMs(right),text:item.text}];
  for(const p of pieces){
   const s=Math.max(last,p.start),e=Math.min(end,p.end);
   if(e<=s)continue;
   out.push({id:out.length+1,start:roundMs(s),end:roundMs(e),text:p.text});
   last=s;
  }
 }
 return out;
}

async function runDashScopeTranscription({cfg,model,data,mime,timeoutMs,signal,send,policyCache}){
 const ext=MIME_EXT[mime];
 if(!ext)throw failure('ASR_INPUT');
 const contentType=mime==='audio/x-m4a'||mime==='audio/m4a'?'audio/mp4':mime==='audio/x-wav'?'audio/wav':mime;

 const timeout=AbortSignal.timeout(timeoutMs);
 const combined=signal?AbortSignal.any([timeout,signal]):timeout;
 const checkAbort=()=>{
  if(signal?.aborted)throw failure('ASR_ABORTED');
  if(timeout.aborted)throw failure('ASR_TIMEOUT');
 };

 let customKey=null,uploadedCustom=false;
 try{
  let fileUrl,extraHeaders={'Content-Type':'application/json','X-DashScope-Async':'enable'};
  if(cfg.useCustomOss){
   const day=new Date().toISOString().slice(0,10).replace(/-/g,'');
   customKey=`${cfg.prefix}${day}/${crypto.randomBytes(16).toString('hex')}.${ext}`;
   await putOssObject(cfg,customKey,data,contentType,combined,send);
   uploadedCustom=true;
   checkAbort();
   fileUrl=ossPresignGet(cfg,customKey);
  }else{
   fileUrl=await uploadDashScopeTemp(cfg,model,data,ext,contentType,combined,send,policyCache);
   checkAbort();
   extraHeaders['X-DashScope-OssResourceResolve']='enable';
  }

  let submitRes;
  try{
   submitRes=await send(`${cfg.baseUrl}/api/v1/services/audio/asr/transcription`,{
    method:'POST',
    redirect:'error',
    headers:dashHeaders(cfg,extraHeaders),
    body:JSON.stringify({
     model,
     input:{file_urls:[fileUrl]},
     parameters:{language_hints:cfg.languageHints,disfluency_removal_enabled:false}
    }),
    signal:combined
   });
  }catch{
   checkAbort();
   throw failure('ASR_UNAVAILABLE');
  }

  if(!submitRes.ok){
   try{await submitRes.body?.cancel()}catch{}
   throw failure(mapHttpError(submitRes.status));
  }
  let submitBody;
  try{submitBody=await submitRes.json()}catch{throw failure('ASR_RECOGNIZE')}
  const taskId=submitBody?.output?.task_id;
  if(typeof taskId!=='string'||!/^[a-zA-Z0-9._-]{4,128}$/.test(taskId))throw failure('ASR_RECOGNIZE');

  let pollDelay=cfg.pollMs;
  const pollStarted=Date.now();
  let transcriptionUrl=null;
  while(true){
   checkAbort();
   await delay(pollDelay,combined);
   checkAbort();
   let pollRes;
   try{
    pollRes=await send(`${cfg.baseUrl}/api/v1/tasks/${encodeURIComponent(taskId)}`,{
     method:'GET',
     redirect:'error',
     headers:dashHeaders(cfg),
     signal:combined
    });
   }catch{
    checkAbort();
    throw failure('ASR_UNAVAILABLE');
   }
   if(!pollRes.ok){
    try{await pollRes.body?.cancel()}catch{}
    throw failure(mapHttpError(pollRes.status));
   }
   let pollBody;
   try{pollBody=await pollRes.json()}catch{throw failure('ASR_RECOGNIZE')}
   const output=pollBody?.output;
   const status=output?.task_status;
   const first=Array.isArray(output?.results)?output.results[0]:null;
   const errCode=String(first?.code||output?.code||pollBody?.code||'');
   // Pure silence or unintelligible audio returns SUCCESS_WITH_NO_VALID_FRAGMENT -> treat as empty transcript.
   if(errCode==='SUCCESS_WITH_NO_VALID_FRAGMENT')return {transcripts:[]};

   if(status==='SUCCEEDED'){
    if(!first||first.subtask_status!=='SUCCEEDED'||typeof first.transcription_url!=='string'){
     if(/Throttling|RateLimit/i.test(errCode))throw failure('ASR_BUSY');
     throw failure('ASR_RECOGNIZE');
    }
    let resultUrl;
    try{resultUrl=new URL(first.transcription_url)}catch{throw failure('ASR_RECOGNIZE')}
    const urlOk=(resultUrl.protocol==='https:'&&validHost(resultUrl.hostname,false))||
     (cfg.allowLocal&&resultUrl.protocol==='http:'&&validHost(resultUrl.hostname,true));
    if(!urlOk)throw failure('ASR_RECOGNIZE');
    transcriptionUrl=resultUrl.href;
    break;
   }
   if(status==='FAILED'||status==='CANCELED'||status==='UNKNOWN'){
    if(/Throttling|RateLimit/i.test(errCode))throw failure('ASR_BUSY');
    throw failure('ASR_RECOGNIZE');
   }
   // Keep polling tight (cfg.pollMs, default 400ms) for the first 15s, then gently back off up to 1.5s.
   if(Date.now()-pollStarted>=15000)pollDelay=Math.min(1500,Math.round(pollDelay*1.25));
  }

  let fetchRes;
  try{
   fetchRes=await send(transcriptionUrl,{method:'GET',redirect:'error',signal:combined});
  }catch{
   checkAbort();
   throw failure('ASR_UNAVAILABLE');
  }
  if(!fetchRes.ok){
   try{await fetchRes.body?.cancel()}catch{}
   throw failure(mapHttpError(fetchRes.status));
  }
  try{return await fetchRes.json()}catch{throw failure('ASR_RECOGNIZE')}
 }finally{
  if(uploadedCustom&&customKey)await deleteOssObject(cfg,customKey,send);
 }
}

function createDashScopeAsrPool(limits,options={}){
 const workers=limits.ASR_WORKERS;
 const timeoutMs=limits.ASR_TIMEOUT_SECONDS*1000;
 const model=limits.ASR_MODEL||'paraformer-v2';
 const configFile=limits.ASR_CONFIG_FILE;
 const send=options.fetch||globalThis.fetch;

 let closed=false,active=0,onReady=null;
 let cachedMtime=-1,cachedCfg=options.config?validateDashScopeConfig(options.config,options):null;
 const inFlight=new Map();
 const policyCache=new Map();
 const controllers=new Set();

 function loadCfg(){
  if(options.config)return cachedCfg;
  let stat;
  try{stat=fs.statSync(configFile)}catch{throw failure('ASR_CONFIG')}
  if(cachedCfg&&stat.mtimeMs===cachedMtime)return cachedCfg;
  let parsed;
  try{parsed=parseEnv(fs.readFileSync(configFile,'utf8'))}catch{throw failure('ASR_CONFIG')}
  cachedCfg=validateDashScopeConfig(parsed,options);
  cachedMtime=stat.mtimeMs;
  return cachedCfg;
 }

 const available=()=>closed?0:Math.max(0,workers-active);

 async function transcribe({data,start,end,duration,mime,signal}){
  if(closed)throw failure('ASR_UNAVAILABLE');
  if(signal?.aborted)throw failure('ASR_ABORTED');
  if(!(data instanceof Uint8Array)||data.byteLength<128||data.byteLength>MAX_AUDIO||
     ![start,end,duration].every(Number.isFinite)||start<0||end<=start||end>duration+0.5||
     !MIME_EXT[mime]){
   throw failure('ASR_INPUT');
  }
  if(active>=workers)throw failure('ASR_BUSY');
  const cfg=loadCfg();
  active++;

  // Share one in-flight transcription across concurrent questions of the same mock recording.
  const digest=crypto.createHash('sha256').update(data).digest('hex');
  let entry=inFlight.get(digest);
  if(!entry){
   const sharedCtrl=new AbortController();
   controllers.add(sharedCtrl);
   entry={refs:0,ctrl:sharedCtrl,promise:null};
   entry.promise=runDashScopeTranscription({
    cfg,model,data,mime,timeoutMs,signal:sharedCtrl.signal,send,policyCache
   }).finally(()=>{
    inFlight.delete(digest);
    controllers.delete(sharedCtrl);
   });
   entry.promise.catch(()=>{});
   inFlight.set(digest,entry);
  }
  entry.refs++;

  let aborted=false;
  let onAbort;
  const waitAbort=new Promise((_,reject)=>{
   onAbort=()=>{
    aborted=true;
    if(--entry.refs<=0)entry.ctrl.abort();
    reject(failure('ASR_ABORTED'));
   };
   signal?.addEventListener('abort',onAbort,{once:true});
  });

  try{
   const transcription=await Promise.race([entry.promise,waitAbort]);
   if(signal?.aborted||closed)throw failure('ASR_ABORTED');
   return extractSegments(transcription,start,end);
  }finally{
   signal?.removeEventListener('abort',onAbort);
   if(!aborted)entry.refs--;
   active--;
   if(!closed&&active<workers)onReady?.();
  }
 }

 function close(){
  closed=true;
  onReady=null;
  for(const ctrl of controllers)ctrl.abort();
  controllers.clear();
  inFlight.clear();
  policyCache.clear();
 }

 function stats(){
  const mode=cachedCfg?.useCustomOss?'dashscope-oss':'dashscope-temp';
  return {mode,model,workers,ready:closed?0:workers,busy:active,starting:0,restarts:0};
 }

 return {transcribe,close,stats,available,onAvailable(cb){onReady=cb}};
}

module.exports={
 createDashScopeAsrPool,
 validateDashScopeConfig,
 ossSign,
 ossPresignGet,
 extractSegments
};
