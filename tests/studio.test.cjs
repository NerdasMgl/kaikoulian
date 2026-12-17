'use strict';
// Logic and markup smoke tests. No live credentials, external requests, or browser are needed.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const rows=require('../data/bank.json'),prototype=require('../data/prototype.json');
const malicious='</textarea><img src=x onerror=alert(1)><script>alert(1)</script>';
const now=Date.UTC(2026,11,17);
function element(id){
 return {id,innerHTML:'',style:{},classList:{add(){},toggle(){}},setAttribute(){},removeAttribute(){},
  contains(){return false},append(){},remove(){},replaceChildren(){this.innerHTML=''},close(){this.open=false},showModal(){this.open=true},
  addEventListener(k,f){this[k]=f},querySelectorAll(){return []},querySelector(){return null},scrollIntoView(){},focus(){},value:'',checkValidity(){return true}};
}
async function boot(role='admin',hash='',active=true,fixture={}){
 const bank=rows.map(([id,cat,title,body,isReal,kind,source,refTitle,subcat,sourceUrl])=>({id,cat,title,body,isReal:Boolean(isReal),kind:kind||(isReal?'真题':'变式题'),source,refTitle,examMeta:refTitle||'',subcat:subcat||'',sourceUrl,live:true,version:1,updatedAt:now,topic:title.split('｜')[0],challenge:title.split('｜')[1]}));
 const question={...bank.find(x=>x.id==='RG-028'),rubric:structuredClone(prototype),history:[{version:1,at:now,by:malicious,note:malicious}]};
 const records=[{id:'r123',studentId:'learner',name:malicious,createdAt:now,mode:'mock',duration:670,
   qs:['RG-028','ZH-001','ZZ-033'],versions:[1,1,1],marks:[0,240,400],reviews:[],mime:'audio/webm',size:12345}];
 const feedback=[{name:malicious,studentId:'learner',kind:'review',recordId:'r123',text:malicious,at:now}];
 const events=[{at:now,action:malicious,target:malicious,by:malicious}];
 const summary={consents:1,minutes:10,endAt:null,endedAt:null,startAt:active?now-10*86400000:null,cycleId:active?'round1':null,serverNow:now,active,ended:false,days:Array.from({length:9},(_,i)=>({day:'2026-12-'+(10+i),students:i===8?1:0,records:i===8?1:0,minutes:i===8?10:0}))};
 const receipts=[{studentId:'learner',name:malicious,version:'V1',at:now,endAt:null,document:malicious,hash:malicious}];
 Object.assign(records[0],fixture.record||{});Object.assign(summary,fixture.summary||{});Object.assign(receipts[0],fixture.receipt||{});
 const people=structuredClone(fixture.people||[]);
 const staff={id:'staff',name:malicious,role,...fixture.staff};
 if(fixture.events)events.splice(0,events.length,...fixture.events);
 if(fixture.feedback)feedback.splice(0,feedback.length,...fixture.feedback);
 const calls=[],timers={};let nextCycle=1;
 const closeRound=()=>{
   const removed={students:records.length,sessions:1,consents:receipts.length,records:records.length,audio:records.length,reviews:records[0]?.reviews?.length||0,feedback:feedback.length,events:1};
   const remaining=Object.fromEntries(Object.keys(removed).map(k=>[k,0]));
   Object.assign(summary,{active:false,ended:true,endedAt:now,verified:true,consents:0,minutes:0,days:[],removed,remaining});
   records.length=0;receipts.length=0;feedback.length=0;events.length=0;
   return structuredClone(summary);
 };
 if(!active){records.length=0;receipts.length=0;feedback.length=0;summary.days=[];summary.consents=0}
 const api=async(url,data)=>{
   calls.push({url,data:structuredClone(data)});
   if(url==='/cycle/end')return closeRound();
   if(url==='/cycle/start'){
     Object.assign(summary,{active:true,ended:false,cycleId:'round'+(++nextCycle),startAt:now,endedAt:null,verified:undefined,remaining:undefined,removed:undefined});
     return structuredClone(summary);
   }
   if(url==='/me')return {user:structuredClone(staff),...structuredClone(summary)};
   if(url==='/questions/RG-028/live'){question.live=data.live;return {live:data.live}}
   if(url==='/questions/RG-028'&&data){
     question.rubric=data.rubric;question.version++;question.history.unshift({version:question.version,at:now+1,by:'A',note:data.note});return {version:question.version};
   }
   if(url.startsWith('/questions/'))return {...structuredClone(question),id:url.split('/')[2].split('?')[0]};
   if(url==='/records/r123'){
     if(!records[0])throw Error('无此作答');
     return structuredClone(records[0]);
   }
   if(url==='/records/r123/ai-retry'){
     const job=records[0].ai?.find(x=>x.qid===data.qid);
     assert.equal(job?.status,'failed');job.status='queued';job.message='请稍候';return {ok:true};
   }
   if(url==='/records/r123/review'){
     records[0].reviews=[{...data,at:now+1,by:'A'}];return {ok:true};
   }
   if(url==='/revoke'){records.length=0;receipts.length=0;feedback.length=0;return {ok:true}}
   if(url==='/accounts'){assert.equal(role,'admin');return structuredClone(people)}
   if(['/accounts/approve','/accounts/reject'].includes(url)){
     assert.equal(role,'admin');
     const pos=people.findIndex(m=>m.id===data.id&&m.role==='pending');
     if(pos<0)throw Error('老师申请已被处理');
     if(url==='/accounts/approve')people[pos].role='teacher';
     else people.splice(pos,1);
     return {ok:true}
   }
   if(url==='/invite')return {codes:Array.from({length:data.count},(_,i)=>'TEST-ONLY-'+i)};
   const result={'/questions':bank,'/records':records,'/feedback':feedback,'/summary':summary,'/events':events,'/consents':receipts}[url];
   if(!result)throw Error('unexpected '+url);
   return structuredClone(result);
 };
 const nodes={},created=[];
 function fill(id,value){if(!nodes[id])nodes[id]=element(id);nodes[id].value=value;return nodes[id]}
 for(const id of ['root','studAudio','stComment','stMark','stCount'])fill(id,'');
 Object.assign(nodes.studAudio,{paused:true,currentTime:0,play(){this.paused=false;return Promise.resolve()},pause(){this.paused=true;this.onpause?.()},addEventListener(k,f){this['on'+k]=f}});
 const stub={console,structuredClone,setTimeout(fn,ms){timers[ms]=fn;return ms},clearTimeout(ms){delete timers[ms]},document:{body:element('body'),
  createElement(id){const el=element(id);created.push(el);return el},getElementById(id){return nodes[id]}},
  location:{hash,pathname:'/studio',origin:'https://example.org'},api,innerWidth:1300,scrollY:0,addEventListener(){},
  scrollTo(){},confirm(){return true},URL};
 stub.window=stub;
 const sandbox=vm.createContext(stub);
 for(const n of ['icons','studio'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/'+n+'.js'),'utf8'),sandbox);
 await stub.startStudio(staff);
 const [dialog,flash]=created;
 const contents=()=>nodes.root.innerHTML+dialog.innerHTML;
 const run=async(action,err)=>{
   flash.className='';
   await nodes.root.click({target:{closest(){return {dataset:{st:action},setAttribute(){},removeAttribute(){}}}}});
   const shown=contents();assert.doesNotMatch(shown,/<img|<script|\[object Object\]/,action);
   if(err)assert.match(flash.textContent,err);
   else assert.notEqual(flash.className,'vis err',action+' '+flash.textContent);
   return shown;
 };
 return {run,calls,contents,fill,stub,closeRound,summary,timers,records,nodes,people};
}

test('工作台导航、真实题库与 RG-028 校准示例',async()=>{
 const {run,calls,contents,stub}=await boot();
 assert.match(contents(),/工作概览/);
 assert.equal((await run('bank')).match(/data-st="q:/g).length,rows.length);
 assert.equal((await run('filter:3')).match(/data-st="q:/g).length,rows.filter(x=>x[1]==='人际沟通').length);
 assert.match(await run('q:RG-028'),/7 项观察点/);
 await run('stem');await run('close');
 assert.match(await run('section:1'),/四处容易误判/);
 await run('probe:2');
 assert.match(await run('section:2'),/72 分/);
 assert.match(await run('better:1'),/94 分/);
 assert.match(await run('select:5'),/先报批/);
 await run('rule:5');await run('section:3');await run('version:1');
 await run('forQ');await run('audit:r123:0');await run('tuneFromRecord');await run('qback');await run('part:1');
 await run('backQa');await run('feedback');await run('events');await run('invite');
 await run('home');
 const t0=await run('tune');
 assert.doesNotMatch(t0,/RG-028 试评对照/);assert.match(t0,/有作答 \(3\)/);assert.match(t0,/按最近修订/);
 const t1=await run('tuneScope:1');assert.equal(t1.match(/data-st="q:/g).length,3);
 await run('tuneScope:0');await run('tuneSort:1');await run('tuneSort:2');
 await run('example');await run('refresh');
 assert.ok(calls.every(call=>call.data===undefined),'browsing must never write');
 stub.stopStudio();assert.equal(contents(),'');
});
test('从模拟试评直达、先修订草稿再发版、上下线确认',async()=>{
 const {run,calls,fill,contents}=await boot('admin','#studio/review/RG-028/trial');
 assert.match(contents(),/补三句/);
 await run('section:0');await run('edit:0');
 const r=prototype.rules[0];
 for(const k of ['title','brief','met','half','zero','allow','example'])fill('stEdit'+k,r[k]);
 fill('stEditexample','老师修订'+malicious);
 assert.match(await run('save:0'),/修订尚未发布/);
 await run('weights');
 prototype.rules.forEach((r,i)=>fill('sw'+i,r.weight));
 fill('sw0',0);await run('saveWeights',/正整数/);
 fill('sw0',14);await run('saveWeights',/100/);
 fill('sw1',16);await run('saveWeights');
 // 试评页：A/B 版本原地切换、Git 式细则差异，且不跳离试评
 let ab=await run('section:2');
 assert.match(ab,/A 基准版本/);assert.match(ab,/草稿（拟 V2）/);assert.match(ab,/stDiffIns/);assert.match(ab,/权重 \d+ → 14 分/);
 assert.doesNotMatch(ab,/手动逐项打分表|老师双盲手动校准/);
 ab=await run('trialLeft:1');assert.match(ab,/A 基准版本/);assert.match(ab,/aria-pressed="true"[^>]*data-st|data-st="trialLeft:1"/);
 ab=await run('trialRight:1');assert.match(ab,/A 与 B 为同一版本/);
 ab=await run('trialRight:draft');assert.doesNotMatch(ab,/A 与 B 为同一版本/);
 await run('section:0');
 const pub=await run('publish');assert.match(pub,/权重调整：第1项 \d+→14分/);assert.match(pub,/修订「示例原话」/);assert.match(pub,/stDiffBox/);
 await run('publish');fill('stNote','检查分档');
 assert.ok(!calls.some(c=>c.data));
 await run('doPublish');
 const write=calls.find(c=>c.url==='/questions/RG-028'&&c.data).data;
 assert.equal(write.version,1);
 assert.equal(write.rubric.rules[0].weight,14);
 assert.equal(write.rubric.rules[0].example,'老师修订'+malicious);
 assert.match(await run('section:3'),/检查分档/);
 await run('section:0');await run('flip');await run('doFlip');
 assert.deepEqual(calls.at(-1).data,{live:false,version:2});
});
test('模考按题绑定历史版本，提交观察等级，避免覆盖并发点评',async()=>{
 const {run,calls,fill}=await boot('teacher');
 await run('qa');assert.match(await run('audit:r123:0'),/controlsList="nodownload"/);
 assert.equal(calls.at(-1).url,'/questions/RG-028?version=1');
 fill('stComment','【00:13】请对方先说，具体说明如何核对。');fill('stLevel0','3');fill('stLevel2','2');fill('stMark','78');
 await run('review');await run('sendReview');
 const call=calls.find(c=>c.url==='/records/r123/review');
 assert.equal(call.data.qid,'RG-028');assert.equal(call.data.expectedAt,null);
 assert.match(call.data.text,/【能力观察】内容架构 3\/4、原因拆解 2\/4$/);
 assert.equal(call.data.score,78);
 await run('review');await run('sendReview');
 assert.equal(calls.filter(c=>c.url==='/records/r123/review').at(-1).data.expectedAt,now+1);
});
test('教研角色无管理员入口，发码一次，关闭后清除',async()=>{
 const {run,calls,fill}=await boot('teacher');
 const home=await run('home');assert.doesNotMatch(home,/data-st="consents"/);
 const inv=await run('invite');assert.doesNotMatch(inv,/data-st="issue:teacher"/);
 await run('consents');assert.ok(!calls.some(c=>c.url==='/consents'));
 await run('issue:student');fill('stCount','2');assert.match(await run('create'),/TEST-ONLY-1/);
 assert.deepEqual(calls.at(-1).data,{role:'student',count:2,cycleId:'round1'});assert.doesNotMatch(await run('close'),/TEST-ONLY/);
});
test('管理员回溯同意原文，删除必须先核对考生代号，再次确认',async()=>{
 const {run,calls,fill}=await boot();
 await run('consents');assert.match(await run('receipt:0'),/说明校验值/);
 await run('revoke:0');fill('stPurgeOk','').checked=true;fill('stPurgeName','另一个人');
 await run('revokeCheck:0',/准确输入/);assert.ok(!calls.some(c=>c.url==='/revoke'));
 fill('stPurgeName',malicious);assert.match(await run('revokeCheck:0'),/最后确认删除/);
 assert.ok(!calls.some(c=>c.url==='/revoke'));await run('revokeDo:0');
 assert.deepEqual(calls.find(c=>c.url==='/revoke').data,{studentId:'learner',confirm:true});
});
test('管理员手动开启试用，9 天只决定图表范围，试用前可发老师码',async()=>{
 const {run,calls,contents,fill}=await boot('admin','',false);
 assert.match(contents(),/尚未开启试用/);assert.doesNotMatch(contents(),/data-st="issue:student"/);
 for(const tab of ['qa','feedback','consents','invite']){
  const v=await run(tab);assert.match(v,/尚未开启试用/);assert.doesNotMatch(v,/data-st="issue:student"|null|截止时间/);
 }
 assert(!calls.some(c=>['/records','/consents','/feedback'].includes(c.url)));
 await run('issue:teacher');fill('stCount','1');await run('create');
 assert.deepEqual(calls.at(-1).data,{role:'teacher',count:1});
 await run('close');await run('cycle');
 const panel=await run('startCycle');
 assert.match(panel,/手动结束/);assert.doesNotMatch(panel,/stDays|到期|预计截止/);
 const v=await run('startNow');
 assert.deepEqual(calls.find(c=>c.url==='/cycle/start').data,{});
 assert.match(v,/试用正在进行/);assert.match(v,/data-st="newInviteLink"/);
});
test('第十天仍可回听和点评，结束确认与清理核验，重新开启保留题库',async()=>{
 const {run,calls,contents,fill}=await boot();
 assert.match(contents(),/近 9 天收回/);
 assert.equal((contents().match(/class="stBar"/g)||[]).length,9);
 await run('consents');const receipt=await run('receipt:0');
 assert.match(receipt,/保留期限/);assert.doesNotMatch(receipt,/截止时间|null/);
 await run('close');await run('cycle');await run('endCycle');
 fill('stEndText','结束');fill('stEndOk','').checked=true;
 await run('endCheck',/输入/);await run('endNow');
 assert(!calls.some(c=>c.url==='/cycle/end'));
 fill('stEndText','结束试用');assert.match(await run('endCheck'),/最后确认/);
 assert(!calls.some(c=>c.url==='/cycle/end'));
 const v=await run('endNow');
 assert.deepEqual(calls.find(c=>c.url==='/cycle/end').data,{cycleId:'round1',confirm:true});
 assert.match(v,/已核验 · 均无残留/);assert.match(v,/录音文件/);
 assert.match(await run('refresh'),/已核验 · 均无残留/);
 assert.doesNotMatch(await run('invite'),/data-st="issue:student"/);
 assert.equal(((await run('bank')).match(/data-st="q:/g)||[]).length,rows.length);
 assert.match(await run('q:RG-028'),/7 项观察点/);
 await run('edit:0');for(const [k,val] of Object.entries(prototype.rules[0]))fill('stEdit'+k,val);
 fill('stEditexample','新一轮开始前可修订。');await run('save:0');await run('publish');
 fill('stNote','结束后继续打磨');await run('doPublish');await run('cycle');await run('startCycle');await run('startNow');
 await run('bank');assert.match(await run('q:RG-028'),/新一轮开始前可修订/);
});
test('远程关闭试用后清空正在查看的录音和反馈，老师不能开启或结束试用',async()=>{
 const {run,calls,contents,closeRound,timers,summary}=await boot('teacher');
 assert.doesNotMatch(await run('cycle'),/data-st="endCycle"/);
 await run('endCycle');await run('endNow');assert(!calls.some(c=>c.url==='/cycle/end'));
 await run('qa');assert.match(await run('audit:r123:0'),/audio\/r123/);
 closeRound();await timers[15000]();
 assert.doesNotMatch(contents(),/audio\/r123|data-st="review"|id="stComment"/);
 assert.match(contents(),/本轮已结束/);await run('startNow');
 assert(!calls.some(c=>c.url==='/cycle/start'));assert.equal(summary.active,false);
});
test('服务端发现残留时，界面不宣称核验通过',async()=>{
 const {run,summary,closeRound}=await boot();
 closeRound();summary.remaining.audio=1;await run('refresh');
 const v=await run('cycle');assert.match(v,/待核验/);assert.doesNotMatch(v,/均无残留/);
});

test('阿里云子路径下，老师和考生的邀请展示与复制地址一致',async()=>{
 const {run,fill,stub}=await boot();
 stub.kklBase='/kkl-pilot';stub.location.pathname='/kkl-pilot/studio';
 let text='';
 stub.navigator={clipboard:{writeText:async s=>{text=s}}};
 for(const role of ['student','teacher']){
  const address='https://example.org/kkl-pilot/'+(role==='teacher'?'studio':'');
  await run('invite');await run('issue:'+role);fill('stCount','1');
  const shown=await run('create');
  assert.ok(shown.includes(address+'</p>'));
  await run('copy:0');
  assert.equal(text.split('\n')[1],address);
  assert.doesNotMatch(text,/服务地址填/);
  await run('close');
 }
});
function readyJob(){
 return {qid:'RG-028',status:'ready',at:now,attempts:1,asrModel:'测试转写',reviewModel:'测试点评'+malicious,
  segments:[{id:41,start:40.05,end:43.7,text:'请先说说真实困难。'+malicious},{id:90,start:52.4,end:53.9,text:'我再协调。'}],
  report:{score:81,summary:'独立机器点评'+malicious,dimensions:[{name:'审题聚焦',level:4}],
   strengths:[{title:'听见顾虑',reason:'请对方先说',next:'问具体困难',evidence:[41]}],
   gaps:[{title:'缺少回告',reason:'仅说明协调',next:'约定回复时点',evidence:[90,999]}],
   rules:prototype.rules.map((r,i)=>({name:r.title,level:i?1:2,reason:'自动核对'+i,evidence:i?[]:[41]})),
   edits:[{id:90,parts:[{kind:'keep',text:'我',reason:'说明谁处理'},{kind:'delete',text:'再',reason:'时点模糊'},
      {kind:'add',text:'今天协调并回告。',reason:'补充时间和反馈'+malicious}]}]}};
}
test('AI 与人工点评独立对照，按原句跳至整场绝对秒，结束时暂停，改写可查理由',async()=>{
 const record={ai:[readyJob()],reviews:[{qid:'RG-028',at:now,by:'teacher',text:'老师独立反馈\n【能力观察】审题聚焦 3/4',score:75}]};
 const {run,calls,nodes}=await boot('teacher','',true,{record,summary:{aiEnabled:true}});
 assert.match(await run('qa'),/AI 已评 1 题/);assert.match(await run('check:6'),/最大分差 6 分/);
 const shown=await run('audit:r123:0');
 for(const word of ['相差 6 分','审题聚焦 4/5','审题聚焦 3/4','老师独立反馈','独立机器点评','听见顾虑','缺少回告','逐句回听 · 2 句','今天协调并回告。','改写与理由'])assert.ok(shown.includes(word),word);
 assert.doesNotMatch(shown,/data-st="aiPlay:999"/);
 const clip=nodes.studAudio;
 await run('aiPlay:90');assert.equal(clip.currentTime,52.4);assert.equal(clip.paused,false);
 clip.currentTime=53.91;clip.ontimeupdate();assert.equal(clip.paused,true);
 assert.match(await run('aiWhy:0:1'),/时点模糊/);await run('close');
 assert.match(await run('aiWhy:0:2'),/补充时间和反馈/);await run('aiReplay:90');
 assert.equal(clip.currentTime,52.4);await run('aiPlay:90');assert.equal(clip.paused,true);
 await run('aiRubric:0');await run('close');
 const revision=await run('aiTune:0');
 assert.match(revision,/修订第 1 项/);assert.doesNotMatch(revision,/独立机器点评|补充时间和反馈|老师独立反馈|请先说说真实困难/);
 assert.ok(!calls.some(c=>c.data));
});
test('转写不完整不按零分显示，不计算老师分差，禁止将 AI 写入长期细则',async()=>{
 const job=readyJob();job.report.score=null;job.report.rules[0].level=null;
 const record={ai:[job],reviews:[{qid:'RG-028',at:now,by:'teacher',text:'老师已评',score:75}]};
 const {run,fill,calls}=await boot('teacher','',true,{record});
 const v=await run('audit:r123:0');
 assert.match(v,/依据不足，未估分/);assert.doesNotMatch(v.split('id="stAI"')[1].split('class="card stReview"')[0],/相差 [0-9]|null 分|>0 分<|0\/12/);
 await run('aiTune:0');
 for(const [k,val] of Object.entries(prototype.rules[0]))fill('stEdit'+k,val);
 fill('stEditbrief','修订为更清晰的判据');await run('save:0');await run('publish');fill('stNote','修订判据');await run('doPublish');
 const sent=calls.find(c=>c.url==='/questions/RG-028'&&c.data).data;
 assert.equal(sent.recordId,'r123');assert.doesNotMatch(JSON.stringify(sent),/独立机器点评|缺少回告|请先说说真实困难|老师已评|补充时间和反馈/);
});
test('仅允许重试已失败任务，按题提交，进度刷新保留老师尚未提交的文字',async()=>{
 const record={ai:[{qid:'RG-028',status:'failed',message:'服务繁忙',attempts:2},{qid:'ZZ-033',status:'empty'}]};
 const {run,fill,calls,records,nodes}=await boot('teacher','',true,{record,summary:{aiEnabled:true}});
 await run('qa');assert.match(await run('check:5'),/AI 失败 1 题/);
 assert.match(await run('audit:r123:0'),/服务繁忙/);
 await run('aiRetry');await run('close');await run('aiConfirm');assert.ok(!calls.some(c=>c.data));
 fill('stComment','老师尚未提交的文字');fill('stAI','');
 await run('aiRetry');await run('aiConfirm');
 const writes=calls.filter(c=>c.data);assert.equal(writes.length,1);assert.deepEqual(writes[0],{url:'/records/r123/ai-retry',data:{qid:'RG-028'}});
 assert.match(nodes.stAI.innerHTML,/等待处理/);
 for(const status of ['transcribing','reviewing']){
   records[0].ai[0].status=status;await run('aiStatus');assert.match(nodes.stAI.innerHTML,status==='reviewing'?/点评中/:/转写中/);
 }
 records[0].ai[0]=readyJob();await run('aiStatus');
 assert.match(nodes.stAI.innerHTML,/独立机器点评/);assert.equal(nodes.stComment.value,'老师尚未提交的文字');
 assert.doesNotMatch(await run('part:1'),/data-st="aiRetry"|独立机器点评/);await run('aiRetry');await run('aiConfirm');
 assert.match(await run('part:2'),/未识别到有效作答/);await run('aiRetry');await run('aiConfirm');
 assert.equal(calls.filter(c=>c.data).length,1);
});
test('授权已撤回、禁用、重试受限和历史录音均不能补送 AI',async()=>{
 const failed={qid:'RG-028',status:'failed',attempts:2,message:'老师可以重试。'};
 for(const [job,enabled] of [[undefined,true],[{...failed,problem:'CANCELLED'},true],[{...failed,canRetry:false},true],[{...failed,attempts:4},true],[failed,false]]){
  const {run,calls}=await boot('teacher','',true,{record:{ai:job?[job]:[]},summary:{aiEnabled:enabled}});
  const shown=await run('audit:r123:0');
  assert.doesNotMatch(shown,/data-st="aiRetry"|老师可以重试/);
  if(job?.problem==='CANCELLED')assert.match(shown,/已停止自动处理/);
  await run('aiRetry');await run('aiConfirm');assert.ok(!calls.some(c=>c.url.endsWith('/ai-retry')));
 }
});
test('单条作答刷新期间被删除会移除本页内容',async()=>{
 const record={ai:[{qid:'RG-028',status:'transcribing'}]};
 const {run,calls,records}=await boot('teacher','',true,{record});
 await run('audit:r123:0');records.length=0;
 const shown=await run('aiStatus',/已撤回/);
 assert.equal(calls.at(-1).url,'/records/r123');
 assert.doesNotMatch(shown,/转写中|studAudio|stComment|r123/);
});
test('AI 同意与拒绝分别回溯，新增两类清理核验，兼容原响应且不掩盖异常',async()=>{
 for(const accepted of [true,false,null]){
  const receipt={aiAccepted:accepted,aiAt:now,aiDocument:'单独说明'+malicious,aiVersion:'AI V1',aiHash:'ai-test-hash'};
  const {run,closeRound,summary}=await boot('admin','',true,{receipt});
  await run('consents');const v=await run('receipt:0');
  assert.match(v,accepted===null?/无 AI 授权记录/:accepted?/已同意 AI 处理/:/未同意 AI 处理/);
  assert.match(v,/单独说明/);assert.match(v,/ai-test-hash/);
  await run('close');closeRound();
  Object.assign(summary.removed,{aiChoices:1,aiTasks:3});Object.assign(summary.remaining,{aiChoices:0,aiTasks:1});
  await run('refresh');const check=await run('cycle');
  assert.match(check,/转写与 AI 点评/);assert.match(check,/待核验/);
  summary.remaining.aiTasks=0;assert.match(await run('refresh'),/10 类考生数据/);
 }
});

function accountFixture(){
 return {
  staff:{name:'负责人',username:'Brason团队'},
  people:[
    {id:'learner',role:'student',username:'考生小林',name:'考生小林',createdAt:now-18000,lastLoginAt:now-15000},
    {id:'staff',role:'admin',username:'Brason团队',name:'Brason团队',createdAt:now-20000,lastLoginAt:now},
    {id:'old',role:'teacher',username:null,name:'老师 054ABC',createdAt:null,lastLoginAt:null},
    {id:'name',role:'student',username:'备考ALi',name:'备考ALi',createdAt:now-9000,lastLoginAt:now-8500},
    {id:'waiting',role:'pending',username:'周老师',createdAt:now-6500},
    {id:'other',role:'pending',username:'小张老师',createdAt:now-8000}
  ],
  record:{name:'考生小林'},feedback:[{kind:'review',name:'考生小林',studentId:'learner',recordId:'r123',at:now,text:'原声很清晰'}],
  summary:{pendingTeachers:2},events:[{by:'考生小林',action:'密码登录',target:'考生端',at:now},{by:'Brason团队',action:'发布修订',target:'RG-028',at:now},
    {by:'Brason团队',action:'通过教研申请',target:'赵老师',at:now},{by:'老师A',action:'设置用户名及密码',target:'教研工作台',at:now}]
 }
}
test('首页和成员页展示当前登录名，生成限额考生邀请链接并复制老师注册链接，不携带个人信息',async()=>{
 const {contents,run,calls,stub}=await boot('admin','',true,accountFixture());
 assert.match(contents(),/成员管理/);assert.match(contents(),/当前登录 · Brason团队/);
 assert.match(contents(),/有 2 位老师待审核/);assert.doesNotMatch(contents(),/发码|生成考生登录码/);
 stub.kklBase='/kkl-pilot';stub.location.pathname='/kkl-pilot/studio';
 const links=[];stub.navigator={clipboard:{writeText:async s=>links.push(s)}};
 assert.match(await run('profile'),/发布细则和提交点评时会显示你的用户名/);await run('close');
 const v=await run('invite');
 assert.match(v,/data-st="newInviteLink"/);
 assert.match(v,/https:\/\/example.org\/kkl-pilot\/studio#register/);
 assert.ok(v.indexOf('旧版登录码')>v.indexOf('生成邀请链接'));
 assert.doesNotMatch(v,/data-st="bindAccount"/);
 await run('registerLink:teacher');
 assert.deepEqual(links,['https://example.org/kkl-pilot/studio#register']);
 assert.ok(!calls.some(c=>c.url==='/invite'||c.data));
 stub.navigator={};
 const fallback=await run('registerLink:teacher');
 assert.match(fallback,/按住下方链接/);assert.match(fallback,/https:\/\/example.org\/kkl-pilot\/studio#register/);
});
test('老师只能设置自己的旧码账号，无法读取成员列表、批准老师或查看待审数量',async()=>{
 const fixture=accountFixture();fixture.staff={name:'老师 123ABC',username:null};
 const {run,calls,contents,stub}=await boot('teacher','',true,fixture);
 assert.doesNotMatch(contents(),/位老师待审核/);
 assert.match(await run('profile'),/设置用户名和密码/);await run('close');
 let bound=0;stub.bindAccount=()=>{bound++};
 const v=await run('invite');
 assert.match(v,/当前登录 · 老师 123ABC · 教研老师/);
 assert.doesNotMatch(v,/老师申请|Brason团队|data-st="memberDecision|stDirectory|周老师/);
 await run('bindAccount');assert.equal(bound,1);
 await run('memberDecision:approve:waiting');await run('applyDecision');
 await run('memberDecision:reject:other');await run('applyDecision');
 assert.ok(!calls.some(c=>c.url.startsWith('/accounts')));
});
test('管理员必须先确认申请人，不能因取消、重复点击或待审数据变化而误开通权限',async()=>{
 const {run,calls,people}=await boot('admin','',true,accountFixture());
 assert.match(await run('invite'),/2 人待审核/);
 assert.match(await run('memberDecision:approve:waiting'),/请先联系老师本人核对用户名/);
 await run('close');await run('applyDecision');
 await run('memberDecision:approve:staff');await run('applyDecision');
 assert.equal(calls.filter(c=>c.data).length,0);
 await run('memberDecision:approve:waiting');const v=await run('applyDecision');await run('applyDecision');
 assert.match(v,/1 人待审核/);assert.doesNotMatch(v,/memberDecision:approve:waiting/);
 assert.equal(people.find(m=>m.id==='waiting').role,'teacher');
 await run('memberDecision:reject:other');assert.doesNotMatch(await run('applyDecision'),/小张老师|人待审核/);
 assert.deepEqual(calls.filter(c=>c.data),[{url:'/accounts/approve',data:{id:'waiting'}},{url:'/accounts/reject',data:{id:'other'}}]);
});
test('按用户名、不区分大小写和角色检索，按登录时间排序，按考生查看作答、反馈及操作',async()=>{
 const {run,nodes,fill,contents}=await boot('admin','',true,accountFixture());
 const list=(await run('invite')).split('id="stMembers"')[1];
 assert.match(list,/最近登录/);assert.match(list,/暂无记录/);
 assert.ok(list.indexOf('Brason团队')<list.indexOf('备考ALi')&&list.indexOf('备考ALi')<list.indexOf('考生小林'));
 assert.doesNotMatch((await run('memberRole:2')).split('id="stMembers"')[1],/考生小林|备考ALi/);
 await run('memberRole:1');fill('stMembers','');
 const search=val=>{nodes.root.input({target:{id:'studSearch',value:val}});return nodes.stMembers.innerHTML};
 assert.match(search('  aLi  '),/备考ALi/);assert.doesNotMatch(search('ali'),/考生小林/);
 assert.match(search('a-new-user'),/没有匹配的成员/);
 assert.match(search('小林'),/data-st="byMember:learner"/);
 assert.match(await run('byMember:learner'),/考生小林 的作答/);
 assert.match(await run('audit:r123:0'),/考生小林 的模考作答/);
 await run('backQa');assert.match(contents(),/考生小林 的作答/);
 assert.match(await run('feedback'),/考生小林/);
 assert.match(await run('events'),/发布修订/);
 const history=await run('historyScope:1');
 assert.doesNotMatch(history,/发布修订/);assert.match(history,/考生小林/);assert.match(history,/考生端/);
 assert.match(history,/通过教研申请/);assert.match(history,/设置用户名及密码/);
});
test('已结束批次不再显示考生，核验结果包含登录资料，未清理时不能显示全空',async()=>{
 const {run,closeRound,summary,contents,timers}=await boot('admin','',true,accountFixture());
 await run('invite');assert.match(contents(),/考生小林/);closeRound();
 summary.removed.accountCredentials=2;summary.remaining.accountCredentials=1;
 await timers[15000]();
 assert.doesNotMatch(contents(),/考生小林|备考ALi|data-st="registerLink:student"/);
 const cycle=await run('cycle');
 assert.match(cycle,/考生登录资料/);assert.match(cycle,/待核验/);
 summary.remaining.accountCredentials=0;assert.match(await run('refresh'),/已核验 · 均无残留/);
});

test('运行状态只显示给管理员，未开启试用也能检查进程，兼容没有运行状态的旧版',async()=>{
 const queue={limit:4,running:2,queued:23,completed:6,averageMs:1250};
 const runtime={auth:queue,upload:{...queue,active:1,reserved:1,queueMax:300,writes:queue},asr:queue,deepseek:queue,aiEnabled:true,
  workers:{ready:1,workers:2},system:{cpuPercent:35,freeMemoryBytes:1048576,totalMemoryBytes:2097152}};
 for(const active of [true,false]){
  const admin=await boot('admin','',active,{summary:{runtime}});
  assert.match(admin.contents(),/服务运行状态/);
  assert.match(admin.contents(),/1 份正在上传，1 份已获准待上传。另有 23 \/ 300 份排队/);
  assert.match(admin.contents(),/转写进程就绪 1 \/ 2/);
  assert.match(admin.contents(),/2 \/ 4<\/td><td>23<\/td><td>1.3 秒/);
  admin.stub.stopStudio();
 }
 const teacher=await boot('teacher','',true,{summary:{runtime}});
 assert.doesNotMatch(teacher.contents(),/服务运行状态/);
 teacher.stub.stopStudio();
 const legacy=await boot();
 assert.doesNotMatch(legacy.contents(),/服务运行状态/);
 legacy.stub.stopStudio()
});
test('成员管理展示考生今日额度，默认按额度使用量从高到低排序，并支持切换按最近登录排序',async()=>{
 const f=accountFixture();
 f.people=[
  {id:'s1',role:'student',username:'几乎没用',name:'几乎没用',createdAt:now-1000,lastLoginAt:now-100,quota:{day:'2026-12-18',used:2,limit:120,remaining:118}},
  {id:'s2',role:'student',username:'即将用完',name:'即将用完',createdAt:now-5000,lastLoginAt:now-500,quota:{day:'2026-12-18',used:102,limit:120,remaining:18}},
  {id:'s3',role:'student',username:'已用完同学',name:'已用完同学',createdAt:now-9000,lastLoginAt:now-900,quota:{day:'2026-12-18',used:120,limit:120,remaining:0}},
  {id:'staff',role:'admin',username:'管理员',name:'管理员',createdAt:now-20000,lastLoginAt:now-50}
 ];
 const {run,stub}=await boot('admin','',true,f);
 const v=(await run('invite')).split('id="stMembers"')[1];
 assert.match(v,/今日额度 ↓/);assert.match(v,/已用完/);assert.match(v,/余 18/);
 assert.ok(v.indexOf('已用完同学')<v.indexOf('即将用完')&&v.indexOf('即将用完')<v.indexOf('几乎没用'));
 const byLogin=(await run('memberSort:1')).split('id="stMembers"')[1];
 assert.match(byLogin,/最近登录 ↓/);
 assert.ok(byLogin.indexOf('管理员')<byLogin.indexOf('几乎没用')&&byLogin.indexOf('几乎没用')<byLogin.indexOf('已用完同学'));
 stub.stopStudio();
});
