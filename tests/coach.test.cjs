'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {loadBank}=require('../lib/bank.cjs');
const {coach}=require('../lib/coach.cjs');
const bank=loadBank();
const question={...bank.find(q=>q.id==='RG-028'),history:[{by:'PRIVATE_TEACHER_NOTE'}]};
const segments=[
 {id:11,start:345.3,end:350.2,text:'小周，我知道你为这事忙了三天。',studentId:'PRIVATE_USER'},
 {id:23,start:350.2,end:357.3,text:'咱们现在全部推倒重来吧。'},
 {id:42,start:357.3,end:360,text:'嗯嗯，好吧。'}
];
const config={key:'PRIVATE_KEY',url:'https://api.deepseek.com/chat/completions',model:'deepseek-flash'};
function sample(){
 return {
  summary:'你能回应小周的辛苦。先弄清需要调整的范围，再决定谁改哪一部分。',
  score:100,
  dimensions:[{name:'对策落地',level:1},{name:'审题聚焦',level:3}],
  rules:question.rubric.rules.map((r,i)=>({n:i+1,level:i===0?2:i===1?1:0,evidence:i<2?[11]:[],reason:i<2?'当面回应小周的辛苦。':'本次未听到。'})).reverse(),
  strengths:[{title:'有具体对象',reason:'点出小周已付出的时间，回应白忙的担心。',next:'请他先说最难返工的事项。',evidence:[11,11]}],
  gaps:[{title:'没核实变动范围',reason:'全盘返工会带来额外成本。',evidence:[23],next:'先问清什么能留。'}],
  revisions:[{id:23,after:'咱们现在一起理一理，什么要改、什么能留？',reason:'逐一核对，尽量保留可用材料。'},{id:42,after:'',reason:'省去口头填充词。'}]
 }
}
function response(value){return Response.json({choices:[{message:{content:typeof value==='string'?value:JSON.stringify(value)}}]})}
function run(send,options={}){return coach({question,segments,config,fetch:send,...options})}
test('逐条按提交版本的权重计分，原句证据和改写可无损还原，发送内容限于本题',async()=>{
 const ai=sample();
 const r=await run(async(url,options)=>{
  assert.equal(url,config.url);assert.equal(options.redirect,'error');
  const body=JSON.parse(options.body),data=JSON.parse(body.messages[1].content);
  assert.equal(options.headers.Authorization,'Bearer PRIVATE_KEY');
  assert.doesNotMatch(options.body,/PRIVATE_|reviewer|sourceUrl|history|trial|studentId/);
  assert.deepEqual(data.answer,segments.map(({id,text})=>({id,text})));
  assert.equal(data.rules.length,question.rubric.rules.length);assert.equal(body.thinking.type,'disabled');
  assert.equal(body.response_format.type,'json_object');
  return response(ai)
 });
 const [one,two]=question.rubric.rules;
 assert.equal(r.score,one.weight+two.weight/2);
 assert.deepEqual(r.rules.map(t=>t.name),question.rubric.rules.map(t=>t.title));
 assert.deepEqual(r.strengths[0].evidence,[11]);
 assert.equal(r.edits.length,3);
 for(const [i,edit] of r.edits.entries()){
  const s=segments[i];assert.equal(edit.id,s.id);
  assert.equal(edit.parts.filter(p=>p.kind!=='add').map(p=>p.text).join(''),s.text);
  assert.equal(edit.parts.filter(p=>p.kind!=='delete').map(p=>p.text).join(''),ai.revisions.find(x=>x.id===s.id)?.after??s.text);
  assert.ok(edit.parts.every(p=>p.reason.length>0))
 }
 assert.deepEqual(r.edits[1].parts.map(x=>x.kind),['keep','delete','add']);
 assert.deepEqual(r.edits[2].parts.map(x=>x.kind),['delete'])
});
test('百炼兼容请求，转写缺失不给伪总分，空 JSON 只纠错一次',async()=>{
 const ai=sample();const idx=Math.min(3,ai.rules.length-1);const ruleN=ai.rules[idx].n;
 ai.rules[idx]={n:ruleN,level:null,reason:'转写缺失，依据不足。',evidence:[]};
 let calls=0;
 const result=await run(async(_,o)=>{
  const body=JSON.parse(o.body);assert.equal(body.enable_thinking,false);assert.equal(body.thinking,undefined);
  return response(++calls===1?'   ':JSON.stringify(ai))
 },{config:{...config,url:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',model:'qwen-plus'}});
 assert.equal(calls,2);assert.equal(result.score,null);assert.equal(result.rules[ruleN-1].level,null)
});
test('不存在的句子、错位细则、伪造原文和越界能力都不能写入报告',async()=>{
 for(const mutate of [a=>a.rules.pop(),a=>a.rules[0].n=1,a=>a.rules[a.rules.length-1].evidence=[],a=>a.strengths[0].evidence=[1],a=>a.revisions[0].id=1,a=>a.revisions[0].id=42,a=>a.dimensions[0].level=9]){
  let calls=0;const ai=sample();mutate(ai);
  await assert.rejects(run(async()=>{calls++;return response(ai)}),/COACH_/);
  assert.equal(calls,2)
 }
});
test('请求中止、错误和非法地址不回传密钥、响应正文或考生原话',async()=>{
 const c=new AbortController();let count=0;
 const fake=async()=>{count++;return new Response('PRIVATE_KEY', {status:401})};
 for(const url of ['http://api.deepseek.com/chat/completions','https://api.deepseek.com.example.org/chat/completions',config.url+'?key=PRIVATE_KEY']){
  await assert.rejects(run(fake,{config:{...config,url}}),{code:'COACH_CONFIG'})
 }
 c.abort('PRIVATE_KEY');
 await assert.rejects(run(fake,{signal:c.signal}),{code:'COACH_ABORTED'});assert.equal(count,0);
 await assert.rejects(run(fake),{code:'COACH_HTTP_401',message:'COACH_HTTP_401'});assert.equal(count,1);
 await assert.rejects(run(async()=>{throw new Error('PRIVATE_KEY')}),{message:'COACH_NETWORK'});
 await assert.rejects(run(async()=>response('{"PRIVATE_KEY":')), {message:'COACH_FORMAT'})
});
test('连续插入、删除、Unicode、长句或多段修订不丢原文',async()=>{
 const examples=[['你好','你真的好'],['非常非常好！','非常好！'],['🌳𠮷和绿地','🌳𠮷和草地。'],['我原则说了很多话。','我们制定计划。'],['我'.repeat(1200),'你'.repeat(1200)],[' 你好 ','你好'],['好。','请听我说好。']];
 for(const [source,after] of examples){
  const input=structuredClone(segments);input[1].text=source;
  const ai=sample();ai.revisions[0].after=after;
  const r=await run(async()=>response(ai),{segments:input});
  assert.equal(r.edits[1].parts.filter(p=>p.kind!=='add').map(p=>p.text).join(''),source);
  assert.equal(r.edits[1].parts.filter(p=>p.kind!=='delete').map(p=>p.text).join(''),after);
 }
});

test('上游暂时限流、超时和服务异常可与凭证错误区分',async()=>{
 for(const [status,code] of [[429,'COACH_RATE_LIMIT'],[408,'COACH_TIMEOUT'],[503,'COACH_UPSTREAM'],[401,'COACH_HTTP_401']]){
  await assert.rejects(run(async()=>new Response('PRIVATE_KEY',{status})),{code,message:code})
 }
});

test('顶级考官 5 档赋分、动态 5 项观察点及红线边界封顶',async()=>{
 const q5={
  id:'ZH-999',cat:'综合分析',kind:'真题',title:'基层减负｜防形式主义',
  body:'近年来部分基层单位在推进数字化政务过程中出现指尖上的形式主义，要求社区干部每日多平台重复填表打卡，群众线下办事反而无人接待。对此你怎么看？',
  rubric:{
   id:'ZH-999',
   focus:'考察透过数字化表象看基层治理实效的站位与破局思维。',
   boundary:'允许结合基层走访案例展开。',
   scoring:'5 档赋分',decision:'严格循证',
   redlines:['将数字化一棍子打死','推诿指责上级或基层干部懒政'],
   rules:[
    {title:'政治站位与破题定调',weight:20,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'直击危害与群众痛点',weight:20,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'深挖考核与权责成因',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'分类施策与平台整合',weight:20,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'长效监督与回归服务',weight:15,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'}
   ]
  }
 };
 const longSegs=[
  {id:1,start:0,end:12,text:'指尖上的形式主义本质上是重留痕轻实效的政绩观错位，既消耗了基层干部精力，又让窗口群众办事遇冷。'},
  {id:2,start:12,end:28,text:'究其根源，一是部门条块分割导致数据不互通，二是考核过度依赖线上打卡率而非群众满意度。'},
  {id:3,start:28,end:45,text:'整改上应清理合并重复政务应用，推行一次采集多方共享，同时把群众办结体验纳入实绩考核，让干部回到一线服务。'}
 ];
 // 1) Normal 5-level scoring: [4, 3, 2, 1, 0] => 20*1 + 20*0.8 + 25*0.55 + 20*0.25 + 15*0 = 54.75 -> 55
 const normalPayload={
  validity:'normal',flags:[],capReason:'',
  summary:'站位准确，能从政绩观和数据孤岛剖析问题。',
  dimensions:[{name:'审题聚焦',level:4},{name:'原因拆解',level:3}],
  rules:[
   {n:1,level:4,evidence:[1],reason:'定调准确。'},
   {n:2,level:3,evidence:[1],reason:'点出干部和群众两头受损。'},
   {n:3,level:2,evidence:[2],reason:'提到条块分割和考核导向。'},
   {n:4,level:1,evidence:[3],reason:'提出整合应用但缺落地责任主体。'},
   {n:5,level:0,evidence:[],reason:'未展开长效监督机制。'}
  ],
  strengths:[{title:'破题精准',reason:'直指政绩观错位。',next:'可补充具体场景。',evidence:[1]}],
  gaps:[{title:'对策偏宏观',reason:'缺少牵头部门与节点。',next:'明确政数局牵头清理清单。',evidence:[3]}],
  revisions:[{id:3,after:'整改上应由政数部门牵头清理合并重复应用，建立数据共享清单。',reason:'补齐责任主体。'}]
 };
 const r1=await coach({question:q5,segments:longSegs,config,fetch:async(_,o)=>{
  const data=JSON.parse(JSON.parse(o.body).messages[1].content);
  assert.deepEqual(data.redlines,q5.rubric.redlines);
  assert.equal(data.kind,'真题');
  return response(normalPayload);
 }});
 assert.equal(r1.levelScale,5);
 assert.equal(r1.validity,'normal');
 assert.equal(r1.score,54.8);

 // 2) Hard validity gate: abusive -> 0分, empty edits
 const abusivePayload={
  ...normalPayload,validity:'abusive',flags:[],capReason:'出现侮辱谩骂言辞',revisions:[],
  strengths:[],gaps:[{title:'触发红线',reason:'言语失当。',next:'保持公职礼仪。',evidence:[1]}],
  rules:normalPayload.rules.map(x=>({...x,level:0,evidence:[]}))
 };
 const r2=await coach({question:q5,segments:[{id:1,start:0,end:3,text:'这破题目真垃圾，考官都是傻瓜。'}],config,fetch:async()=>response(abusivePayload)});
 assert.equal(r2.validity,'abusive');
 assert.equal(r2.score,0);
 assert.deepEqual(r2.edits,[]);

 // 3) Deterministic copy_stem gate even if model over-scores
 const copySegs=[{id:1,start:0,end:15,text:'近年来部分基层单位在推进数字化政务过程中出现指尖上的形式主义，要求社区干部每日多平台重复填表打卡，群众线下办事反而无人接待。'}];
 const r3=await coach({question:q5,segments:copySegs,config,fetch:async()=>response({
  ...normalPayload,strengths:[],gaps:[{title:'照搬题干',reason:'未展开。',next:'给出观点。',evidence:[1]}],revisions:[],
  rules:normalPayload.rules.map(x=>({...x,level:4,evidence:[1]}))
 })});
 assert.equal(r3.validity,'copy_stem');
 assert.ok(r3.score<=10);

 // 4) Soft caps: soft_redline <= 45, generic_template <= 58, too_short <= 25 / <= 10
 const rSoft=await coach({question:q5,segments:longSegs,config,fetch:async()=>response({
  ...normalPayload,flags:['soft_redline'],capReason:'提出违规敷衍做法',
  rules:normalPayload.rules.map(x=>({...x,level:4,evidence:[1]}))
 })});
 assert.equal(rSoft.score,45);
 assert.equal(rSoft.capApplied,45);

 const rTemplate=await coach({question:q5,segments:longSegs,config,fetch:async()=>response({
  ...normalPayload,flags:['generic_template'],capReason:'套话偏重',
  rules:normalPayload.rules.map(x=>({...x,level:4,evidence:[1]}))
 })});
 assert.equal(rTemplate.score,58);

 const rShort=await coach({question:q5,segments:[{id:1,start:0,end:4,text:'我认为应该加强整改。'}],config,fetch:async()=>response({
  ...normalPayload,strengths:[],gaps:[{title:'篇幅过短',reason:'未展开。',next:'分层作答。',evidence:[1]}],revisions:[],
  rules:normalPayload.rules.map(x=>({...x,level:3,evidence:[1]}))
 })});
 assert.ok(rShort.flags.includes('too_short'));
 assert.ok(rShort.score<=10);
});

test('答题时长、语速与语气助词/口头禅精准识别，1 分钟短答触发控时提醒与限分',async()=>{
 const {analyzeFillers}=require('../lib/coach.cjs');
 // 1) 精准识别语气词与口头禅，不误伤“金额、额外”等正常词
 const fillerStats=analyzeFillers([
  {id:1,start:0,end:15,text:'嗯，各位考官好，关于这笔金额和额外补贴的问题，呃，我谈几点看法。'},
  {id:2,start:16,end:35,text:'然后我觉得首先要核实情况，然后就是说要加强监管，然后还要建立机制，啊，然后做好反馈，就是说落到实处。'}
 ],52);
 assert.equal(fillerStats.hesitationCount,3); // 嗯 + 呃 + 啊，不含“金额/额外”的额
 assert.equal(fillerStats.items.find(x=>x.word==='然后').count,4);
 assert.equal(fillerStats.items.find(x=>x.word==='就是说').count,2);
 assert.equal(fillerStats.items.find(x=>x.word==='额'),undefined);
 assert.equal(fillerStats.heavy,true);

 // 2) 综合分析仅开口 52 秒且含高频口头禅 -> duration_short + filler_heavy + 分数封顶 <= 68
 const qZh={
  id:'ZH-888',cat:'综合分析',kind:'真题',title:'基层治理｜时长测试',
  body:'近年来部分社区推进互助养老服务但群众参与度不高，对此你怎么看？',
  rubric:{
   id:'ZH-888',focus:'考察分析与落地能力',boundary:'允许多路径',scoring:'5档',decision:'循证',
   redlines:['空喊口号'],
   rules:[
    {title:'破题定调',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'原因剖析',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'对策落地',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'长效保障',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'}
   ]
  }
 };
 const oneMinSegs=[
  {id:1,start:10,end:32,text:'嗯，互助养老是个好探索，呃，然后目前参与度低主要是大家担心安全责任不清，然后缺乏激励机制。'},
  {id:2,start:36,end:62,text:'然后我建议由社区牵头明确权责清单，啊，然后引入时间银行积分兑换服务，提高大家参与积极性。'}
 ];
 const payloadResp={
  validity:'normal',flags:[],capReason:'',
  deliveryComment:'有效开口仅 00:52，明显短于综合分析建议的 2分30秒–3分30秒，导致剖析偏浅；且多次出现“然后”和“嗯/呃”，建议用序数词衔接。',
  summary:'方向正确但展开明显不足。',
  dimensions:[{name:'审题聚焦',level:3}],
  rules:[1,2,3,4].map(n=>({n,level:4,evidence:[1,2],reason:'提到要点。'})),
  strengths:[{title:'抓到权责问题',reason:'指出安全顾虑。',evidence:[1],next:'展开保险兜底方案。'}],
  gaps:[{title:'展开不够充分',reason:'时长过短缺少细节。',evidence:[2],next:'补充具体落地分工。'}],
  revisions:[{id:1,after:'互助养老是值得肯定的探索，当前参与度不高主要源于安全权责不清与激励不足。',reason:'删去“嗯、呃、然后”等口语填充词。'}]
 };
 const rShort=await coach({question:qZh,segments:oneMinSegs,config,fetch:async(_,o)=>{
  const sent=JSON.parse(JSON.parse(o.body).messages[1].content);
  assert.equal(sent._delivery,undefined);
  assert.equal(sent.delivery.speakingSeconds,52);
  assert.equal(sent.delivery.paceStatus,'severe_short');
  assert.equal(sent.delivery.longPauses,1);
  assert.ok(sent.delivery.fillers.some(x=>x.word==='然后'&&x.count===4));
  return response(payloadResp);
 }});
 assert.ok(rShort.flags.includes('duration_short'));
 assert.ok(rShort.flags.includes('filler_heavy'));
 assert.equal(rShort.score,68);
 assert.equal(rShort.delivery.speakingSeconds,52);
 assert.equal(rShort.delivery.longPauses,1);
 assert.match(rShort.delivery.comment,/00:52/);

 // 3) 2 分 45 秒黄金时长且无口头禅 -> 不触发限分
 const goodSegs=[
  {id:1,start:5,end:85,text:'社区互助养老通过低龄老人帮扶高龄老人，精准回应了基层居家养老照护人手不足的痛点，既减轻家庭照护负担，又让低龄老人发挥余热。当前参与度不高，一方面是安全权责边界模糊，帮扶者担心出现意外扯皮；另一方面是缺乏持续激励和专业培训，难以单靠热情维系。'},
  {id:2,start:86,end:170,text:'破解这一困境需要社区、物业和民政部门协同发力。第一，由社区牵头制定服务负面清单，明确陪医买菜等轻劳务边界，并联合民政部门为结对老人统一购买意外保险兜底。第二，推行时间银行积分制，低龄老人的服务时长可兑换未来照护服务或社区生活物资，定期开展志愿表彰，让互助养老从零散自发走向规范长效。'}
 ];
 const rGood=await coach({question:qZh,segments:goodSegs,config,fetch:async()=>response({
  ...payloadResp,deliveryComment:'有效开口 02:45，处于综合分析黄金区间，语速平稳，无明显口头禅。'
 })});
 assert.equal(rGood.delivery.paceStatus,'good');
 assert.equal(rGood.flags.includes('duration_short'),false);
 assert.equal(rGood.flags.includes('filler_heavy'),false);
 assert.equal(rGood.score,100);
});

test('低温度稳分、80分以上允许空 gaps/revisions、禁止对满分项挑刺、支持同题 previous 核验与预计提分',async()=>{
 const q4={
  id:'ZH-777',cat:'综合分析',kind:'真题',title:'社区治理｜闭环测试',
  body:'社区推行便民服务驿站但利用率不高，你怎么看？',
  rubric:{
   id:'ZH-777',focus:'紧扣便民实效与运营机制',boundary:'允许多路径',scoring:'5档',decision:'循证',
   redlines:['空喊口号'],
   rules:[
    {title:'破题定调',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'原因剖析',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'精准施策',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'},
    {title:'长效运营',weight:25,brief:'b',met:'m',half:'h',zero:'z',allow:'a',example:'e'}
   ]
  }
 };
 const segs=[
  {id:1,start:0,end:80,text:'便民驿站初衷很好，但利用率不高说明供给与居民真实需求脱节，选址偏远、开放时间与上班族错位。'},
  {id:2,start:82,end:165,text:'整改上应先摸排居民高频需求，优化错峰开放时间，引入社会组织和志愿者轮值运营，并按季度评估使用率动态调整。'}
 ];
 // 1) 80+ 高分回答：gaps=[] 且 revisions=[] 通过校验且不强行产出 edits，且发送 temperature=0.15
 const highResp={
  validity:'normal',flags:[],capReason:'',deliveryComment:'控时稳健，无明显口头禅。',
  followUp:'上次建议补的错峰开放与轮值运营这次全部落实到位，原亮点也保持得很好。',
  summary:'整体扎实全面，已达考场高分水准。',
  dimensions:[{name:'审题聚焦',level:4},{name:'对策落地',level:4}],
  rules:[{n:1,level:4,evidence:[1],reason:'破题准。'},{n:2,level:3,evidence:[1],reason:'原因实。'},{n:3,level:4,evidence:[2],reason:'措施细。'},{n:4,level:3,evidence:[2],reason:'有评估。'}],
  strengths:[{title:'供需剖析到位',reason:'直击错位痛点。',evidence:[1],next:'保持此破题节奏。'}],
  gaps:[],revisions:[]
 };
 const prevIn={score:65,rules:[{n:1,title:'破题定调',level:3},{n:2,title:'原因剖析',level:2}],gaps:[{title:'缺运营抓手',ruleIndex:3,next:'补充错峰开放和志愿者轮值'}],speakingSeconds:110,fillerCount:4};
 const rHigh=await coach({question:q4,segments:segs,previous:prevIn,config,fetch:async(_,o)=>{
  const reqBody=JSON.parse(o.body);
  assert.equal(reqBody.temperature,0.15);
  const wire=JSON.parse(reqBody.messages[1].content);
  assert.equal(wire.previous.score,undefined,'不向模型传递上次总分，防偷懒抄分');
  assert.equal(wire.previous.gaps[0].title,'缺运营抓手');
  return response(highResp);
 }});
 assert.equal(rHigh.score,90);
 assert.deepEqual(rHigh.gaps,[]);
 assert.deepEqual(rHigh.edits,[]);
 assert.match(rHigh.followUp,/全部落实到位/);

 // 2) 过滤对 4 档满分项的吹毛求疵，并为失分项自动算出 ruleName 和 potentialGain
 const midResp={
  ...highResp,followUp:'',
  rules:[{n:1,level:4,evidence:[1],reason:'满分。'},{n:2,level:2,evidence:[1],reason:'偏浅。'},{n:3,level:3,evidence:[2],reason:'扎实。'},{n:4,level:2,evidence:[2],reason:'偏浅。'}],
  gaps:[
   {title:'鸡蛋挑骨头',ruleIndex:1,reason:'满分项挑刺',evidence:[1],next:'无'},
   {title:'原因拆解偏浅',ruleIndex:2,reason:'缺少群众调研细节',evidence:[1],next:'补充按年龄分层摸排需求'}
  ],
  revisions:[{id:1,after:'便民驿站初衷很好，但按老人和上班族分层摸排可见，供给与需求脱节导致利用率不高。',reason:'补齐原因剖析细节'}]
 };
 const rMid=await coach({question:q4,segments:segs,config,fetch:async()=>response(midResp)});
 assert.equal(rMid.gaps.length,1,'自动滤掉针对 4 档满分项的 gap');
 assert.equal(rMid.gaps[0].ruleName,'原因剖析');
 assert.equal(rMid.gaps[0].potentialGain,6.3);
});
