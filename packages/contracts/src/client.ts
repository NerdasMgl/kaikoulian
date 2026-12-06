import type {RecordingBoundary} from '../../domain/src/recording-intervals';
/** Wire objects used by the two learner clients. Positions in text count Unicode code points. */
export type Mode = 'single' | 'mock';
export type Thinking = 'sequential' | 'concentrated';
export type Role = 'candidate'|'pm'|'cto'|'ops'|'teacher1'|'teacher2';
export interface Credits {available:number;reserved:number;consumed:number;entries?:Array<{id?:string;kind?:string;amount?:number;reason?:string;createdAt?:string;created_at?:string}>}
export interface Learner {id:string;username:string;nickname?:string|null;role:Role;simulated:boolean;credits:Credits}
export interface Question {id:string;title:string;body:string;category:string;source:unknown;status:string;version:number|string;attempts:number}
export interface Evidence {transcriptVersionId:string;start:number;end:number;quote:string;startMs?:number|null;endMs?:number|null;timing?:string}
export interface Finding {id:string;title:string;detail:string;why?:string;evidence:Evidence[];absenceBasis?:string}
export interface Patch {id:string;sourceStart:number;sourceEnd:number;sourceQuote:string;replacementText:string;reason:string;actionIds:string[]}
export interface Change {operation:'insert'|'delete'|'replace';originalRange:[number,number];revisedRange:[number,number];patchIds:string[]}
export interface Report {id:string;schemaVersion:string;overall:string;strengths:Finding[];gaps:Finding[];actions:{id:string;text:string;findingIds:string[]}[];rewrite:{sourceTranscriptVersionId:string;text:string;patches:Patch[];changes:Change[]};provenance?:unknown}
export interface Transcript {id:string;text:string;source:string;segments:{text:string;startMs:number;endMs:number}[]}
export interface Item {id:string;ordinal:number;questionId:string;snapshot:{title:string;body:string;category:string;source:unknown;version:number|string;rubric:unknown};attemptId?:string;status?:string;report?:Report;transcript?:Transcript}
export interface Session {id:string;mode:Mode;thinking:Thinking;state:string;startedAt:string;deadlineAt:string;uploadUntil:string;recordingAt?:string|null;stoppedAt?:string|null;boundaries?:RecordingBoundary[];deviceId:string;generation:number;ruleVersion:string;parentAttemptId?:string;items:Item[];events?:{stage?:string;type?:string;state?:string;status?:string;error?:string}[];summary?:{id:string;overview:string;findings:{kind:string;title:string;detail:string;common?:boolean;evidence:{attemptId:string;quote:string;reportId:string}[]}[];advice:string[];times:{itemId:string;attemptId:string;answerMs:number;thinkingMs?:number}[]}}
export type CaptureEvent = 'recording_ready'|'answer_start'|'answer_end'|'heartbeat';
export class ApiError extends Error { constructor(public status:number,message:string){super(message)} }
export type Method='GET'|'POST'|'PATCH'|'DELETE';
export class LearnerAPI {
  clockOffset=0;
  constructor(public origin:string,private getToken:()=>string|null=()=>null){}
  url(path:string){ return /^https?:\/\//i.test(path)?path:this.origin.replace(/\/$/,'')+(path.startsWith('/')?path:'/'+path); }
  async call<T>(path:string,method:Method='GET',body?:unknown,signal?:AbortSignal):Promise<T>{
    const token=this.getToken(); const response=await fetch(this.url('/api'+path),{method,cache:'no-store',credentials:token?'omit':'include',signal,
      headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    const serverTime=response.headers.get('date'); if(serverTime) this.clockOffset=Date.parse(serverTime)+500-Date.now();
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new ApiError(response.status,typeof data.message==='string'?data.message:typeof data.error==='string'?data.error:'服务暂时没有响应，请重试。');
    return data as T;
  }
  get<T>(path:string,signal?:AbortSignal){return this.call<T>(path,'GET',undefined,signal)}
  post<T>(path:string,data:unknown){return this.call<T>(path,'POST',data)}
  now(){return Date.now()+this.clockOffset}
}
export function sourceText(s:unknown):string { if(typeof s==='string')return s; if(s&&typeof s==='object'){const r=s as Record<string,unknown>;for(const key of ['label','source','statement','type','sourceType','status'])if(typeof r[key]==='string')return r[key] as string;}return '来源待核实';}
export const stateLabels:Record<string,string>={running:'练习中',awaiting_upload:'等待上传',submitted:'已交卷',processing:'处理中',received:'原音已收到',transcribing:'正在转写',device_asr:'本机转写',assessing:'正在点评',rewriting:'正在改写',validating:'正在核对',ready:'已完成',completed:'已完成',delivered:'已交付',incomplete:'未答齐',interrupted:'已中断',cancelled:'已取消',canceled:'已取消',receive_failed:'受理失败',retryable_failed:'处理可重试',final_failed:'技术处理失败',input_insufficient:'作答材料不足',queued:'排队中',waiting_for_reports:'等待逐题报告',accepted:'原音已受理',unanswered:'未作答',invalid:'原音校验失败',uploaded_unverified:'原文件已保存，待校验',upload_authorized:'等待上传'};
export const stageLabel=(s?:string)=>s?(stateLabels[s]||s):'尚无结果';
export const clock=(ms:number)=>{const n=Math.max(0,Math.ceil(ms/1000));return Math.floor(n/60).toString().padStart(2,'0')+':'+(n%60).toString().padStart(2,'0')};
export const shortDate=(s:string)=>new Date(s).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
export function textSlices(text:string,start:number,end:number){const c=Array.from(text);return [c.slice(0,start).join(''),c.slice(start,end).join(''),c.slice(end).join('')]}
export function chooseMock(qs:Question[]):string[]{const shuffled=qs.map(q=>({q,n:Math.random()})).sort((a,b)=>(a.q.attempts>0?1:0)-(b.q.attempts>0?1:0)||a.n-b.n);return shuffled.slice(0,3).map(x=>x.q.id)}
export interface LegacyRow {id:string;title:string;questionId:string;recordedAt:string;hasTranscript:boolean;hasReport:boolean}
export interface LegacyDetail extends LegacyRow {body?:string;transcript?:string;feedback:string[];origin:'legacy'}
export interface PracticeRules {version:string;single:number;mock:number;mockItems:number;singleCost:number;mockCost:number;welcome:number;heartbeat:number;disconnect:number;uploadWindow:number}
export function entryRule(rules:PracticeRules,mode:Mode){
 const seconds=mode==='mock'?rules.mock:rules.single, duration=seconds%60===0?seconds/60+' 分钟':seconds+' 秒';
 return (mode==='mock'?rules.mockItems+' 题共用 ':'思考与作答共用 ')+duration+'。预留 '+(mode==='mock'?rules.mockCost:rules.singleCost)+' 次额度。';
}
