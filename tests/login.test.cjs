'use strict';
// UI-level tests with synthetic users only. Real HTTP and session checks are in accounts.test.cjs.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {buildNotice,buildAiNotice}=require('../lib/store.cjs');
const client=fs.readFileSync(require.resolve('../public/common.js'),'utf8');
const tick=()=>new Promise(done=>setImmediate(done));
async function mount({staff=false,register=false,pending=false,role=staff?'teacher':'student',first=false,deny=false}={}){
 const notice=buildNotice({cycleId:'a',operator:'测试员',contact:'qa@example.invalid',version:'试用说明 V2.1 · 第 1 轮',endAt:null});
 const aiNotice=buildAiNotice(),calls=[],started=[],nodes=new Map();
 let user=null,path='',reloads=0;
 function el(id){
  if(!nodes.has(id))nodes.set(id,{id,open:false,innerHTML:'',textContent:'',value:'',disabled:false,checked:false,
   setAttribute(k,v){this[k]=v},getAttribute(k){return this[k]},removeAttribute(k){delete this[k]},
   replaceChildren(){this.innerHTML=''},showModal(){this.open=true},close(){this.open=false;this.onclose?.()},
   focus(){},querySelector(){return el('agreeButton')}});
  return nodes.get(id)
 }
 const output=(value,status=200)=>({status,ok:status===200,json:async()=>value});
 const start=u=>started.push(u);
 const context={addEventListener(){},document:{getElementById:el,addEventListener(){},querySelectorAll(){return [el('explain')]}},
  location:{pathname:staff?'/kkl-pilot/studio':'/kkl-pilot/',hash:register?'#register':'',reload(){reloads++},replace(s){path=s}},
  brandMark(){return ''},scrollTo(){},clearTimeout(){},setTimeout(){},startStudio:start,startStudent:start,
  async fetch(url,opts){
   assert.ok(url.startsWith('/kkl-pilot/api/'));
   const route=url.slice('/kkl-pilot/api/'.length);
   const data=opts.body&&JSON.parse(opts.body);
   calls.push({route,data,headers:opts.headers});
   if(route==='me')return output({user,notice,active:true,serverNow:Date.now(),aiNotice,aiEnabled:true});
   assert.equal(opts.method,'POST');
   if(route==='login'){
    if(deny)return output({error:'不能登录，请检查用户名和密码'},401);
    if(pending)return output({pending:true});
    if(data.action==='bind'){
     assert.equal(opts.headers['X-Account'],user.id);
     user.username=data.username;
     return output({ok:true})
    }
    user={id:'a123',username:data.username??null,name:data.username??'原账户',role,acceptedAt:first?null:Date.now(),
     acceptedHash:first?null:notice.hash,aiAccepted:first?null:false};
    return output({ok:true})
   }
   if(route==='consent'){
    assert.equal(opts.headers['X-Account'],user.id);
    user.acceptedAt=Date.now();user.acceptedHash=data.hash;user.aiAccepted=data.aiAccepted;
    return output({ok:true})
   }
   if(route==='withdraw'||route==='logout'){user=null;return output({ok:true})}
   throw Error('未知请求 '+route)
  }
 };
 context.window=context;
 vm.runInNewContext(client,context);
 await tick();
 const submit=(form='join')=>el(form).onsubmit({preventDefault(){}});
 const populate=(name='三组小禾',pw='抽象词+7字测试')=>{el('username').value=name;el('password').value=pw};
 const posts=()=>calls.filter(x=>x.data);
 return {el,calls,started,submit,populate,posts,context,view:()=>el('root').innerHTML,dialog:()=>el('explain').innerHTML,path:()=>path,reloads:()=>reloads}
}
test('登录页账号优先，注册入口两项输入，可查说明，用户名可用中文且密码不被裁剪',async()=>{
 const ui=await mount({first:true});const {el,view,populate,submit,posts}=ui;
 assert.match(view(),/autocomplete="username"/);assert.match(view(),/autocomplete="current-password"/);
 assert.doesNotMatch(view(),/id="code"|type="tel"|type="email"/);
 el('viewPolicy').onclick();assert.match(ui.dialog(),/自愿试用说明/);assert.match(ui.dialog(),/用户名/);
 el('dismiss').onclick();
 el('modeRegister').onclick();
 assert.match(view(),/autocomplete="new-password"/);
 assert.match(view(),/老师会看到用户名/);assert.match(view(),/密码验证信息/);
 assert.equal((view().match(/<input /g)||[]).length,2);
 populate('一','test');await submit();assert.equal(posts().length,0);assert.match(el('authError').textContent,/用户名/);
 populate('早安小马','短密码');await submit();assert.equal(posts().length,0);assert.match(el('authError').textContent,/密码/);
 populate('  三组小禾  ',' cDom7sample ');
 await submit();
 assert.deepEqual(posts()[0].data,{action:'register',username:'三组小禾',password:' cDom7sample ',studio:false});
 assert.equal(el('password').value,'');assert.equal(ui.started.length,0);
 assert.match(view(),/参加前/);assert.ok(el('audio').checked&&el('aiOptIn').checked);
 el('aiOptIn').checked=false;el('aiOptIn').onchange();await submit('agree');
 assert.equal(ui.started.length,0);
 el('aiOptIn').checked=true;el('aiOptIn').onchange();await submit('agree');
 assert.equal(posts()[1].data.aiAccepted,true);
 assert.equal(ui.started.length,1)
});
test('考生可在同意前选择删除刚注册的账号，拒绝试用不会默认删除',async()=>{
 const ui=await mount({register:true,first:true});
 assert.match(ui.view(),/注册并查看试用说明/);ui.populate();await ui.submit();
 ui.el('eraseNew').onclick();assert.match(ui.dialog(),/无法恢复/);assert.equal(ui.posts().length,1);
 ui.el('keepAccount').onclick();await ui.el('decline').onclick();
 assert.equal(ui.posts().at(-1).route,'logout');assert.equal(ui.path(),'/kkl-pilot/closed#closed');
 const d=await mount({register:true,first:true});d.populate();await d.submit();d.el('eraseNew').onclick();await d.el('deleteAccount').onclick();
 assert.equal(d.posts().at(-1).route,'withdraw');assert.equal(d.posts().at(-1).data.confirm,true);
 assert.equal(d.path(),'/kkl-pilot/closed#deleted')
});
test('工作台注册、密码登录待审账号均不进入业务区，也不重复发送注册申请',async()=>{
 for(const register of [true,false]){
  const ui=await mount({staff:true,register,pending:true});
  assert.match(ui.view(),/教研工作台/);assert.doesNotMatch(ui.view(),/查看试用说明/);
  if(register)assert.match(ui.view(),/管理员通过后/);
  ui.populate('张老师');await ui.submit();
  assert.equal(ui.started.length,0);assert.equal(ui.posts()[0].data.action,register?'register':'password');
  assert.equal(ui.posts()[0].data.studio,true);assert.match(ui.view(),/等待管理员通过/);
  ui.el('toLogin').onclick();
  assert.equal(ui.posts().length,1);assert.match(ui.view(),/value="张老师"/);assert.match(ui.view(),/current-password/);
  assert.equal(ui.el('password').value,'')
 }
});
test('正式账户登录仅发一次，失败网络可恢复，标签切换转义用户名',async()=>{
 const t=await mount({staff:true});t.populate('三班讲师');await Promise.all([t.submit(),t.submit()]);
 assert.equal(t.posts().length,1);assert.equal(t.started.length,1);assert.equal(t.started[0].username,'三班讲师');assert.equal(t.el('explain').open,false);
 const u=await mount({deny:true});u.populate('"<script>注入</script>');
 u.el('modeRegister').onclick();assert.doesNotMatch(u.view(),/<script>/);assert.match(u.view(),/&lt;script&gt;/);
 u.el('modeLogin').onclick();u.populate();await u.submit();
 assert.match(u.el('authError').textContent,/用户名和密码/);
 assert.equal(u.el('authSubmit').disabled,false);assert.equal(u.el('password').readOnly,false);
 assert.equal(u.started.length,0)
});
test('原登录码本人绑定与跳过，不更换账号，老师码和恢复管理员码区别明示',async()=>{
 for(const role of ['student','teacher','admin']){
  const staff=role!=='student';
  const u=await mount({role,staff});
  u.el('modeLegacy').onclick();assert.match(u.view(),/个人登录码/);
  u.el('code').value='  TEST-CODE  ';await u.submit();
  assert.equal(u.el('code').value,'');assert.equal(u.started.length,1);
  assert.deepEqual(u.posts()[0].data,{code:'TEST-CODE',studio:staff});
  assert.match(u.dialog(),/保留原账号/);assert.match(u.dialog(),role==='admin'?/管理员原登录码仍可使用/:/原登录码将失效/);
  u.el('skipBind').onclick();assert.equal(u.el('explain').open,false);assert.equal(u.posts().length,1);
  u.context.bindAccount();assert.equal(u.el('explain').open,true);
  u.populate();u.el('authSubmit').disabled=false;await u.submit();
  assert.equal(u.posts().at(-1).data.action,'bind');assert.equal(u.posts().at(-1).headers['X-Account'],'a123');
  assert.equal(u.reloads(),1)
 }
});
