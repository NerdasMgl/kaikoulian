let voiceDb=null, micSession=null, voiceEpoch=0, voiceTicket=0, voiceObjectURL=null;
const voiceJobs=new Map();
function openVoiceDb(){
  if(voiceDb)return voiceDb;
  voiceDb=new Promise((resolve,reject)=>{
    const req=indexedDB.open('kaikoulian.review-notebook.voice',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('opinions');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  }).catch(err=>{voiceDb=null;throw err;});
  return voiceDb;
}
async function voiceStore(mode,work){
  const db=await openVoiceDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('opinions',mode),req=work(tx.objectStore('opinions'));
    tx.oncomplete=()=>resolve(req.result);
    tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });
}
function currentOpinion(key){return question&&sample&&opinionKey()===key;}
function voiceMessage(key,message){
  if(currentOpinion(key)){
    const status=document.getElementById('voice-status');
    if(status)status.textContent=message;
  }
}
function releaseVoiceURL(){
  if(voiceObjectURL)URL.revokeObjectURL(voiceObjectURL);
  voiceObjectURL=null;
}
function endCapture(){
  if(micSession?.recorder?.state==='recording')micSession.recorder.stop();
}
function leaveOpinions(){
  endCapture();voiceTicket++;releaseVoiceURL();clearArchiveAudio();revisionFocus=null;
  document.querySelector('.proposal-dialog[open]')?.close();
}
async function clearAllVoice(){
  voiceEpoch++;endCapture();
  try{await voiceStore('readwrite',store=>store.clear());}
  catch{showToast('浏览器未能清除本机的点评录音');}
}
function syncVoiceButton(key){
  if(!currentOpinion(key))return;
  const btn=document.getElementById('voice-start');if(!btn)return;
  const recording=micSession?.key===key&&micSession.recorder?.state==='recording';
  btn.disabled=!!voiceJobs.get(key)||!!micSession&&!recording;
  btn.setAttribute('aria-pressed',String(recording));
  btn.innerHTML=icon('mic')+(recording?'结束并转文字':'录音转文字');
}
function drawVoiceClip(key,take){
  if(!currentOpinion(key))return;
  const box=document.getElementById('voice-clip');
  if(!box)return;
  releaseVoiceURL();box.replaceChildren();if(!take)return;
  voiceObjectURL=URL.createObjectURL(take.blob);
  box.innerHTML=`<audio preload="metadata" controls aria-label="我的点评原声"></audio><div><button type="button" data-retry>重试转写</button><button type="button" data-discard>删除这段录音</button></div>`;
  box.querySelector('audio').src=voiceObjectURL;
  const retry=box.querySelector('[data-retry]'),discard=box.querySelector('[data-discard]');
  retry.hidden=take.done||!!voiceJobs.get(key);
  retry.onclick=()=>transcribeVoice(key,take);
  discard.disabled=!!voiceJobs.get(key);
  discard.onclick=async()=>{
    try{await voiceStore('readwrite',store=>store.delete(key));drawVoiceClip(key,null);voiceMessage(key,'已删除这段录音。');}
    catch{voiceMessage(key,'删除失败，可以再试一次。');}
  };
}
async function mountVoice(key){
  const ticket=++voiceTicket;
  const btn=document.getElementById('voice-start');
  btn.onclick=()=>{if(micSession?.recorder?.state==='recording')endCapture();else beginVoice(key);};
  syncVoiceButton(key);
  if(voiceJobs.has(key))voiceMessage(key,'正在本机转写…');
  try{
    const take=await voiceStore('readonly',store=>store.get(key));
    if(ticket===voiceTicket&&currentOpinion(key))drawVoiceClip(key,take);
  }catch{voiceMessage(key,'这个浏览器无法保存录音，仍可直接填写意见。');}
}
async function beginVoice(key){
  if(micSession||voiceJobs.has(key))return;
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
    voiceMessage(key,'请在这台 Mac 的本地预览中打开麦克风，或直接填写意见。');return;
  }
  const session={key,epoch:voiceEpoch, ticket:voiceTicket,recorder:null};
  micSession=session;syncVoiceButton(key);voiceMessage(key,'请允许浏览器使用麦克风。');
  let stream=null;
  try{
    await openVoiceDb();
    stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(session.ticket!==voiceTicket||!currentOpinion(key)){stream.getTracks().forEach(t=>t.stop());micSession=null;if(question)syncVoiceButton(opinionKey());return;}
    const recorder=new MediaRecorder(stream),chunks=[];
    session.recorder=recorder;
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    recorder.onerror=()=>{voiceMessage(key,'录音中断，可以试听已录的部分。');endCapture();};
    recorder.onstop=async()=>{
      stream.getTracks().forEach(t=>t.stop());
      if(micSession===session)micSession=null;
      const blob=new Blob(chunks,{type:recorder.mimeType||chunks[0]?.type||'audio/mp4'});
      if(!blob.size||session.epoch!==voiceEpoch){syncVoiceButton(key);return;}
      const take={id:crypto.randomUUID(),blob,done:false};
      try{
        await voiceStore('readwrite',store=>store.put(take,key));
        if(session.epoch===voiceEpoch)await transcribeVoice(key,take);
      }catch{voiceMessage(key,'这段录音未能存入本机，请检查浏览器存储空间。');}
      finally{if(question)syncVoiceButton(opinionKey());}
    };
    audio.pause();main.querySelectorAll('audio').forEach(a=>a.pause());
    recorder.start();syncVoiceButton(key);
    voiceMessage(key,'正在录音，再点一次结束。');
  }catch(e){
    stream?.getTracks().forEach(t=>t.stop());if(micSession===session)micSession=null;
    voiceMessage(key,e.name==='NotAllowedError'?'麦克风权限未开启。可点浏览器地址栏的权限图标，允许麦克风后再试。':'麦克风暂时不可用，可以直接填写意见。');
    if(question)syncVoiceButton(opinionKey());
  }
}
async function transcribeVoice(key,take){
  if(voiceJobs.has(key))return;
  const epoch=voiceEpoch;voiceJobs.set(key,take.id);
  syncVoiceButton(key);drawVoiceClip(key,take);voiceMessage(key,'录音已存好，正在本机转写…');
  try{
    const response=await fetch(new URL('transcribe', location.href),{method:'POST',headers:{'Content-Type':take.blob.type||'application/octet-stream'},body:take.blob});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!result.text)throw new Error(result.error||'暂时无法转写，可以重试。');
    if(epoch!==voiceEpoch)return;
    const draft=state.drafts[key]??state.notes[key]??'';
    const next=[draft.trimEnd(),result.text.trim()].filter(Boolean).join('\n');
    state.drafts[key]=next;save();
    if(currentOpinion(key)&&document.getElementById('opinion')){
      document.getElementById('opinion').value=next;
      document.getElementById('opinion-status').textContent='本机草稿';
    }
    take.done=true;
    await voiceStore('readwrite',store=>store.put(take,key));
    voiceMessage(key,'转写完成，核对后可保存意见。');
  }catch(e){
    voiceMessage(key,`原声已保留。${e.message==='Failed to fetch'?'本机转写暂时不可用，可以重试。':e.message}`);
  }finally{
    voiceJobs.delete(key);if(epoch===voiceEpoch){drawVoiceClip(key,take);syncVoiceButton(key);}
  }
}
