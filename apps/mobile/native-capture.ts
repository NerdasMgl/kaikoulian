import {Directory,File,Paths} from 'expo-file-system';
import {fetch as expoFetch} from 'expo/fetch';
import {requireNativeModule} from 'expo';
import {AudioModule,RecordingPresets,setAudioModeAsync,type AudioRecorder} from 'expo-audio';
import {Platform} from 'react-native';
import {digest, CryptoDigestAlgorithm} from 'expo-crypto';
import type {LearnerAPI,Session} from '../../packages/contracts/src/client';
import {answerIntervals,recordingLimit,type RecordingInterval} from '../../packages/domain/src/recording-intervals';
import type {CapturePort,Draft,DraftStore,PreparedTranscription} from '../../packages/domain/src/recorder';

const native=()=>requireNativeModule('ProtectedRecording');
interface DeviceSpeech {
  prewarmSpeech?:()=>Promise<void>;
  transcribeSpeech?:(uri:string,intervals:RecordingInterval[])=>Promise<unknown>;
}

export async function warmDeviceSpeech(){
  try{await (native() as DeviceSpeech).prewarmSpeech?.()}catch{}
}

function speechResult(work:Promise<unknown>):Promise<unknown>{
  return new Promise(resolve=>{
    const timeout=setTimeout(()=>resolve(undefined),35000);
    work.then(value=>{
      resolve(JSON.stringify(value)?.length<=19000?value:undefined);
    }).catch(()=>resolve(undefined)).finally(()=>clearTimeout(timeout));
  });
}

export class DeviceDrafts implements DraftStore {
  private dir:Directory;
  constructor(readonly scope:string,envKey:string,readonly accountId:string,readonly token:()=>string|null,readonly apiOrigin:string){
    this.dir=new Directory(Paths.document,'meeting',envKey,accountId);this.dir.create({intermediates:true,idempotent:true});
  }
  private assert(d:Draft){if(d.scope!==this.scope||!/^[a-f0-9-]{36}$/i.test(d.sessionId))throw Error('此录音不属于当前账号或环境。')}
  file(d:Draft){this.assert(d);return new File(this.dir,d.sessionId+'.m4a')}
  async save(d:Draft){this.assert(d);const target=new File(this.dir,d.sessionId+'.json'),temp=new File(this.dir,d.sessionId+'.tmp');
    temp.write(JSON.stringify(d));if(target.exists){const prev=new File(this.dir,d.sessionId+'.previous');if(prev.exists)prev.delete();target.move(prev)}
    temp.move(new File(this.dir,d.sessionId+'.json'));
  }
  async list(){const names=this.dir.list().filter((f):f is File=>f instanceof File&&/\.(json|previous|tmp)$/.test(f.name));const map=new Map<string,Draft>();
    for(const f of names.sort((a,b)=>{const rank=(n:string)=>n.endsWith('.json')?0:n.endsWith('.tmp')?1:2;return rank(a.name)-rank(b.name)})){try{const d=JSON.parse(f.textSync()) as Draft;this.assert(d);if(!map.has(d.sessionId))map.set(d.sessionId,d)}catch{}}
    return [...map.values()];}
  async bytes(d:Draft){const f=this.file(d);if(f.exists)return f.size;if(d.fileRef&&this.safeTemp(d.fileRef)){const source=new File(d.fileRef);if(source.exists){source.copy(f);return f.size}}return 0}
  async prepareTranscription(d:Draft,api:LearnerAPI):Promise<PreparedTranscription|undefined>{
    const module=native() as DeviceSpeech;
    if(!module.transcribeSpeech)return;
    const file=this.file(d);
    const selection=api.get<Session>('/sessions/'+d.sessionId).then(session=>{
      if(!session.recordingAt||!session.stoppedAt)return [];
      const limit=recordingLimit(d.positionMs,Date.parse(session.recordingAt),Date.parse(session.stoppedAt),Date.parse(session.deadlineAt));
      return answerIntervals(session.boundaries??[],limit);
    });
    const result=speechResult(selection.then(intervals=>intervals.length?module.transcribeSpeech!(file.uri,intervals):undefined));
    const bytes=await digest(CryptoDigestAlgorithm.SHA256,await file.bytes());
    const audioHash=Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,'0')).join('');
    return {audioHash,result};
  }
  private safeTemp(uri:string){return uri.startsWith(Paths.cache.uri.replace(/\/$/,'')+'/Audio/')}
  async upload(d:Draft,url:string,headers:Record<string,string>){const own=new URL(url).origin===new URL(this.apiOrigin).origin;const token=this.token();
    const response=await expoFetch(url,{method:'PUT',headers:{...headers,...(own&&token?{Authorization:'Bearer '+token}:{})},body:this.file(d)});if(!response.ok)throw Error('原音传送失败，本机保留材料。')}
  async remove(d:Draft){this.assert(d);const f=this.file(d);if(f.exists)f.delete();for(const ext of ['json','previous','tmp']){const info=new File(this.dir,d.sessionId+'.'+ext);if(info.exists)info.delete()}
    if(d.fileRef&&this.safeTemp(d.fileRef)){const tmp=new File(d.fileRef);if(tmp.exists)tmp.delete()}}
}
export class DeviceRecorder implements CapturePort {
  active=false;stopping=false;timer?:ReturnType<typeof setInterval>;max=0;interruptListener?:{remove():void};statusListener?:{remove():void};
  constructor(readonly store:DeviceDrafts,readonly nativeRecorder:AudioRecorder){}
  async prepare(){const perm=await AudioModule.requestRecordingPermissionsAsync();if(!perm.granted)throw Error('请允许麦克风权限，再进入练习。');await setAudioModeAsync({allowsRecording:true,playsInSilentMode:true,shouldPlayInBackground:false,interruptionMode:'doNotMix'});await this.nativeRecorder.prepareToRecordAsync(RecordingPresets.HIGH_QUALITY)}
  async start(d:Draft,onInterrupt:()=>void){
    const r=this.nativeRecorder;r.record();let status=r.getStatus();
    for(let i=0;i<25&&!status.isRecording;i++){await new Promise(resolve=>setTimeout(resolve,50));status=r.getStatus()}
    if(!status.isRecording||!r.uri)throw Error('系统没有确认开始录音。');
    this.active=true;d.fileRef=r.uri;await this.store.save(d);
    try {await native().protect(r.uri,this.store.file(d).uri)}
    catch {await r.stop();throw Error('无法在受保护目录保存录音。请检查可用空间后重试。')}
    this.statusListener=r.addListener('recordingStatusUpdate',s=>{if(!this.stopping&&(s.hasError||s.isFinished))onInterrupt()});
    if(Platform.OS==='ios')this.interruptListener=native().addListener('captureInterrupted',()=>{if(!this.stopping)onInterrupt()});
    this.timer=setInterval(()=>{if(this.stopping||!this.active)return;const s=r.getStatus();this.max=Math.max(this.max,s.durationMillis||0);if(!s.isRecording||s.mediaServicesDidReset)onInterrupt()},300);
  }
  position(){if(!this.active)return this.max;try{return Math.max(this.max,this.nativeRecorder.getStatus().durationMillis||0)}catch{return this.max}}
  async stop(d:Draft){this.stopping=true;this.max=this.position();if(this.active)await this.nativeRecorder.stop();this.active=false;
    if(d.fileRef&&!this.store.file(d).exists){const source=new File(d.fileRef);if(source.exists)source.copy(this.store.file(d))}
  }
  dispose(){this.stopping=true;if(this.timer)clearInterval(this.timer);this.interruptListener?.remove();this.statusListener?.remove();try{if(this.nativeRecorder.getStatus().isRecording)void this.nativeRecorder.stop().catch(()=>{})}catch{}void setAudioModeAsync({allowsRecording:false}).catch(()=>{})}
}
