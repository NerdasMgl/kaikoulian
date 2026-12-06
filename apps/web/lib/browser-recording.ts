import {type CapturePort,type Draft,type DraftStore} from '../../../packages/domain/src/recorder';

let opening: Promise<IDBDatabase>|undefined;
const db=()=>opening??=new Promise<IDBDatabase>((resolve,reject)=>{
  const req=indexedDB.open('kaikoulian-meeting-recorder',1);
  req.onupgradeneeded=()=>{req.result.createObjectStore('drafts',{keyPath:['scope','sessionId']});req.result.createObjectStore('chunks',{keyPath:['scope','sessionId','sequence']})};
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>{opening=undefined;reject(req.error)};
});
async function write(store:string,operation:(s:IDBObjectStore)=>void){const d=await db();return new Promise<void>((resolve,reject)=>{const t=d.transaction(store,'readwrite');operation(t.objectStore(store));t.oncomplete=()=>resolve();t.onerror=t.onabort=()=>reject(t.error||Error('录音暂存失败'))})}
async function all<T>(store:string,range:IDBKeyRange):Promise<T[]>{const d=await db();return new Promise((resolve,reject)=>{const req=d.transaction(store).objectStore(store).getAll(range);req.onsuccess=()=>resolve(req.result as T[]);req.onerror=()=>reject(req.error)})}
const partsRange=(d:Draft)=>IDBKeyRange.bound([d.scope,d.sessionId,0],[d.scope,d.sessionId,Number.MAX_SAFE_INTEGER]);
export class BrowserDrafts implements DraftStore {
  constructor(readonly scope:string){}
  save(d:Draft){if(d.scope!==this.scope)throw Error('当前账号无法读取这份录音');return write('drafts',s=>s.put({...d}))}
  list(){return all<Draft>('drafts',IDBKeyRange.bound([this.scope,''],[this.scope,'\uffff']))}
  append(d:Draft,sequence:number,blob:Blob){return write('chunks',s=>s.put({scope:d.scope,sessionId:d.sessionId,sequence,blob}))}
  async blob(d:Draft){if(d.scope!==this.scope)throw Error('录音归属不匹配');return new Blob((await all<{blob:Blob}>('chunks',partsRange(d))).map(p=>p.blob),{type:d.contentType})}
  async bytes(d:Draft){return (await this.blob(d)).size}
  async upload(d:Draft,target:string,headers:Record<string,string>){const r=await fetch(target,{method:'PUT',headers,credentials:new URL(target,location.origin).origin===location.origin?'same-origin':'omit',body:await this.blob(d)});if(!r.ok)throw Error('录音传送失败，本机保留原件，可重试。')}
  async remove(d:Draft){if(d.scope!==this.scope)throw Error('录音归属不匹配');const database=await db();await new Promise<void>((ok,no)=>{const t=database.transaction(['drafts','chunks'],'readwrite');t.objectStore('drafts').delete([d.scope,d.sessionId]);t.objectStore('chunks').delete(partsRange(d));t.oncomplete=()=>ok();t.onerror=t.onabort=()=>no(t.error)})}
}
export class BrowserRecorder implements CapturePort {
  stream?:MediaStream; media?:MediaRecorder; mime='audio/webm';started=0;ended?:number;closing=false; private pending:Promise<void>=Promise.resolve(); private persistenceError?:unknown; private unlock?:()=>void;
  constructor(readonly storage:BrowserDrafts){}
  async prepare(){
    if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined')throw Error('请用 HTTPS 或本机安全入口，允许浏览器使用麦克风。');
    if(navigator.locks){let got!:(yes:boolean)=>void;const locked=new Promise<boolean>(r=>got=r);
      void navigator.locks.request('kkl-capture-'+this.storage.scope,{ifAvailable:true},async lock=>{got(!!lock);if(lock)await new Promise<void>(r=>this.unlock=r)});if(!await locked)throw Error('另一个标签页正在练习，请回到该页面。')}
    try{this.stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true},video:false});
      const type=['audio/webm;codecs=opus','audio/mp4','audio/webm'].find(t=>MediaRecorder.isTypeSupported(t));this.media=new MediaRecorder(this.stream,type?{mimeType:type,audioBitsPerSecond:64000}:undefined);
      this.mime=this.media.mimeType||type||'application/octet-stream';
    }catch(e){this.dispose();throw e}
  }
  async start(draft:Draft,onInterrupt:()=>void){
    const m=this.media;if(!m)throw Error('麦克风未就绪。');let sequence=0;
    m.ondataavailable=event=>{if(!event.data.size)return;const index=sequence++;this.pending=this.pending.then(()=>this.storage.append(draft,index,event.data)).catch(e=>{this.persistenceError=e;if(!this.closing)onInterrupt()})};
    m.onerror=()=>{if(!this.closing)onInterrupt()};if(this.stream)for(const track of this.stream.getAudioTracks())track.onended=()=>{if(!this.closing)onInterrupt()};
    await new Promise<void>((ok,no)=>{
      const timeout=setTimeout(()=>no(Error('浏览器未确认麦克风开始录音。')),3500);
      m.onstart=()=>{clearTimeout(timeout);this.started=performance.now();m.onerror=()=>{if(!this.closing)onInterrupt()};ok()};
      m.onerror=()=>{clearTimeout(timeout);no(Error('浏览器启动录音失败。'))};
      try{m.start(500)}catch(e){clearTimeout(timeout);no(e)}
    });
    if(m.state!=='recording')throw Error('浏览器没有确认开始录音。');
  }
  position(){return this.started?Math.max(0,Math.round((this.ended??performance.now())-this.started)):0}
  async stop(){this.closing=true;this.ended=performance.now();if(this.media&&this.media.state!=='inactive'){const m=this.media;await new Promise<void>((ok,no)=>{m.onstop=()=>ok();try{m.stop()}catch(e){no(e)}})}
    await this.pending;if(this.persistenceError)throw this.persistenceError;}
  dispose(){this.closing=true;this.stream?.getTracks().forEach(t=>t.stop());this.unlock?.();this.unlock=undefined}
}
export async function unlessOtherTabCapturing(scope:string,fn:()=>Promise<void>){if(!navigator.locks)return fn();await navigator.locks.request('kkl-capture-'+scope,{ifAvailable:true},async lock=>{if(lock)await fn()})}
