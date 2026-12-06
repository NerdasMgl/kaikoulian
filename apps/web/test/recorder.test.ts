import test from 'node:test';
import assert from 'node:assert/strict';
import {CaptureSession,newDraft,type CapturePort,type Draft,type DraftStore} from '../../../packages/domain/src/recorder';
import {LearnerAPI,type Session,type Thinking} from '../../../packages/contracts/src/client';

function setup(thinking:Thinking='concentrated'){
 let now=0,starts=0,stops=0,finishCount=0;let saved:Draft|undefined;
 const events:{type:string;itemId?:string;positionMs:number}[]=[];
 const api=new LearnerAPI('');api.now=()=>now;
 api.post=async<T>(path:string,body:unknown)=>{if(path.endsWith('/events'))events.push(body as typeof events[number]);if(path.endsWith('/finish'))finishCount++;return {} as T};
 const items=[1,2,3].map(ordinal=>({id:String(ordinal),ordinal,questionId:'q'+ordinal,snapshot:{title:'样例',body:'甲',category:'分析',source:'模拟',version:0,rubric:{}}}));
 const session:Session={id:'session',deviceId:'device',mode:'mock',thinking,state:'running',startedAt:new Date(0).toISOString(),deadlineAt:new Date(900000).toISOString(),uploadUntil:new Date(1200000).toISOString(),generation:1,ruleVersion:'test',items};
 const store:DraftStore={async save(d){saved={...d}},async list(){return []},async bytes(){return 1},async upload(){},async remove(){}};
 const audio:CapturePort={async prepare(){},async start(){starts++},position:()=>now-120000,async stop(){stops++},dispose(){}};
 const d=newDraft(session,'test',()=>crypto.randomUUID(),'audio/webm');
 const c=new CaptureSession(api,session,d,store,audio,()=>crypto.randomUUID(),()=>{});
 return {c,audio,events,time:(n:number)=>{now=n},seen:()=>({starts,stops,finishCount,saved})};
}
test('整场共用截止时间。集中思考两分钟后开录，七分钟时仍剩八分钟，换题不重开麦',async()=>{
 const v=setup();v.time(120000);await v.c.respond();v.time(420000);await v.c.next();
 assert.equal(v.c.remaining(),480000);assert.equal(v.seen().starts,1);assert.deepEqual(v.events.map(e=>[e.type,e.positionMs]),[['recording_ready',0],['answer_start',0],['answer_end',300000],['answer_start',300000]]);
 v.time(900000);await v.c.next();assert.equal(v.seen().saved?.reason,'timeout');assert.equal(v.seen().stops,1);
});
test('逐题思考期间不属于作答区间',async()=>{const v=setup('sequential');v.time(120000);await v.c.respond();v.time(200000);await v.c.next();v.time(224000);await v.c.respond();assert.equal(v.seen().starts,1);assert.deepEqual(v.events.filter(e=>e.itemId==='2').map(e=>e.positionMs),[104000])});
test('实际开麦确认前遇到中断。等待同一次停止完成，不能补标回答开始',async()=>{
 const v=setup();let ready!:()=>void;v.audio.start=()=>new Promise(ok=>{ready=ok});v.time(120000);
 const starting=v.c.respond(),first=v.c.end('interrupt'),duplicate=v.c.end('submit');assert.strictEqual(first,duplicate);
 ready();await Promise.all([starting,first]);assert.equal(v.seen().stops,1);assert.equal(v.seen().finishCount,1);assert.equal(v.seen().saved?.phase,'interrupted');assert.equal(v.events.length,0);
});
