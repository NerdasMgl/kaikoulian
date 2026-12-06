import {ApiError,LearnerAPI,type Session,type CaptureEvent} from '../../contracts/src/client';
export type Reason='submit'|'timeout'|'interrupt'|'cancel';
export interface Draft {sessionId:string;scope:string;deviceId:string;phase:'capturing'|'finished'|'interrupted';requestId:string;finishId:string;reason:Reason;contentType:string;positionMs:number;uploadId?:string;putDone?:boolean;fileRef?:string;finishedAt?:number;audioHash?:string;deviceAsr?:boolean}
export interface CapturePort {
  prepare():Promise<void>; start(draft:Draft,interrupted:()=>void):Promise<void>; position():number;
  stop(draft:Draft):Promise<void>; dispose():void;
}
export interface PreparedTranscription {audioHash:string;result:Promise<unknown>}
export interface DraftStore {
  save(draft:Draft):Promise<void>; list():Promise<Draft[]>; bytes(draft:Draft):Promise<number>;
  upload(draft:Draft,url:string,headers:Record<string,string>):Promise<void>; remove(draft:Draft):Promise<void>;
  prepareTranscription?(draft:Draft,api:LearnerAPI):Promise<PreparedTranscription|undefined>;
}
export interface Receipt {id:string;status:string;receipt?:unknown;error?:string}
export type UploadProgress='starting'|'uploading'|'device_transcribing'|'validating'|'accepted'|'interrupted'|'empty';
export class CaptureSession {
  current=0; recording=false; answering=false; closed=false; busy=false;
  constructor(readonly api:LearnerAPI,readonly session:Session,readonly draft:Draft,readonly store:DraftStore,readonly recorder:CapturePort,readonly uid:()=>string,readonly onChange:()=>void){}
  async event(type:CaptureEvent,itemId?:string,positionMs=this.recorder.position()){
    return this.api.post('/sessions/'+this.session.id+'/events',{requestId:this.uid(),type,itemId,positionMs:Math.max(0,Math.round(positionMs))});
  }
  private starting?:Promise<void>;
  async respond(){
    if(this.busy||this.closed||this.answering)return;
    if(this.remaining()<=0){await this.end('timeout');return}
    this.busy=true;this.onChange();
    try{
      if(!this.recording){
        this.starting=this.recorder.start(this.draft,()=>{void this.end('interrupt').catch(()=>{})});
        await this.starting; this.recording=true;if(this.closed)return;
        await this.event('recording_ready',undefined,0);
      }
      if(this.closed)return;
      await this.event('answer_start',this.session.items[this.current].id); if(!this.closed)this.answering=true;
    }catch(e){await this.end('interrupt').catch(()=>{});throw e}
    finally{this.busy=false;this.onChange()}
  }
  async next(){
    if(this.busy||this.closed||!this.answering)return;
    if(this.remaining()<=0){await this.end('timeout');return}
    if(this.current===this.session.items.length-1){await this.end('submit');return}
    this.busy=true;this.onChange();const mark=this.recorder.position();
    try{await this.event('answer_end',this.session.items[this.current].id,mark); this.answering=false;if(this.closed)return;this.current++;
      if(this.session.thinking==='concentrated'){await this.event('answer_start',this.session.items[this.current].id,mark);this.answering=true}
    }catch(e){await this.end('interrupt').catch(()=>{});throw e}
    finally{this.busy=false;this.onChange()}
  }
  remaining(){return Math.max(0,Date.parse(this.session.deadlineAt)-this.api.now())}
  private ending?:Promise<void>;
  end(reason:Reason):Promise<void>{return this.ending??=this.finalize(reason)}
  private async finalize(reason:Reason){
    this.closed=true;this.draft.positionMs=Math.max(0,Math.round(this.recorder.position()));this.draft.reason=reason;this.onChange();
    if(this.starting)await this.starting.catch(()=>{});
    if(this.recording||this.starting){try{await this.recorder.stop(this.draft)}catch{reason='interrupt';this.draft.reason=reason}}
    this.recorder.dispose(); this.draft.phase=reason==='interrupt'?'interrupted':'finished';this.draft.finishedAt=Date.now();
    await this.store.save(this.draft);
    if(this.answering){await this.event('answer_end',this.session.items[this.current].id,this.draft.positionMs).catch(()=>{});this.answering=false}
    // The finish endpoint additionally closes the last answer at positionMs. Persist local media first.
    try{await this.api.post('/sessions/'+this.session.id+'/finish',{requestId:this.draft.finishId,reason,positionMs:this.draft.positionMs})}finally{this.onChange()}
  }
}
export function newDraft(session:Session,scope:string,uid:()=>string,contentType:string):Draft{return {scope,sessionId:session.id,deviceId:session.deviceId,phase:'capturing',requestId:uid(),finishId:uid(),reason:'interrupt',contentType,positionMs:0}}
export async function recoverDraft(d:Draft,store:DraftStore,api:LearnerAPI,onProgress:(phase:UploadProgress)=>void):Promise<string>{
  if(d.phase==='capturing'){d.phase='interrupted';d.reason='interrupt';await store.save(d)}
  try {await api.post('/sessions/'+d.sessionId+'/finish',{requestId:d.finishId,reason:d.reason,positionMs:d.positionMs})}
  catch(e){
    if(!(e instanceof ApiError)||e.status!==409)throw e;
    const state=await api.get<Session>('/sessions/'+d.sessionId);
    if(!(d.reason==='interrupt'&&state.state==='interrupted'||d.reason==='cancel'&&state.state==='cancelled'||state.state==='incomplete'&&d.positionMs===0))throw e;
  }
  const size=await store.bytes(d);
  if(!size){onProgress(d.reason==='interrupt'?'interrupted':'empty');await store.remove(d);return 'empty'}
  onProgress('starting');
  let receipt:Receipt|undefined=d.uploadId?await api.get<Receipt>('/uploads/'+d.uploadId):undefined;
  if(receipt?.status==='accepted'){await store.remove(d);onProgress('accepted');return 'accepted'}
  if(receipt?.status==='invalid')throw new Error(receipt.error||'录音校验失败。本机保留了原件。');
  const prepared=(!d.uploadId||d.deviceAsr) && ['submit','timeout'].includes(d.reason)
    ? await store.prepareTranscription?.(d,api).catch(()=>undefined)
    : undefined;
  if(prepared&&!d.audioHash){
    d.audioHash=prepared.audioHash;d.deviceAsr=true;
    await store.save(d);
  }
  if(!d.putDone&&receipt?.status!=='uploaded_unverified'){
    const auth=await api.post<{id:string;putUrl:string;headers?:Record<string,string>;status:string}>('/sessions/'+d.sessionId+'/uploads',{requestId:d.requestId,byteLength:size,contentType:d.contentType,sha256:d.audioHash,deviceAsr:d.deviceAsr});
    d.uploadId=auth.id;await store.save(d);
    if(auth.status!=='accepted'&&auth.status!=='uploaded_unverified'){
      onProgress('uploading');await store.upload(d,api.url(auth.putUrl),auth.headers||{});
    }
    d.putDone=true;await store.save(d);
  }
  if(!d.uploadId)throw new Error('缺少这份录音的上传编号。');
  if(prepared)onProgress('device_transcribing');
  const deviceTranscript=prepared?.audioHash===d.audioHash?await prepared?.result:undefined;
  receipt=await api.post<Receipt>('/uploads/'+d.uploadId+'/confirm',d.deviceAsr?{deviceAsrFinished:true,deviceTranscript}:{});
  if(receipt.status==='accepted'){await store.remove(d);onProgress('accepted');return 'accepted'}
  if(receipt.status==='invalid')throw new Error(receipt.error||'录音校验未通过。');
  onProgress('validating');return 'validating';
}
export function readableError(e:unknown){return e instanceof ApiError?e.message:e instanceof Error?e.message:'操作未完成，请重试。'}
