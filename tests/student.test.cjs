'use strict';
// UI state tests only: no network, recording, account or persistent client data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const questions = require('../data/bank.json').map(([id,cat,title,body]) => ({
 id,cat,title,topic:title.split('｜')[0],challenge:title.split('｜')[1],body,version:1,live:true
}));
const source = name => fs.readFileSync(path.join(__dirname,'..','public',name+'.js'),'utf8');
function fakeNode(id) {
 return {id,style:{},dataset:{},value:'',innerHTML:'',classList:{remove(){},toggle(){},add(){}},
  addEventListener(){},querySelectorAll(){return []},querySelector(){return null},append(){},
  replaceChildren(){this.innerHTML=''},showModal(){this.open=true},close(){this.open=false},
  setAttribute(){},removeAttribute(){},pause(){},load(){},play(){return Promise.resolve()},contains(){return true}};
}
function fixture(userAgent=''){
 const elements=Object.fromEntries(['root','sheet','toast','fbText','sendFeedback','studentAudio'].map(id=>[id,fakeNode(id)]));
 const user={id:'student-1',name:'<script>x</script>考生',role:'student',acceptedAt:Date.now()};
 const records=[2,1].map(n=>({
  id:'attempt'+n,studentId:user.id,mode:'single',duration:91,createdAt:Date.now()+n,qs:['RG-028'],versions:[1],marks:[0],
  reviews:[{qid:'RG-028',score:86,text:'【00:13】<iframe> 描述具体\n【能力观察】内容架构 '+(n+1)+'/4、原因拆解 2/4',at:Date.now(),by:'<script>老师'}]
 }));
 records.push({...records[0],id:'bad',studentId:'unrelated'});
 let granted=0,failFirst=true,clock=0,deny=false;
 const uploads=[],feedback=[],ticks=[];
 class Recorder{
  static isTypeSupported(){return true}
  constructor(stream,opts){this.mimeType=opts.mimeType;this.state='inactive'}
  start(){
   this.state='recording';
   this.ondataavailable({data:new Blob([new Uint8Array(512)],{type:this.mimeType})});
  }
  stop(){this.state='inactive';this.onstop()}
 }
 const context={
  document:{getElementById:id=>elements[id]||null,body:fakeNode('body'),addEventListener(){}},
  console,Blob,crypto,URL,MediaRecorder:Recorder,navigator:{userAgent,mediaDevices:{
   async getUserMedia(){
    if(deny)throw Object.assign(new Error('permission'),{name:'NotAllowedError'});
    granted++;return{getTracks:()=>[{stop(){}}],getAudioTracks:()=>[{}]};
   }}},
  performance:{now:()=>clock},scrollY:0,scrollTo(){},setTimeout(fn){ticks.push(fn);return ticks.length},clearTimeout(){},
  queueMicrotask,history:{pushState(v){this.state=v}},addEventListener(){},
  api:async (url,data)=>{
   if(url==='/questions')return questions;
   if(url==='/records')return records.slice();
   if(url.startsWith('/records?id='))return records.find(x=>url==='/records?id='+x.id);
   if(url==='/feedback'){if(data)feedback.push(data);return feedback}
   throw new Error(url);
  },
  uploadRecording:async(blob,meta,progress)=>{
   uploads.push(meta);progress(25);progress(100);
   if(failFirst){failFirst=false;throw new Error('网络中断')}
   const id='rec-'+uploads.length;
   records.unshift({...meta,id,createdAt:Date.now(),studentId:user.id,reviews:[]});
   return{id};
  }
 };
 context.window=context;
 vm.createContext(context);
 vm.runInContext(source('icons'),context);
 // Expose only in this isolated VM. The deployed script has no test hooks.
 vm.runInContext(source('student').replace(/}\)\(\);\s*$/, 'window.test={action,tick,syncLines,syncReport,read:()=>({page,session,db,submission,inputMuted}),finish};})();'),context);
 return {...context.test,elements,user,context,uploads,feedback,records,ticks,view:()=>elements.root.innerHTML,
  granted:()=>granted,deny:v=>{deny=v},advance:ms=>{clock+=ms},load:()=>context.startStudent(user)};
}
test('学员同意及点击后才请求录音，首页、全部题目和五门课程可访问',async()=>{
 const {context,user,load,view,granted,action,elements}=fixture();
 await context.startStudent({...user,acceptedAt:null});assert(!view());
 await context.startStudent({...user,role:'teacher'});assert(!view());
 await load();assert(view().includes(questions.length+' 道题'));assert(!view().includes('<script>'));
 const expected=[questions.length,...['综合分析','组织管理','人际沟通','应急应变'].map(c=>questions.filter(q=>q.cat===c).length),0];
 for(let i=0;i<=5;i++){
  await action('bank',String(i));assert(view().includes('单题题库'));
  assert.equal((view().match(/data-a="question:/g)||[]).length,expected[i]);
 }
 await action('go','basics');assert(view().includes('课程目录'));
 for(let c=0;c<5;c++){
  await action('eduOpen',String(c));await action('eduMenu',String(c));
  const n=(elements.sheet.innerHTML.match(/class="eduRow/g)||[]).length;
  assert(n>=3);
  for(let i=0;i<n;i++){
   await action('eduOpen',String(c),String(i));assert(view().includes('第 '+(i+1)+' 节'));assert(!view().includes('undefined'));
   if(view().includes('随堂小测'))await action('eduPick','0');
   if(c&&i===n-1)assert(view().includes('练习示例'));
  }
 }
 assert.equal(granted(),0);
});
test('仅本人记录，按老师能力观察绘图，点评时间可定位，反馈关联题目和作答',async()=>{
 const {load,action,view,elements,feedback}=fixture();await load();
 await action('go','history');assert(view().includes('已点评'));assert(!view().includes('report:bad'));
 await action('tab','2');assert(!view().includes('<iframe>'));
 assert(view().includes('studentSeries'));assert(view().includes('内容架构 · 稳定做到'));
 await action('point','0');assert(view().includes('内容架构 · 初步做到'));
 await action('ability','1');assert(!view().includes('studentSeries'));
 await action('report','attempt1');assert(view().includes('86 分'));assert(view().includes('mark:13'));assert(!view().includes('<iframe>'));
 elements.studentAudio.readyState=1;await action('mark','13');assert.equal(elements.studentAudio.currentTime,13);
 await action('flag','0');elements.fbText.value='请核实这一句';await action('sendFeedback');
 assert(feedback[0].text.includes('RG-028'));assert.equal(feedback[0].recordId,'attempt1');
 await action('go','mine');assert(view().includes('测试说明与撤回'));
});
test('单题拒绝权限不计时，断网可用相同编号重传，服务器确认后释放录音',async()=>{
 const {load,action,view,deny,elements,read,granted,uploads}=fixture();await load();
 await action('question','RG-028');assert(view().includes('4 分钟'));
 deny(true);await action('record');assert.equal(granted(),0);assert.equal(read().session,null);assert(elements.sheet.innerHTML.includes('麦克风未就绪'));
 deny(false);await action('record');assert.equal(granted(),1);assert(view().includes('录音中'));
 await action('submitCheck');assert(view().includes('网络中断'));assert(read().submission.blob.size>0);
 await action('retry');assert.equal(uploads.length,2);assert.equal(uploads[0].clientId,uploads[1].clientId);
 assert.equal(read().page,'report');assert(view().includes('作答回放'));assert.equal(read().submission,null);
});

// Find complete stems in the rendered order without reading the implementation's
// tentative question list. Seeing three headings alone is not a preview.
function shownStems(html){
 const plain=html.replace(/<[^>]*>|\s/g,'').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
 return questions.map(q=>({id:q.id,pos:plain.indexOf(q.body.replace(/\s/g,''))}))
  .filter(q=>q.pos!==-1).sort((a,b)=>a.pos-b.pos).map(q=>q.id);
}
async function previewPaper(t){
 await t.action('mock');
 assert.equal(t.read().page,'mock');
 assert.match(t.view(),/data-a="previewMock"/);assert.match(t.view(),/开始考试/);
 assert.doesNotMatch(t.view(),/data-a="examStart"|id="examElapsed"/);
 assert.deepEqual(shownStems(t.view()),[]);assert.equal(t.read().session,null);
 await t.action('previewMock');
 assert.equal(t.read().page,'mockPreview');
 assert.match(t.view(),/data-a="examStart"/);assert.match(t.view(),/开始思考与作答/);
 assert.doesNotMatch(t.view(),/id="examElapsed"|id="recordingState"|data-a="nextPart"/);
 const ids=shownStems(t.view());assert.equal(ids.length,3);assert.equal(t.read().session,null);
 return ids;
}

test('模考 3 题 15 分钟、切题和中途退出，意外中断须确认，关闭时无残留',async()=>{
 const t=fixture(),{load,action,view,read,advance,uploads,elements,finish,context}=t;await load();
 const ids=await previewPaper(t);assert.equal(t.granted(),0);advance(37000);await action('examStart');
 assert.equal(read().session.limit,900);assert.equal(new Set(read().session.qs).size,3);
 assert.equal(t.granted(),1);assert.deepEqual(Array.from(read().session.qs),ids);
 assert.deepEqual(shownStems(view()),[ids[0]]);
 await action('show3');assert(elements.sheet.innerHTML.includes('第 3 题'));assert.deepEqual(shownStems(elements.sheet.innerHTML),ids);await action('close');
 advance(60100);await action('nextPart');assert.deepEqual(shownStems(view()),[ids[1]]);
 advance(90100);await action('nextPart');assert.equal(read().session.marks.length,3);
 assert.deepEqual(shownStems(view()),[ids[2]]);advance(19800);assert.equal(t.granted(),1);
 await action('submitCheck');await action('finish');await action('retry');
 assert.equal(read().page,'report');assert(view().includes('模考复盘'));assert.deepEqual(Array.from(uploads.at(-1).marks),[0,60.1,150.2]);
 assert.equal(uploads.at(-1).duration,170);assert.deepEqual(Array.from(uploads.at(-1).qs),ids);
 await previewPaper(t);await action('examStart');await action('exit');await action('giveUp');assert(!read().session);assert.equal(uploads.length,2);
 await previewPaper(t);await action('examStart');await finish(true);assert(view().includes('意外中断'));assert.equal(uploads.length,2);
 context.stopStudent();assert(!view());assert(!read().submission);assert.equal(read().db.records.length,0);
});

test('模考计时达到 15 分钟时仅触发一次交卷，未答满三题不伪造分界',async()=>{
 const t=fixture(),{load,action,advance,uploads,tick,read}=t;await load();
 await previewPaper(t);advance(950000);tick();assert.equal(t.granted(),0);assert.equal(uploads.length,0);
 await action('examStart');advance(899999);tick();assert.equal(uploads.length,0);
 advance(1);tick();tick();
 await new Promise(r=>setImmediate(r));
 assert.equal(uploads.length,1);assert.equal(uploads[0].duration,900);assert.equal(uploads[0].mode,'mock');
 assert.deepEqual(Array.from(uploads[0].marks),[0]);assert(!read().session);
});

function sampleAI() {
 return {
  qid:'RG-028',status:'ready',at:Date.now(),asrModel:'转写器',reviewModel:'测试模型',
  segments:[{id:1,start:10.23,end:12.2,text:'小李，辛苦了。'},{id:2,start:15.75,end:18.83,text:'原岗值班我直接调。'}],
  report:{score:68,summary:'<img src=x> 先确认权限。',dimensions:[{name:'内容架构',level:5}],
   strengths:[{title:'体谅同事',reason:'注意到前期付出。',evidence:[1],next:'继续肯定投入。'}],
   gaps:[{title:'未经请示',reason:'未说明权限边界。',evidence:[2,33],next:'先找主管确认。'}],
   rules:[{name:'权限',level:0,reason:'不应自行调岗。',evidence:[2]}],
   edits:[{id:1,parts:[{kind:'keep',text:'小李，辛苦了。',reason:'肯定对方付出'}]},
    {id:2,parts:[{kind:'keep',text:'原岗值班',reason:'说清是哪类任务'},
     {kind:'delete',text:'我直接调。',reason:'调班需要主管批准'},
     {kind:'add',text:'要先请主管同意。',reason:'交代请示路径'}]}]
  }
 };
}
test('AI 逐句回听、引文片段、标色修改和完整稿，保留老师复评，反馈注明 AI',async()=>{
 const {load,action,view,records,elements,syncLines,feedback}=fixture();
 records[0].ai=[sampleAI()];await load();await action('report','attempt2');
 const html=view();
 assert(html.includes('老师点评'));assert(html.includes('AI 点评'));assert(html.includes('68 / 100'));
 assert(!html.includes('转写器')&&!html.includes('测试模型')&&!html.includes('aiModels'));
 assert(!html.includes('<img src=x>'));assert(html.includes('&lt;img src=x&gt;'));
 assert(html.includes('data-a="line:0:2"'));assert(html.includes('data-a="quote:0:2"'));assert(!html.includes('quote:0:33'));
 for(const k of ['keep','delete','add'])assert(html.includes('class="aiEdit '+k+'"'));
 assert(html.includes('原岗值班要先请主管同意。'));
 assert(!html.split('data-copy="1" hidden>')[1].split('</div>')[0].includes('我直接调'));
 const changes=[{dataset:{copy:'0'}},{dataset:{copy:'1'}}];
 elements.rewrite0={querySelectorAll:s=>s==='[data-copy]'?changes:[]};
 await action('rewrite','0','1');assert(changes[0].hidden);assert(!changes[1].hidden);
 for(const [key,reason] of [['0-0','肯定对方付出'],['1-1','调班需要主管批准'],['1-2','交代请示路径']]){
  await action('why','0',key);assert(elements.sheet.innerHTML.includes(reason));await action('close');
 }
 const audio=elements.studentAudio;
 Object.assign(audio,{readyState:1,paused:true,playbackRate:1,play:async()=>{audio.paused=false},pause:()=>{audio.paused=true}});
 const active=new Set();
 const line={classList:{toggle:(key,on)=>on?active.add(key):active.delete(key),contains:k=>active.has(k)},setAttribute(){},removeAttribute(){},parentElement:{classList:{contains:()=>false}},dataset:{start:'15.75',end:'18.83'}};
 elements.root.querySelectorAll=s=>s==='[data-sentence]'?[line]:[];
 await action('line','0','2');assert.equal(audio.currentTime,15.75);syncLines(audio);assert(active.has('isPlaying'));
 audio.currentTime=19;syncLines(audio);assert(!active.has('isHere'));assert(!audio.paused);
 await action('quote','0','2');assert.equal(audio.currentTime,15.75);audio.currentTime=18.84;syncLines(audio);assert(audio.paused);
 await action('aiFlag','0');elements.fbText.value='回听没有这句';await action('sendFeedback');
 assert.equal(feedback[0].recordId,'attempt2');assert(feedback[0].text.includes('AI 点评'));
});
test('转写不足不打零分，异常编辑不可伪造完整改写，AI 和教师观察分档独立',async()=>{
 const {load,records,view,action}=fixture();
 const x=sampleAI();x.report.score=null;x.report.rules[0].level=null;x.report.edits[1].parts[0].text='模型杜撰内容';
 records[0].ai=[x];records[1].ai=[sampleAI()];
 await load();await action('report','attempt2');
 assert(view().includes('依据不足，不计总分'));assert(!view().includes('练习估分 0'));assert(!view().includes('读完整稿'));
 await action('go','history');await action('tab','2');await action('source','1');
 assert(view().includes('内容架构 · 5/5'));assert(view().includes('aiScale'));
 await action('source','0');assert(view().includes('内容架构 · 稳定做到'));assert(!view().includes('aiScale'));
 for(const status of ['empty','failed','transcribing','reviewing','queued']){
  x.status=status;x.message='服务消息';await action('report','attempt2');
  assert(view().includes('服务消息'));assert(!view().includes('答得好的地方'));
 }
});
test('点评轮询只取本人当前作答，页面离开、关闭时拒绝旧响应',async()=>{
 const {load,context,records,elements,action,read,syncReport}=fixture();
 records[0].ai=[{qid:'RG-028',status:'queued'}];await load();await action('report','attempt2');
 elements.reviewPart0=fakeNode('reviewPart0');
 let reply;
 context.api=url=>new Promise(resolve=>{assert.equal(url,'/records?id=attempt2');reply=resolve});
 const pull=syncReport(true);await action('go','home');reply({...records[0],ai:[sampleAI()]});await pull;
 assert.equal(read().db.records[0].ai[0].status,'queued');
 await action('report','attempt2');const foreign=syncReport(true);
 reply({...records[0],studentId:'another',ai:[sampleAI()]});await foreign;assert.equal(read().db.records[0].ai[0].status,'queued');
 const done=syncReport(true);reply({...records[0],ai:[sampleAI()]});await done;
 assert(elements.reviewPart0.innerHTML.includes('AI 点评'));
 const last=syncReport(true);context.stopStudent();reply(records[0]);await last;assert.equal(read().db.records.length,0);
});
test('模考多题复用句子编号时，依据只定位本题，按整场绝对时间播放',async()=>{
 const {load,records,elements,view,action}=fixture();
 const a=sampleAI(),b=sampleAI();
 b.qid='ZH-001';b.segments=b.segments.map(s=>({...s,start:s.start+150,end:s.end+150}));
 Object.assign(records[0],{mode:'mock',duration:455,qs:['RG-028','ZH-001','ZZ-072'],marks:[0,150,300],versions:[1,1,1],ai:[a,b]});
 await load();await action('report','attempt2');
 assert(view().includes('data-a="line:1:2"'));assert(view().includes('data-a="quote:1:2"'));assert(!view().includes('data-a="line:2:1"'));
 elements.studentAudio.readyState=1;await action('quote','1','2');
 assert.equal(elements.studentAudio.currentTime,165.75);
});
test('我的账号显示完整 24 字用户名，旧账号可绑定，退出提示与登录方式一致',async()=>{
 const bound=fixture();bound.user.name=bound.user.username='第一小组'.repeat(6);
 await bound.load();assert.ok(bound.view().includes(bound.user.username));
 await bound.action('go','mine');
 assert.match(bound.view(),/studentIdentity/);assert.ok(bound.view().includes(bound.user.username));
 assert.doesNotMatch(bound.view(),/bindAccount|邀请码/);
 await bound.action('logout');assert.match(bound.elements.sheet.innerHTML,/用户名和密码/);
 const old=fixture();old.user.username=null;let linked=0;old.context.bindAccount=()=>linked++;
 await old.load();await old.action('go','mine');assert.match(old.view(),/设置用户名和密码/);
 await old.action('bindAccount');assert.equal(linked,1);
 await old.action('logout');assert.match(old.elements.sheet.innerHTML,/原登录码/);
 const css=fs.readFileSync(path.join(__dirname,'../public/student.css'),'utf8');
 assert.match(css,/\.studentIdentity h2,\.studentApp \.hello h1\s*\{[^}]*overflow-wrap:anywhere/)
});

function makePhone(ua='Mozilla/5.0 (iPhone) Kaikoulian-iOS'){
 const t=fixture(ua),c=t.context,doc=new EventTarget();
 c.document.addEventListener=doc.addEventListener.bind(doc);
 const visibility=hidden=>{c.document.hidden=hidden;doc.dispatchEvent(new Event('visibilitychange'))};
 c.navigator.audioSession={type:'auto'};
 const track={muted:false,stops:0,stop(){this.stops++}};
 const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
 let calls=0;
 c.navigator.mediaDevices.getUserMedia=async()=>{calls++;return stream};
 c.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
 c.speechSynthesis={speaking:false,getVoices:()=>[],speak(u){this.speaking=true;this.utterance=u},cancel(){this.speaking=false}};
 const delayed=new Map();let serial=100;
 c.setTimeout=(fn,ms)=>{delayed.set(++serial,{fn,ms});return serial};
 c.clearTimeout=id=>delayed.delete(id);
 c.run=ms=>{for(const [key,v] of [...delayed])if(v.ms===ms){delayed.delete(key);v.fn()}};
 return {...t,track,stream,c,visibility,calls:()=>calls,scheduled:ms=>[...delayed.values()].some(v=>v.ms===ms)};
}
test('首页、题库、课程及复盘重练先到单题看题页，朗读不占 4 分钟，点击作答才开麦',async()=>{
 const t=makePhone();await t.load();
 assert.match(t.view(),/开始练习/);assert.match(t.view(),/data-a="question:RG-028"/);
 for(const entry of ['home','bank','lesson','report']){
  await t.action('go','home');
  if(entry==='lesson'){
   await t.action('eduOpen','2');await t.action('eduPractice','2');
  }else{
   if(entry==='bank')await t.action('bank','0');
   if(entry==='report')await t.action('report','attempt2');
   await t.action('question','RG-028',entry);
  }
  assert.equal(t.read().page,'question');assert.equal(shownStems(t.view()).length,1);
  assert.match(t.view(),/开始思考与作答/);assert.match(t.view(),/data-a="record"/);
  assert.equal(t.read().session,null);assert.equal(t.calls(),0);
 }
 await t.action('speak','RG-028');assert(t.c.speechSynthesis.speaking);assert.equal(t.calls(),0);
 t.advance(72000);await t.action('record');assert.equal(t.read().session.limit,240);assert.equal(t.calls(),1);
 assert(!t.c.speechSynthesis.speaking);assert.doesNotMatch(t.view(),/data-a="speak:/);
 await t.action('speak','RG-028');assert(!t.c.speechSynthesis.speaking);
 t.advance(239999);t.tick();assert.equal(t.uploads.length,0);
 t.advance(1);t.tick();await new Promise(r=>setImmediate(r));
 assert.equal(t.uploads.length,1);assert.equal(t.uploads[0].duration,240);
 t.c.stopStudent();
});
test('iPhone 模考默认关闭开场读题，录音期间使用录放模式，交卷后恢复',async()=>{
 const t=makePhone();await t.load();await previewPaper(t);assert.equal(t.read().db.autoRead,false);
 assert(!t.c.speechSynthesis.speaking);assert.match(t.view(),/data-a="readAll"/);
 await t.action('readAll');assert(t.c.speechSynthesis.speaking);assert.equal(t.calls(),0);
 assert.equal(t.c.navigator.audioSession.type,'auto');
 const first=t.c.speechSynthesis.utterance;
 await t.action('examStart');assert.equal(t.c.speechSynthesis.speaking,false);assert.equal(t.calls(),1);
 first.onend();assert(!t.c.speechSynthesis.speaking,'迟到的朗读完成事件不能启动下一句');
 assert.doesNotMatch(t.view(),/data-a="readAll"|data-a="speak:/);
 await t.action('readAll');assert(!t.c.speechSynthesis.speaking);
 assert.equal(t.c.navigator.audioSession.type,'play-and-record');
 t.advance(3800);t.tick();assert.equal(t.read().page,'active');
 await t.action('finish');assert.equal(t.c.navigator.audioSession.type,'auto');assert.equal(t.uploads.length,1);
});
test('自动朗读限于看题页，暂时静音优先停止冲突播放，前台第 3 秒不退出，恢复后保留同一场',async()=>{
 const t=makePhone();await t.load();await t.action('mock');await t.action('toggle','autoRead');await t.action('previewMock');
 assert(t.c.speechSynthesis.speaking);assert.equal(t.calls(),0);assert.equal(t.read().session,null);
 await t.action('examStart');assert(!t.c.speechSynthesis.speaking);
 const run=t.read().session;
 t.c.speechSynthesis.speaking=true; // Simulate a platform speech engine resuming after cancel().
 t.advance(1300);t.track.muted=true;t.track.onmute();assert.equal(t.c.speechSynthesis.speaking,false);
 assert(t.scheduled(8000));
 t.advance(1850);t.c.run(1500);assert.equal(t.read().session,run);assert(t.read().inputMuted);
 t.advance(6149);t.track.muted=false;t.track.onunmute();t.c.run(8000);assert.equal(t.read().session,run);assert(!t.read().inputMuted);
 t.advance(2701);await t.action('nextPart');assert.deepEqual(Array.from(t.read().session.marks),[0,12]);
 assert.equal(t.uploads.length,0);t.c.stopStudent();
});
test('持续中断与设备真实结束都保留片段，不会自动交卷',async()=>{
 for (const event of ['mute','ended','inactive']){
  const t=makePhone();await t.load();await previewPaper(t);await t.action('examStart');t.advance(10000);
  if(event==='mute'){t.track.muted=true;t.track.onmute();t.c.run(8000)}
  else if(event==='ended')t.track.onended();else t.stream.oninactive();
  await new Promise(r=>setImmediate(r));
  assert.equal(t.uploads.length,0);assert.equal(t.read().submission.interrupted,true);
  assert(t.view().includes(event==='mute'?'连续 8 秒':'系统结束'));assert(t.read().submission.blob.size>0);
 }
});
test('Android 网页短暂启动失败只重试一次，不重复申请已拒绝的权限',async()=>{
 for(const name of ['NotReadableError','NotAllowedError']){
  const t=makePhone('Android');await t.load();await t.action('question','RG-028');let count=0;
  t.c.navigator.mediaDevices.getUserMedia=async opt=>{if(++count===1)throw Object.assign(Error(),{name});assert.equal(opt.audio.echoCancellation,false);return t.stream};
  const start=t.action('record');await new Promise(r=>setImmediate(r));t.c.run(450);await start;
  assert.equal(count,name==='NotReadableError'?2:1);assert.equal(!!t.read().session,name==='NotReadableError');t.c.stopStudent();
 }
});

test('不存在可绕过看题直接开麦的入口，缺题或已换版时不会开麦或重新抽卷',async()=>{
 const t=makePhone();await t.load();
 await t.action('record');await t.action('mock');await t.action('examStart');
 assert.equal(t.calls(),0);assert.equal(t.read().page,'mock');
 const bank=t.read().db.qs;
 t.read().db.qs=bank.slice(0,2);await t.action('mock');assert.doesNotMatch(t.view(),/data-a="previewMock"/);
 await t.action('previewMock');assert.equal(t.read().page,'mock');assert.equal(t.calls(),0);
 t.read().db.qs=bank;
 const ids=await previewPaper(t);
 t.read().db.qs=bank.map(q=>q.id===ids[1]?{...q,version:q.version+1}:q);
 await t.action('examStart');assert.equal(t.calls(),0);assert.equal(t.read().session,null);
 assert.match(t.elements.toast.textContent,/变化/);assert.equal(t.uploads.length,0);
 t.c.stopStudent();
});

function assertMicProblem(t,ids,action,message){
 const sheet=t.elements.sheet;
 assert(sheet.open);assert.match(sheet.innerHTML,/麦克风未就绪/);
 assert.match(sheet.innerHTML,message);assert.match(sheet.innerHTML,/没有开始计时/);
 assert(sheet.innerHTML.includes('data-a="'+action+'"'));assert.match(sheet.innerHTML,/重新尝试/);
 assert.match(sheet.innerHTML,/data-a="feedbackMic"/);
 assert.deepEqual(shownStems(t.view()),ids);
 assert.equal(t.read().session,null);assert.equal(t.read().submission,null);
 assert.equal(t.uploads.length,0);assert.equal(t.feedback.length,0);assert(!t.scheduled(45000));
 assert.equal(t.c.navigator.audioSession.type,'auto');
}
test('拒绝录音后保留本卷。故障反馈只预填设备、入口和分类，重试用原卷且不补算等待时长',async()=>{
 for(const [ua,device,help] of [
  ['iPhone Kaikoulian-iOS','iOS App',/iPhone/],
  ['Android Kaikoulian-Android\/2','安卓 App',/应用信息/],
  ['iPhone Safari','网页',/网站权限/]
 ]){
  const t=makePhone(ua);await t.load();const ids=await previewPaper(t);
  let attempts=0;
  t.c.navigator.mediaDevices.getUserMedia=async()=>{
   if(++attempts===1)throw Object.assign(Error('private diagnostic detail'),{name:'NotAllowedError'});
   return t.stream;
  };
  await t.action('examStart');assertMicProblem(t,ids,'examStart',help);
  await t.action('feedbackMic');
  const note=t.elements.fbText.value;assert(note.includes(device));assert.match(note,/模考.*denied/);
  assert.doesNotMatch(note,/private diagnostic|student-1|attempt2/);
  assert.equal(t.feedback.length,0);await t.action('close');assert.equal(t.feedback.length,0);
  t.advance(95000);
  await t.action('examStart');
  assert.deepEqual(Array.from(t.read().session.qs),ids);assert.equal(attempts,2);
  assert(!t.scheduled(45000));assert(!t.elements.sheet.open);
  t.advance(11000);await t.action('nextPart');
  assert.deepEqual(Array.from(t.read().session.marks),[0,11]);
  t.c.stopStudent();
 }
});
test('等待麦克风 45 秒后可重试，迟到的授权只会释放旧音轨，不打断新作答',async()=>{
 for(const mock of [false,true]){
  const t=makePhone();await t.load();
  if(!mock)await t.action('question','RG-028');
  const ids=mock?await previewPaper(t):['RG-028'],start=mock?'examStart':'record';
  let reply,calls=0,stopped=0;
  t.c.navigator.mediaDevices.getUserMedia=()=>++calls===1?new Promise(resolve=>{reply=resolve}):Promise.resolve(t.stream);
  const pending=t.action(start);
  assert.equal(calls,1,'应在点击当下请求麦克风');assert(t.scheduled(45000));
  await t.action(start);assert.equal(calls,1);assert.equal(t.read().session,null);
  t.advance(45000);t.c.run(45000);await pending;
  assertMicProblem(t,ids,start,/超时/);
  await t.action(start);const run=t.read().session;assert.deepEqual(Array.from(run.qs),ids);
  reply({getTracks:()=>[{stop(){stopped++}}]});await new Promise(r=>setImmediate(r));
  assert.equal(stopped,1);assert.equal(t.track.stops,0);assert.equal(t.read().session,run);
  assert.equal(t.c.navigator.audioSession.type,'play-and-record');
  t.advance(3000);await t.action('finish');
  assert.equal(t.uploads.length,1);assert.equal(t.uploads[0].duration,3);
  assert.equal(t.track.stops,1);t.c.stopStudent();
 }
});
test('授权返回时页面在后台，释放麦克风并保留题目和重试提示，回前台不会自动开录',async()=>{
 for(const mock of [false,true]){
  const t=makePhone();await t.load();
  if(!mock)await t.action('question','RG-028');
  const ids=mock?await previewPaper(t):['RG-028'],start=mock?'examStart':'record';
  let reply;
  const capture=t.c.navigator.mediaDevices.getUserMedia;
  t.c.navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{reply=resolve});
  const pending=t.action(start);t.visibility(true);reply(t.stream);await pending;
  assert.equal(t.track.stops,1);t.c.navigator.mediaDevices.getUserMedia=capture;
  t.advance(61000);t.visibility(false);
  assert.equal(t.calls(),0);assertMicProblem(t,ids,start,/授权期间.*后台/);
  await t.action(start);assert.equal(t.calls(),1);assert.deepEqual(Array.from(t.read().session.qs),ids);
  assert(!t.elements.sheet.open);t.c.stopStudent();
 }
});
test('设备返回已结束的音轨时不进入作答，麦克风提示与拒绝授权分开',async()=>{
 const t=makePhone();await t.load();await t.action('question','RG-028');
 t.track.readyState='ended';await t.action('record');
 assertMicProblem(t,['RG-028'],'record',/录音通道未能启动/);
 assert.equal(t.track.stops,1);await t.action('feedbackMic');
 assert.match(t.elements.fbText.value,/iOS App.*单题.*input/);assert.equal(t.feedback.length,0);
 t.c.stopStudent();
});

// Exercise the production bindings, including pending uploads. No actual media,
// microphone or user data are needed to simulate browser clock/metadata events.
async function replayFixture({ua='iPhone Kaikoulian-iOS',duration=0,length=25,readyState=1,mock=false,pending=false}={}){
 const f=fixture(),el=f.elements,c=f.context;
 c.navigator.userAgent=ua;
 let nextFrame=0;
 const frames=new Map();
 c.requestAnimationFrame=fn=>{frames.set(++nextFrame,fn);return nextFrame};
 c.cancelAnimationFrame=id=>frames.delete(id);
 const runFrame=()=>{const batch=[...frames.values()];frames.clear();batch.forEach(fn=>fn(16))};
 const r=f.records[0];r.duration=length;
 r.ai=[sampleAI()];
 r.ai[0].segments=[{id:1,start:1,end:6,text:'第一句。'},{id:2,start:6,end:13,text:'第二句。'},{id:3,start:13,end:24.9,text:'第三句。'}];
 if(mock)Object.assign(r,{mode:'mock',qs:['RG-028','ZH-001','ZZ-001'],marks:[0,300,605],versions:[1,1,1]});
 await f.load();
 const events=id=>{
  const node=fakeNode(id),target=new EventTarget();
  for(const k of ['addEventListener','removeEventListener','dispatchEvent'])node[k]=target[k].bind(target);
  node.setAttribute=(k,v)=>{node[k]=v};node.style.setProperty=(k,v)=>{node.style[k]=v};
  node.fire=k=>node.dispatchEvent(new Event(k));
  return node;
 };
 for(const id of ['studentAudio','replayPanel','replayToggle','replaySeek','replayNow','replayTotal','audioError','rates'])el[id]=events(id);
 const a=el.studentAudio;
 Object.assign(a,{currentTime:0,paused:true,ended:false,readyState,duration,controls:true,
  play:async()=>{a.paused=false;a.ended=false;a.fire('play');a.fire('playing')},
  pause:()=>{a.paused=true;a.fire('pause')}
 });
 el.replayPanel.hidden=true;
 if(pending){
  await f.action('question','RG-028');await f.action('record');
  f.advance(length*1000);await f.finish(true);
 }else await f.action('report',r.id);
 return {...f,a,bar:el.replaySeek,toggle:el.replayToggle,panel:el.replayPanel,now:el.replayNow,total:el.replayTotal,
  runFrame,frames,time:t=>{a.currentTime=t;a.fire('timeupdate')}};
}

test('iOS 25 秒原录音与 Android WebM 在媒体时长缺失或只有首片时，时钟、原句、进度条同步',async()=>{
 for(const [ua,duration] of [['Kaikoulian-iOS',0],['Android',Infinity],['iPhone',NaN],['iPhone',.75]]){
  const {a,panel,bar,now,total,toggle,time,action,frames,runFrame,context}=await replayFixture({ua,duration});
  assert.equal(a.controls,false);assert.equal(panel.hidden,false);assert.equal(bar.max,'25');assert.equal(total.textContent,'00:25');
  toggle.fire('click');time(1.25);assert.equal(now.textContent,'00:01');assert.equal(+bar.value,1.25);
  a.currentTime=6.25;runFrame();assert.equal(now.textContent,'00:06');assert.equal(+bar.value,6.25);
  assert.equal(bar.style['--played'],'25%');
  await action('line','0','3');assert.equal(a.currentTime,13);assert.equal(now.textContent,'00:13');
  assert.equal(+bar.value,13);assert.equal(bar.style['--played'],'52%');
  for(const k of [1,2]){await action('speed',String(k));a.fire('ratechange');assert.equal(a.playbackRate,[1,1.5,2][k]);assert.equal(+bar.value,13)}
  runFrame();runFrame();assert.equal(+bar.value,13,'no fake progress while waiting for audio');
  toggle.fire('click');assert(a.paused);assert.equal(frames.size,0);
  assert.equal(toggle['aria-label'],'播放录音');context.stopStudent();
 }
});
test('播放中拖动不会被 timeupdate 拉回，松开后跳转并取消引文自动停播',async()=>{
 const {a,bar,now,time,action,context}=await replayFixture();
 await action('quote','0','2');assert.equal(a.currentTime,6);
 bar.fire('pointerdown');bar.value='12.5';bar.fire('input');
 time(7);assert.equal(+bar.value,12.5);assert.equal(now.textContent,'00:12');
 bar.fire('pointerup');bar.fire('change');assert.equal(a.currentTime,12.5);
 time(13.1);assert(!a.paused);assert.equal(+bar.value,13.1);
 a.pause();bar.value='2.5';bar.fire('input');assert.equal(a.currentTime,2.5);assert(a.paused);
 bar.fire('pointerdown');bar.value='16';bar.fire('input');bar.fire('pointercancel');assert.equal(+bar.value,2.5);
 context.stopStudent();
});
test('尚未读取媒体信息时最后一次操作生效，退出后不被旧事件覆盖',async()=>{
 const {a,action,bar,now,total,frames,context}=await replayFixture({readyState:0,duration:NaN});
 await action('line','0','2');bar.value='17.7';bar.fire('input');assert.equal(now.textContent,'00:17');
 a.readyState=1;a.duration=24.3;a.fire('loadedmetadata');assert.equal(a.currentTime,17.7);
 assert.equal(total.textContent,'00:25');assert.equal(+bar.max,24.3);
 await action('backReport');assert.equal(frames.size,0);
 const old=bar.value;a.currentTime=1;a.fire('timeupdate');assert.equal(bar.value,old);
 context.stopStudent();
});
test('模考分题使用整场时间，15 分钟结束后可从头重播',async()=>{
 const {a,action,bar,total,now,toggle,context}=await replayFixture({length:900,mock:true,duration:Infinity});
 await action('seek','2');assert.equal(+bar.value,605);assert.equal(now.textContent,'10:05');
 assert.equal(total.textContent,'15:00');a.currentTime=899.85;a.ended=true;a.paused=true;a.fire('ended');
 assert.equal(+bar.value,900);assert.equal(now.textContent,'15:00');assert.equal(toggle['aria-label'],'重新播放录音');
 toggle.fire('click');assert.equal(a.currentTime,0);assert(!a.paused);assert.equal(now.textContent,'00:00');
 context.stopStudent();
});
test('中断后本机暂存的录音使用同一控件，播放与定位都不会提交录音',async()=>{
 const {a,now,total,bar,toggle,time,uploads,view,context}=await replayFixture({pending:true,length:8});
 assert.match(view(),/录音意外中断/);assert.match(view(),/replaySeek/);assert.equal(total.textContent,'00:08');
 toggle.fire('click');time(3.5);assert.equal(now.textContent,'00:03');
 assert.equal(+bar.value,3.5);bar.value='6.8';bar.fire('input');assert.equal(a.currentTime,6.8);
 toggle.fire('click');assert(a.paused);assert.equal(uploads.length,0);context.stopStudent();
});

test('授权后音轨列表为空时不能开始计时或上传，可保留原卷重试',async()=>{
 const t=makePhone();await t.load();const ids=await previewPaper(t);
 const old=t.stream.getAudioTracks;t.stream.getAudioTracks=()=>[];
 await t.action('examStart');assertMicProblem(t,ids,'examStart',/录音通道未能启动/);
 assert.equal(t.track.stops,1);assert.equal(t.uploads.length,0);
 t.stream.getAudioTracks=old;await t.action('examStart');
 assert.deepEqual(Array.from(t.read().session.qs),ids);t.c.stopStudent();
});

test('提交后暂存并可停止排队，原编号重试，确认后清除，意外中断片段未经确认不暂存',async()=>{
 const t=fixture(),saved=[],removed=[];
 const {load,action,view,read,context,finish,elements}=t;
 context.uploadCache={
  restore:async()=>null,
  save:async(blob,meta)=>{saved.push(meta.clientId);return {id:1}},
  remove:async id=>removed.push(id)
 };
 for(const id of ['uploadStatus','uploadProgress','pauseUpload'])elements[id]=fakeNode(id);
 await load();await action('question','RG-028');await action('record');await finish(true);
 assert.equal(saved.length,0);assert.match(view(),/意外中断/);
 const upload=context.uploadRecording;
 context.uploadRecording=async(blob,meta,progress,stage)=>{
  stage('正在排队，目前排在第 5 位',true);
  return new Promise((_,reject)=>{context.cancelUpload=()=>reject(Error('已停止等待'))})
 };
 const waiting=action('retry');await new Promise(r=>setImmediate(r));
 assert.equal(elements.pauseUpload.hidden,false);assert.match(elements.uploadStatus.textContent,/第 5 位/);
 await action('pauseUpload');await waiting;
 assert.equal(read().submission.uploading,false);assert.match(view(),/本机加密暂存/);
 context.uploadRecording=upload;
 await action('retry');await action('retry');
 assert.equal(read().page,'report');assert.deepEqual(saved,[t.uploads[0].clientId]);assert.deepEqual(removed,[1]);
});
test('刷新后只回听待确认录音，点击才重交，若服务器已保存不重复显示。丢弃也会清理暂存',async()=>{
 for(const discard of [false,true]){
  const {context,load,action,read,view,records}=fixture();
  const removed=[],uploads=[];
  const meta={clientId:'pending-id',mode:'single',duration:8,qs:['RG-028'],marks:[0],versions:[1]};
  context.uploadCache={
   restore:async()=>({blob:new Blob(['pending']),meta,cached:{id:7}}),
   remove:async id=>removed.push(id)
  };
  context.uploadRecording=async(_,m)=>{uploads.push(m.clientId);return {id:records[0].id}};
  await load();
  assert.equal(read().page,'upload');assert.match(view(),/上次交卷未收到确认/);
  assert.equal(uploads.length,0);
  if(discard){await action('discard');await action('discardYes');assert.equal(read().page,'history')}
  else{await action('retry');assert.equal(read().page,'report')}
  assert.equal(read().db.records.filter(r=>r.id===records[0].id).length,1);
  assert.deepEqual(removed,[7]);assert.deepEqual(uploads,discard?[]:['pending-id'])
 }
});
test('考生端展示每日练习额度进度，额度用尽后禁止开麦作答',async()=>{
 const t=fixture();
 const origApi=t.context.api;
 let quota={day:'2026-12-18',used:120,limit:120,remaining:0,resetAt:Date.now()+3600000};
 t.context.api=async(url,data)=>url==='/quota'?quota:origApi(url,data);
 await t.load();
 assert.match(t.view(),/今日练习额度/);assert.match(t.view(),/120<\/b><span> \/ 120 题次/);assert.match(t.view(),/今日已达上限/);
 await t.action('question','RG-028');
 assert.match(t.view(),/今日额度已用完/);assert.doesNotMatch(t.view(),/data-a="record"/);
 await t.action('record');
 assert.equal(t.granted(),0);assert.equal(t.read().session,null);
 await t.action('mock');
 assert.match(t.view(),/今日额度已用完/);assert.doesNotMatch(t.view(),/data-a="previewMock"/);
 // 仅剩 2 题次时允许单题但禁止模考
 quota={day:'2026-12-18',used:118,limit:120,remaining:2,resetAt:Date.now()+3600000};
 await t.action('refresh');
 assert.match(t.view(),/剩余额度不足本次模考/);assert.doesNotMatch(t.view(),/data-a="previewMock"/);
 await t.action('question','RG-028');
 assert.match(t.view(),/data-a="record"/);
 t.context.stopStudent();
});
test('同题复刷展示「与上次练习对比」卡片，80 分无欠缺展示正向放行条，欠缺展示预计提分',async()=>{
 const t=fixture();
 const prev=sampleAI();
 prev.report.levelScale=5;prev.report.score=68;
 prev.report.rules=[{name:'权限',level:2,reason:'偏浅',evidence:[1]}];
 prev.report.gaps=[{title:'未经请示',ruleName:'权限',potentialGain:7.5,reason:'未说明权限边界。',evidence:[2],next:'先找主管确认。'}];
 t.records[0].ai=[prev];
 // 新建同题第二次提交（86分、无欠缺、带 followUp）
 const nextAi=sampleAI();
 nextAi.report.levelScale=5;nextAi.report.score=86;
 nextAi.report.rules=[{name:'权限',level:4,reason:'出彩',evidence:[1]}];
 nextAi.report.gaps=[];nextAi.report.edits=[];
 nextAi.report.followUp='上次建议补的请示路径这次说得很清楚，继续保持！';
 t.records.unshift({id:'attempt3',studentId:t.records[0].studentId,mode:'single',qs:['RG-028'],versions:[1],marks:[0],duration:140,createdAt:Date.now()+60000,reviews:[],ai:[nextAi]});
 await t.load();
 await t.action('report','attempt3');
 const h3=t.view();
 assert.match(h3,/与上次练习对比/);assert.match(h3,/上次 68 分 → 本次 86 分/);assert.match(h3,/\+18 分/);
 assert.match(h3,/权限：基本到位 → 出彩/);assert.match(h3,/上次建议补的请示路径这次说得很清楚/);
 assert.match(h3,/已达考场高分水准/);assert.doesNotMatch(h3,/这次的欠缺/);
 // 查看第一次报告应展示预计提分标签
 await t.action('report','attempt2');
 assert.match(t.view(),/对应「权限」· 补齐约 \+7\.5 分/);
 t.context.stopStudent();
});
