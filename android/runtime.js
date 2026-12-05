function configurePractice(state){
  'use strict';
  if(Array.isArray(state.questions)) window.practiceCatalog=state.questions;
  if(state.scope) window.practiceCloud={scope:state.scope,baseURL:state.baseURL};
  const nativeFetch=window.fetch.bind(window);
  window.fetch=function(url,init={}){
    if(typeof url==='string' && (/^\/api\/app\/(?:practices(?:\/[\w-]+\/(?:review|direct-review))?|feedback)$/.test(url)||url==='/api/transcribe')){
      const headers=new Headers(init.headers);
      if(state.token) headers.set('Authorization','Bearer '+state.token);
      return nativeFetch(state.baseURL+(url==='/api/transcribe'?'/api/app/transcribe':url),{...init,headers,redirect:'error'});
    }
    return nativeFetch(url,init);
  };
  window.kaikoulianIOS={headers:{},openSettings:()=>PracticeDevice.showSettings(),
    keepExamAwake:active=>PracticeDevice.setExamAwake(active),railHaptic:()=>{},
    exportFile:(blob,name)=>new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>{PracticeDevice.saveFile(name,reader.result.split(',')[1]);resolve();};
      reader.onerror=reject;reader.readAsDataURL(blob);
    })};
  const replies=new Map(), handles=new Map();
  const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
  function micCommand(action,take) {
    return new Promise((resolve,reject)=>{
      const id=key();
      replies.set(id,{resolve,reject});
      try { PracticeDevice.microphone(action,id,take); }
      catch (error) { replies.delete(id);reject(error); }
    });
  }
  window.practiceMicReply=(id,ok,value)=>{
    const job=replies.get(id);
    if (!job) return;
    replies.delete(id);
    if (ok) job.resolve(value); else job.reject(new Error(value));
  };
  window.practiceMicInterrupted=take=>handles.get(take)?.();
  window.practiceRecorder={
    authorize:()=>micCommand('permission',key()),
    create(onInterrupted) {
      const take=key();
      let stopped;
      const handle={state:'starting'};
      handles.set(take,onInterrupted);
      handle.ready=micCommand('start',take).then(()=>{
        if (handle.state==='starting') handle.state='recording';
      }).catch(error=>{handles.delete(take);handle.state='inactive';throw error;});
      handle.stop=()=>{
        if (stopped) return stopped;
        handle.state='inactive';
        handles.delete(take);
        stopped=handle.ready.then(async()=>{
          await micCommand('stop',take);
          const localURL=new URL('native-audio/'+take+'.m4a',location.href);
          async function readOriginal() {
            const response=await nativeFetch(localURL,{cache:'no-store'});
            if (!response.ok) throw new Error('未能读取本次录音。');
            const audio=await response.blob();
            if (!audio.size) throw new Error('本次录音为空。');
            return audio;
          }
          const audio=await readOriginal().catch(()=>readOriginal());
          // Once the original bytes are in memory, cache cleanup cannot invalidate them.
          micCommand('release',take).catch(()=>{});
          return audio;
        });
        return stopped;
      };
      return handle;
    }
  };
  addEventListener('DOMContentLoaded',()=>{
    const css=document.createElement('style');
    css.textContent='#desk,#footprint,#phone,#phone.er-landscape{width:100%;height:100%;border:0;border-radius:0;box-shadow:none;outline:0;transform:none;transition:none}#footprint{visibility:visible}#phone>.status-rail,#phone>.home-rail{display:none}#phone>#book-app{inset:0;width:100%;height:100%}#phone #practice-journal .pj-page.pr-recap{padding:0}';
    document.head.append(css);
  },{once:true});
}
