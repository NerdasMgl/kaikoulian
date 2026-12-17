'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {buildNotice,buildAiNotice,openDb,hash,id,token,checkRelease}=require('../lib/store.cjs');
const src=fs.readFileSync(require.resolve('../public/common.js'),'utf8');
function mount(accepted=false,{ongoing=false,staff=false,active=true,aiEnabled=false,aiAccepted=null,aiError=false}={}){
 const nodes=new Map(),at=Date.now(),notice=buildNotice({operator:'项目负责人',contact:'help@example.invalid',version:'V1',endAt:ongoing?null:at+86400000,...(ongoing?{cycleId:'abc',startAt:at}:{})});
 function el(k){if(!nodes.has(k))nodes.set(k,{innerHTML:'',disabled:k==='button',checked:false,setAttribute(k,v){this[k]=v},getAttribute(k){return this[k]},replaceChildren(){this.innerHTML=''},showModal(){this.open=true},close(){this.open=false},querySelector(){return el('button')}});return nodes.get(k)}
 const calls=[],aiNotice=buildAiNotice();let path='',starts=0;
 const me=()=>({id:'abc',role:staff?'admin':'student',acceptedAt:accepted?at:null,acceptedHash:accepted?notice.hash:null,aiAccepted});
 const mount={addEventListener(){},document:{getElementById:el,addEventListener(){},querySelectorAll(){return []}},location:{pathname:staff?'/studio':'/',replace(p){path=p}},brandMark(){return ''},scrollTo(){},clearTimeout(){},setTimeout(){},async startStudio(){starts++},async startStudent(u){assert.equal(u.acceptedHash,notice.hash);starts++},
 async fetch(url,{body}){
  const data=body&&JSON.parse(body);calls.push({url,data});if(url==='/api/consent')accepted=data.agree===true&&data.audio===true&&data.hash===notice.hash;
  if(url==='/api/consent?choice=1'&&aiError)return {ok:false,status:400,json:async()=>({error:'保存失败'})};
  if(accepted&&data?.aiHash===aiNotice.hash&&typeof data.aiAccepted==='boolean')aiAccepted=data.aiAccepted;
  return {ok:true,status:200,json:async()=>url==='/api/me'?{user:me(),notice:active?notice:null,active,serverNow:at,aiNotice:aiEnabled?aiNotice:null,aiEnabled}:{ok:true}}
 }};
 mount.window=mount;vm.runInNewContext(src,mount);return {mount,calls,el,notice,path:()=>path,starts:()=>starts}
}
const render=()=>new Promise(r=>setImmediate(r));
test('首次说明默认勾选，取消勾选不可提交，拒绝不记同意，已同意账号不再弹出，撤回二次确认',async()=>{
 const a=mount();await render();
 assert.match(a.el('root').innerHTML,/不同意，退出/);
 assert.equal(a.el('audio').checked,true);assert.equal(a.el('button').disabled,false);assert.equal(a.starts(),0);
 a.el('audio').checked=false;a.el('audio').onchange();
 assert.equal(a.el('button').disabled,true);
 await a.el('agree').onsubmit({preventDefault(){}});assert.equal(a.starts(),0);
 await a.el('decline').onclick();assert.equal(a.path(),'/closed#closed');assert.equal(a.calls.filter(x=>x.url==='/api/consent').length,0);
 const b=mount();await render();
 assert.ok(b.el('root').innerHTML.includes(b.notice.agree));
 assert.equal(b.el('audio').checked,true);assert.equal(b.el('button').disabled,false);
 await b.el('agree').onsubmit({preventDefault(){}});
 assert.equal(b.starts(),1);assert.equal(b.calls.filter(x=>x.url==='/api/consent').length,1);
 const c=mount(true);await render();assert.equal(c.starts(),1);assert.equal(c.el('root').innerHTML,'');
 c.mount.policy();c.el('withdraw').onclick();assert.equal(c.calls.length,1);
 await c.el('erase').onclick({target:c.el('erase')});assert.equal(c.path(),'/closed#deleted');
});

test('持续试用没有到期倒计时，未开班时仅开放教研入口',async()=>{
 const a=mount(true,{ongoing:true});await render();assert.equal(a.starts(),1);assert.equal(a.path(),'');
 const b=mount(false,{ongoing:true});await render();assert.match(b.el('root').innerHTML,/正式上线前/);assert.doesNotMatch(b.el('root').innerHTML,/1970|9 天后|七天后/);
 const c=mount(false,{active:false});await render();assert.equal(c.starts(),0);assert.match(c.el('root').innerHTML,/在线练习还没开始/);
 const d=mount(true,{active:false,staff:true});await render();assert.equal(d.starts(),1);
});

test('AI 说明独立存档且文案简洁，首次默认双勾且去掉任一勾选均不可进入',async()=>{
 const original=buildNotice({operator:'负责人',contact:'help@example.invalid',version:'V2',endAt:null,cycleId:'sample'});
 assert.equal(original.hash,'e50f5b33aec70bd46f9ab3a6bd49479c5f694926e3c58e6b418e34b85529b718');
 const info=buildAiNotice();
 assert.equal(hash(info.document),info.hash);
 assert.match(info.document,/阿里云、DeepSeek/);assert.doesNotMatch(info.document,/SenseVoice|Paraformer|私有对象存储|阿里云百炼|上海服务器/);assert.match(info.document,/关闭.*撤回/);
 const a=mount(false,{aiEnabled:true,ongoing:true});await render();
 assert.match(a.el('root').innerHTML,/AI 参考点评/);assert.match(a.el('root').innerHTML,/id="aiOptIn"[^>]*checked/);
 assert.equal(a.el('audio').checked,true);assert.equal(a.el('aiOptIn').checked,true);assert.equal(a.el('button').disabled,false);
 // 取消 AI 勾选 -> 禁用且拦截提交
 a.el('aiOptIn').checked=false;a.el('aiOptIn').onchange();
 assert.equal(a.el('button').disabled,true);
 await a.el('agree').onsubmit({preventDefault(){}});assert.equal(a.starts(),0);
 // 恢复 AI 勾选、取消录音勾选 -> 同样禁用且拦截提交
 a.el('aiOptIn').checked=true;a.el('aiOptIn').onchange();assert.equal(a.el('button').disabled,false);
 a.el('audio').checked=false;a.el('audio').onchange();assert.equal(a.el('button').disabled,true);
 await a.el('agree').onsubmit({preventDefault(){}});assert.equal(a.starts(),0);
 // 两项都勾选 -> 允许提交
 a.el('audio').checked=true;a.el('audio').onchange();assert.equal(a.el('button').disabled,false);
 await a.el('agree').onsubmit({preventDefault(){}});
 assert.equal(a.starts(),1);const requests=a.calls.filter(x=>x.data);
 assert.equal(requests.length,1);assert.equal(requests[0].url,'/api/consent');
 assert.equal(requests[0].data.aiAccepted,true);assert.equal(requests[0].data.aiHash,info.hash);
 assert.equal(requests[0].data.hash,a.notice.hash);
 const off=mount(false);await render();
 assert.doesNotMatch(off.el('root').innerHTML,/aiOptIn|DeepSeek/);
 assert.equal(off.el('audio').checked,true);assert.equal(off.el('button').disabled,false);
 await off.el('agree').onsubmit({preventDefault(){}});
 assert.equal(off.calls.find(x=>x.data).data.aiAccepted,undefined)
});
test('已参加试用的考生只补选一次，可拒绝且可在“我的”更改，不修改原同意',async()=>{
 for(const enabled of [false,true]){
  const a=mount(true,{aiEnabled:true});await render();
  assert.equal(a.starts(),0);assert.match(a.el('root').innerHTML,/只用老师点评/);assert.doesNotMatch(a.el('root').innerHTML,/id="audio"/);
  await a.el(enabled?'acceptAi':'teacherOnly').onclick();assert.equal(a.starts(),1);
  const votes=a.calls.filter(x=>x.data);assert.equal(votes.length,1);
  assert.equal(votes[0].url,'/api/consent?choice=1');assert.equal(votes[0].data.aiHash,buildAiNotice().hash);
  assert.equal(votes[0].data.aiAccepted,enabled);assert.equal(votes[0].data.audio,undefined);
  const b=mount(true,{aiEnabled:true,aiAccepted:enabled});await render();assert.equal(b.starts(),1);
  b.mount.policy();
  assert.ok(b.el('explain').innerHTML.includes('aria-checked="'+enabled+'"'));
  b.el('toggleAi').setAttribute('aria-checked',String(enabled));await b.el('toggleAi').onclick();
  assert.equal(b.calls.at(-1).data.aiAccepted,!enabled);assert.equal(b.el('toggleAi').getAttribute('aria-checked'),String(!enabled));
  assert.equal(b.el('aiLabel').textContent,enabled?'已关闭':'已开启');
  b.el('withdraw').onclick();assert.match(b.el('explain').innerHTML,/AI 报告和授权记录也会删除/);
 }
 const failed=mount(true,{aiEnabled:true,aiError:true});await render();
 await failed.el('acceptAi').onclick();assert.equal(failed.starts(),0);assert.equal(failed.el('aiError').textContent,'保存失败');
 assert.equal(failed.el('teacherOnly').disabled,false)
});
test('原同意记录升级后不默认开启 AI，撤回级联清除，清理核验覆盖选择和任务',t=>{
 const path=require('node:path'),dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'kkl-choice-'));
 const config={operator:'教研',contact:'test@example.invalid',admin:token(),startAt:Date.now()};
 const v1=openDb(dir);v1.seed([],config);v1.begin(config.startAt,config);
 const uid=id(),original=v1.notice(),n=buildAiNotice();
 v1.db.exec('DROP TABLE ai_choices');
 v1.run('INSERT INTO members VALUES(?,?,?,?)',uid,'考生','student',hash(token()));
 v1.run('INSERT INTO consents VALUES(?,?,?,?,?,?)',uid,original.version,original.hash,config.startAt,null,original.document);
 v1.db.close();
 const db=openDb(dir);t.after(()=>{db.db.close();fs.rmSync(dir,{recursive:true,force:true})});
 assert.equal(db.notice().hash,original.hash);
 assert.equal(db.get('SELECT * FROM ai_choices WHERE uid=?',uid),undefined);
 assert.equal(checkRelease(dir).remaining.aiTasks,0);
 db.run('INSERT INTO ai_choices VALUES(?,?,?,?,?,?)',uid,n.hash,n.version,config.startAt,n.document,1);
 assert.equal(checkRelease(dir).remaining.aiChoices,1);
 db.run('DELETE FROM members WHERE id=?',uid);assert.equal(checkRelease(dir).remaining.aiChoices,0);
 db.db.exec('CREATE TABLE IF NOT EXISTS ai_tasks(uid TEXT PRIMARY KEY REFERENCES consents(uid) ON DELETE CASCADE)');
 db.run('INSERT INTO members VALUES(?,?,?,?)',uid,'考生','student',hash(token()));
 db.run('INSERT INTO consents VALUES(?,?,?,?,?,?)',uid,original.version,original.hash,config.startAt,null,original.document);
 db.run('INSERT INTO ai_choices VALUES(?,?,?,?,?,?)',uid,n.hash,n.version,config.startAt,n.document,0);
 db.run('INSERT INTO ai_tasks VALUES(?)',uid);
 const summary=db.finish(config.startAt+10,db.cycle(config.startAt).cycleId);
 assert.equal(summary.removed.aiChoices,1);assert.equal(summary.removed.aiTasks,1);
 assert.equal(summary.remaining.aiChoices,0);assert.equal(summary.remaining.aiTasks,0);assert.ok(checkRelease(dir).verified)
});
