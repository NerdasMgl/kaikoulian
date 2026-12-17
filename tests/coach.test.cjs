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
  assert.equal(data.rules.length,7);assert.equal(body.thinking.type,'disabled');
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
 const ai=sample();ai.rules[3]={n:4,level:null,reason:'转写缺失，依据不足。',evidence:[]};
 let calls=0;
 const result=await run(async(_,o)=>{
  const body=JSON.parse(o.body);assert.equal(body.enable_thinking,false);assert.equal(body.thinking,undefined);
  return response(++calls===1?'   ':JSON.stringify(ai))
 },{config:{...config,url:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',model:'qwen-plus'}});
 assert.equal(calls,2);assert.equal(result.score,null);assert.equal(result.rules[3].level,null)
});
test('不存在的句子、错位细则、伪造原文和越界能力都不能写入报告',async()=>{
 for(const mutate of [a=>a.rules.pop(),a=>a.rules[0].n=1,a=>a.rules[6].evidence=[],a=>a.strengths[0].evidence=[1],a=>a.revisions[0].id=1,a=>a.revisions[0].id=42,a=>a.dimensions[0].level=9]){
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
