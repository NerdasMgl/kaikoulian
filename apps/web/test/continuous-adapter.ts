// Browser-only acceptance harness. Uses the same recorder, persistent store and HTTP contracts as the learner page.
import {LearnerAPI,type Session,type Question,type Learner} from '../../../packages/contracts/src/client';
import {CaptureSession,newDraft,recoverDraft,type Draft} from '../../../packages/domain/src/recorder';
import {BrowserRecorder,BrowserDrafts} from '../lib/browser-recording';
declare global {interface Window {probe:typeof probe; meetingCaptureEvidence:{name:string;elapsed:number;data?:unknown}[]}}
const started=Date.now(),uid=()=>crypto.randomUUID(),wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function step(name:string,data?:unknown){window.meetingCaptureEvidence.push({name,elapsed:Date.now()-started,data})}
async function probe(){
 const api=new LearnerAPI(''),device=uid();await api.post('/auth/register',{username:'qa_'+uid().slice(0,12),password:uid()+uid(),client:'web',deviceId:device});
 const u=await api.get<Learner>('/me');const qs=await api.get<{items:Question[]}>('/questions');
 const store=new BrowserDrafts(location.origin+'|'+u.id),rec=new BrowserRecorder(store);await rec.prepare();const s=await api.post<Session>('/sessions',{mode:'mock',thinking:'concentrated',questionIds:qs.items.slice(0,3).map(q=>q.id),requestId:uid()});
 step('opened',{id:s.id,deadlineAt:s.deadlineAt,startedAt:s.startedAt});const d:Draft=newDraft(s,store.scope,uid,rec.mime);await store.save(d);const c=new CaptureSession(api,s,d,store,rec,uid,()=>{});
 const hb=setInterval(()=>{void c.event('heartbeat').catch(e=>step('heartbeat error',e.message))},4500);
 try{await wait(120100);await c.respond();step('recording',{mime:rec.mime,remaining:c.remaining()});await wait(611000);await c.next();step('first boundary',{position:rec.position(),remaining:c.remaining()});
 await wait(18000);await c.next();step('second boundary',{position:rec.position()});await wait(18000);await c.end('submit');
 const bytes=await store.bytes(d);step('encoded',{bytes,position:d.positionMs});await recoverDraft(d,store,api,p=>step('receipt',p));
 for(let i=0;i<20;i++){const st=await api.get<{status:string}>('/uploads/'+d.uploadId);if(st.status==='accepted'){step('validated',{status:st.status});break}await wait(1000)}
 const state=await api.get<Session>('/sessions/'+s.id);step('complete',{state:state.state,boundaries:(state as Session&{boundaries:unknown}).boundaries,items:state.items.map(i=>({id:i.id,status:i.status,attemptId:i.attemptId}))});
 }finally{clearInterval(hb);rec.dispose()}
}
window.meetingCaptureEvidence=[];window.probe=probe;
