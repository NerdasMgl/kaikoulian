(()=>{
'use strict';
const $=id=>document.getElementById(id),root=$('root'),modal=$('explain'),staff=/\/studio(?:\.html)?\/?$/.test(location.pathname);
const base=location.pathname.startsWith('/kkl-pilot/')?'/kkl-pilot':'';
const inviteParam=(/(?:^\?|&)invite=([^&]*)/.exec(location.search||'')||[])[1];
const inviteCode=!staff?(inviteParam?decodeURIComponent(inviteParam):(location.hash?.startsWith('#register=')?decodeURIComponent(location.hash.slice(10)):'')):''.trim();
window.kklBase=base;
let state,expiry,ended=false,syncing=false,offset=0;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const panel=(title,html,big=false)=>{root.innerHTML='<main class="join-page"><section class="join-box '+(big?'large':'')+'"><div class="brandline">'+brandMark(34)+'开口练</div><h1>'+esc(title)+'</h1>'+html+'</section></main>'};
function clearUploads(next){
 const cache=window.uploadCache;
 window.uploadCache=null;
 if(cache)return cache.clear().then(next);
 next()
}
function closeApp(reason='closed'){
 if(ended)return;
 ended=true;clearTimeout(expiry);window.stopStudio?.();window.stopStudent?.();state=null;
 document.querySelectorAll('dialog').forEach(d=>{d.close();d.replaceChildren()});
 root.replaceChildren();
 clearUploads(()=>location.replace(base+'/closed#'+reason));
}
async function api(path,data,signal){
 const isPost=data!==undefined;
 const hdr={'X-KKL':'1','X-KKL-Surface':staff?'studio':'student'};
 if(state?.user?.id)hdr['X-Account']=state.user.id;
 if(isPost)hdr['Content-Type']='application/json';
 const r=await fetch(base+'/api'+path,{method:isPost?'POST':'GET',headers:hdr,body:isPost?JSON.stringify(data):undefined,cache:'no-store',credentials:'same-origin',redirect:'error',signal,keepalive:path==='/uploads/cancel'});
 if(r.status===410&&!staff)closeApp('ended');
 let result;try{result=await r.json()}catch{throw Object.assign(Error('服务未返回完整内容，请重试'),{status:r.ok?502:r.status})}
 if(!r.ok)throw Object.assign(Error(result.error||'访问失败，请重试'),{status:r.status});
 return result
}
window.api=api;
const sendRecording=(blob,meta,progress,ticket,signal)=>new Promise((resolve,reject)=>{
 const x=new XMLHttpRequest();
 if(ended||!state?.user?.acceptedAt||state.user.id!==meta.studentId)return reject(Error('请先同意试用说明'));
 x.open('POST',base+'/api/recordings');
 // Give the server time to report a timeout and clean up the partial file.
 const seconds=state.uploadTimeoutSeconds;
 x.responseType='json';x.timeout=Number.isInteger(seconds)&&seconds>0?(seconds+60)*1000:300000;
 x.setRequestHeader('X-KKL','1');x.setRequestHeader('X-KKL-Surface','student');x.setRequestHeader('X-Account',state.user.id);
 x.setRequestHeader('X-Recording',encodeURIComponent(JSON.stringify(meta)));
 if(ticket)x.setRequestHeader('X-Upload-Ticket',ticket);
 x.setRequestHeader('Content-Type',blob.type||meta.mime||'audio/webm');
 x.upload.onprogress=e=>{if(e.lengthComputable)progress?.(Math.round(100*e.loaded/e.total))};
 const abort=()=>x.abort();
 signal?.addEventListener('abort',abort,{once:true});
 x.onloadend=()=>signal?.removeEventListener('abort',abort);
 x.onload=()=>{
  if(x.status===410)closeApp('ended');
  const ok=x.status>=200&&x.status<300;
  if(ok&&x.response?.id)resolve(x.response);
  else reject(Object.assign(Error(x.response?.error||'上传没有完成，请重试'),{status:ok?502:x.status}))
 };
 x.onabort=x.onerror=x.ontimeout=()=>reject(Object.assign(Error('网络中断，录音仍在本页，请重试'),{status:0}));
 x.send(blob)
});
// Queue with small requests only. If an acknowledgement is lost, prepare
// again with the original clientId before considering another audio POST.
let activeUpload;
window.cancelUpload=()=>activeUpload?.abort();
const stopped=()=>Error('已停止等待，录音仍在本页。');
function delay(ms,signal){
 return new Promise((resolve,reject)=>{
  const abort=()=>{clearTimeout(timer);reject(stopped())};
  const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms+Math.random()*ms*0.15);
  signal.addEventListener('abort',abort,{once:true})
 })
}
async function prepareUpload(meta,signal){
 const attempt=new AbortController();
 const abort=()=>attempt.abort();
 const timer=setTimeout(abort,15000);
 signal.addEventListener('abort',abort,{once:true});
 try{return await api('/uploads/prepare',meta,attempt.signal)}
 catch(e){
  if(signal.aborted)throw stopped();
  if(attempt.signal.aborted||e.name==='TypeError')throw Object.assign(Error('暂时无法连接，请检查网络后重试'),{status:0});
  throw e
 }finally{clearTimeout(timer);signal.removeEventListener('abort',abort)}
}
window.uploadRecording=async(blob,meta,progress,stage)=>{
 if(ended||!state?.user?.acceptedAt)throw Error('请先同意试用说明');
 const data={...meta,studentId:state.user.id};
 if(state.uploadTickets!==true)return sendRecording(blob,data,progress);
 if(activeUpload)throw Error('上一份录音尚未提交完毕');
 const control=activeUpload=new AbortController(),signal=control.signal;
 const started=Date.now();
 let retries=0;
 try{
  stage?.('正在申请上传名额…',true);
  while(!signal.aborted&&!ended){
   let sending=false;
   try{
    const reply=await prepareUpload(data,signal);
    if(reply?.status==='saved'&&reply.id)return reply;
    if(signal.aborted||ended)throw stopped();
    if(reply?.status==='queued'||reply?.status==='uploading'){
     if(Date.now()-started>40*60*1000)throw Error('等待时间过长，请检查网络后重试');
     const text=reply.status==='queued'?'正在排队，目前排在第 '+reply.position+' 位':'正在确认上一笔上传…';
     stage?.(text,true);
     await delay(Math.max(100,Number(reply.retryAfterMs)||1000),signal);
     continue
    }
    if(reply?.status!=='ready'||!reply.ticket)throw Error('尚未取得上传名额，请重试');
    stage?.('正在上传录音…',false);sending=true;
    return await sendRecording(blob,data,progress,reply.ticket,signal)
   }catch(e){
    if(signal.aborted||ended)throw stopped();
    if(retries>=2||!([0,408,500,502,503,504].includes(e.status)||sending&&e.status===409))throw e;
    stage?.('正在重新确认上传状态，第 '+(++retries)+' 次重试…',true);
    await delay(1000*retries,signal)
   }
  }
  throw stopped()
 }catch(e){
  if(!ended&&state?.user?.id===data.studentId){
   api('/uploads/cancel',{studentId:data.studentId,clientId:data.clientId}).catch(()=>{});
  }
  throw e
 }finally{activeUpload=null}
};
window.logout=async()=>{
 await api('/logout',{});window.stopStudent?.();
 return clearUploads(()=>location.replace(base+(staff?'/studio':'/')))
};
const noticeHtml=n=>'<div class="notice-body">'+n.parts.map(([title,desc],i)=>'<div class="'+(i===5?'contact':'')+'"><h3>'+esc(title)+'</h3><p>'+esc(desc)+'</p></div>').join('')+'</div>';
// The existing recording permission stays independent of this optional choice.
const aiAvailable=()=>state?.aiEnabled===true&&!!state.aiNotice?.hash;
const aiPayload=(accepted,n)=>({aiHash:n.hash,aiAccepted:accepted===true});
function aiSection(context){
 if(!aiAvailable())return '';
 const n=state.aiNotice;
 let html='<section class="ai-notice" aria-labelledby="aiTitle"><div class="ai-heading"><h3 id="aiTitle">AI 参考点评</h3><span>'+(context==='first'?'必选':'可选')+'</span></div>'+
 n.parts.map(([title,desc])=>'<div class="ai-copy"><strong>'+esc(title)+'</strong><p>'+esc(desc)+'</p></div>').join('');
 if(context==='returning'||context==='settings')html+='<p class="ai-terms">只有开启后，以下授权才生效。</p><p>'+esc(n.agree)+'</p>';
 if(context==='first')html+='<label class="choice"><input type="checkbox" id="aiOptIn" autocomplete="off" checked required><span>'+esc(n.agree)+'</span></label>';
 if(context==='settings'){
  const on=state.user.aiAccepted===true;
  html+='<button type="button" id="toggleAi" role="switch" aria-label="使用 AI 参考点评" aria-checked="'+on+'"><span>AI 参考点评</span><span id="aiLabel">'+(on?'已开启':'已关闭')+'</span></button><p id="aiChange" role="status"></p>'
 }
 return html+'<small>'+esc(n.version)+'</small></section>'
}
function bindAiToggle(){
 const toggle=$('toggleAi'),msg=$('aiChange'),label=$('aiLabel'),shown=state.aiNotice;
 toggle.onclick=async()=>{
  if(toggle.disabled||ended)return;
  const next=toggle.getAttribute('aria-checked')!=='true';
  toggle.disabled=true;msg.textContent='正在保存…';
  try{
   await api('/consent?choice=1',aiPayload(next,shown));
   if(ended)return;
   state.user.aiAccepted=next;
   toggle.setAttribute('aria-checked',String(next));
   label.textContent=next?'已开启':'已关闭';
   msg.textContent=next?'已开启，仅用于之后新提交的作答。':'已关闭，已完成的报告仍可查看。'
  }catch(err){msg.textContent=err.message}finally{toggle.disabled=false}
 }
}
function chooseAi(){
 const shown=state.aiNotice;
 panel('这次多了一种点评方式','<p>你已同意参加试用，只需选择是否增加 AI 点评。</p>'+aiSection('returning')+
  '<div class="ai-options"><button class="btn" type="button" id="teacherOnly">只用老师点评</button><button class="outline" type="button" id="acceptAi">同意并开启 AI 点评</button></div><p class="err" role="alert" id="aiError"></p>',true);
 window.scrollTo(0,0);
 const no=$('teacherOnly'),yes=$('acceptAi'),err=$('aiError');
 const save=async accepted=>{
  if(no.disabled||ended)return;
  no.disabled=yes.disabled=true;err.textContent='';
  try{
   await api('/consent?choice=1',aiPayload(accepted,shown));
   await init()
  }catch(e){err.textContent=e.message;no.disabled=yes.disabled=false}
 };
 no.onclick=()=>save(false);yes.onclick=()=>save(true)
}
function receipt(allow){
 const n=state.notice;
 modal.innerHTML='<div class="notice-wrap"><h2>开口练 · 自愿试用说明</h2><p>'+esc(n.version)+(allow?'　已同意于 '+esc(new Date(state.user.acceptedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})):'')+'</p>'+aiSection(allow?'settings':'preview')+noticeHtml(n)+'<p>'+esc(n.agree)+'</p><button class="btn" id="dismiss">知道了</button>'+(allow?'<button class="danger" id="withdraw">撤回同意并删除我的数据</button>':'')+'</div>';
 if(!modal.open)modal.showModal();modal.scrollTop=0;$('dismiss').onclick=()=>modal.close();
 if(allow&&aiAvailable())bindAiToggle();
 if(allow)$('withdraw').onclick=()=>{
  modal.innerHTML='<div class="notice-wrap"><h2>确认撤回并删除？</h2><p>本次测试的录音、作答、点评、反馈、同意记录和账号将一起删除，不能恢复。'+(aiAvailable()?'开口练保存的转写、AI 报告和授权记录也会删除。':'')+'删除后无法再用这个账号登录。</p><p class="err" id="err" role="alert"></p><button class="btn" id="cancelWithdraw">先保留</button><button class="danger" id="erase">确认撤回并删除</button></div>';
  $('cancelWithdraw').onclick=()=>modal.close();
  $('erase').onclick=async e=>{e.target.disabled=true;try{await api('/withdraw',{confirm:true});closeApp('deleted')}catch(err){$('err').textContent=err.message;e.target.disabled=false}}
 }
}
window.policy=()=>receipt(true);
// A legacy sign-in may be upgraded in place. Never create a second student
// as a shortcut for linking an account, or prefill a name from the login code.
let suggestBind=false;
const usernameHelp=()=>staff?'请用团队能认出的名字，登录和操作记录中会显示。':'请用老师能认出的昵称。老师会看到用户名，请勿用手机号或身份证号。';
function accountForm(mode,name=''){
 const code=mode==='code',create=mode==='register',bind=mode==='bind',newPassword=create||bind;
 const action=code?'用登录码进入':bind?'保存用户名和密码':create?(staff?'提交注册申请':'注册并查看试用说明'):'登录';
 const fields=code?
  '<div class="entryField"><label for="code">个人登录码</label><input id="code" type="password" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="粘贴原来的登录码"></div>':
  '<div class="entryField"><label for="username">用户名</label>'+
  '<input id="username" name="username" type="text" autocomplete="username" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="next" maxlength="48" required'+
  (newPassword?' aria-describedby="usernameHelp"':'')+' placeholder="'+(newPassword?'2 至 24 个字，支持中文':'输入你的用户名')+'" value="'+esc(name)+'">'+
  (newPassword?'<p class="entryHint" id="usernameHelp">'+usernameHelp()+'</p>':'')+'</div>'+
  '<div class="entryField"><label for="password">密码</label><div class="entrySecret">'+
  '<input id="password" name="password" type="password" required autocomplete="'+(newPassword?'new-password':'current-password')+'" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="go" maxlength="256" placeholder="'+(newPassword?'设置 8 至 128 位密码':'输入密码')+'">'+
  '<button id="reveal" type="button" aria-controls="password" aria-label="显示密码">显示</button></div></div>';
 const disclosure=newPassword?'<p class="entryHint">开口练保存用户名、密码验证信息和登录记录。'+(staff?'管理员可查看申请及操作记录。':'录音和 AI 点评需另行同意。')+'</p>':'';
 return '<form id="join" method="post" class="entryForm">'+fields+disclosure+
  '<p id="authError" role="alert" class="err"></p><button id="authSubmit" class="btn" type="submit">'+action+'</button></form>';
}
function wireAccountForm(mode){
 const code=mode==='code',bind=mode==='bind';
 const form=$('join'),submit=$('authSubmit'),msg=$('authError'),secret=$(code?'code':'password');
 const name=code?null:$('username');
 const lock=busy=>{
  submit.disabled=busy;secret.readOnly=busy;
  if(name)name.readOnly=busy;
  for(const k of ['modeLogin','modeRegister','modeLegacy','viewPolicy','decline','skipBind','reveal']){
   const btn=$(k);if(btn)btn.disabled=busy
  }
 };
 if(!code){
  const toggle=$('reveal');
  toggle.onclick=()=>{
   const visible=secret.type==='password';
   secret.type=visible?'text':'password';
   toggle.textContent=visible?'隐藏':'显示';
   toggle.setAttribute('aria-label',toggle.textContent+'密码')
  }
 }
 form.onsubmit=async e=>{
  e.preventDefault();
  if(submit.disabled||ended)return;
  msg.textContent='';
  const username=name?.value.trim().normalize('NFKC');
  if(!code&&!username){msg.textContent='请输入用户名';name.focus();return}
  if(!code&&mode!=='password'){
   const len=Array.from(username).length,size=Array.from(secret.value).length;
   if(len<2||len>24){msg.textContent='用户名需要 2 至 24 个字';name.focus();return}
   if(size<8||size>128||!secret.value.trim()){msg.textContent='请设置 8 至 128 位密码，不能全是空格';secret.focus();return}
  }
  lock(true);
  const old=submit.textContent;submit.textContent=bind?'正在保存…':mode==='register'?'正在注册…':'正在登录…';
  try{
   const payload=code?{code:secret.value.trim(),studio:staff}:{action:mode,studio:staff,username,password:secret.value,...(!staff&&mode==='register'&&inviteCode?{invite:inviteCode}:{})};
   const result=await api('/login',payload);
   secret.value='';
   if(ended)return;
   if(result.pending&&staff)return waitingForApproval(username);
   if(bind){modal.close();location.reload();return}
   if(!staff&&mode==='register'&&inviteCode){try{history.replaceState?.(null,'',location.pathname)}catch{}}
   suggestBind=code;
   await init()
  }catch(err){
   if(ended)return;
   msg.textContent=err.name==='TypeError'?'连接中断，请检查网络后重试。':err.message;
   submit.textContent=old;lock(false)
  }
 }
}
function waitingForApproval(username){
 panel('等待管理员通过','<div class="entryStatus" role="status"><p>教研账号 <strong>'+esc(username)+'</strong> 的申请已提交。管理员通过后，用刚才的用户名和密码登录即可。</p><button id="toLogin" class="btn mt">返回登录</button></div>');
 $('toLogin').onclick=()=>signIn('password',username)
}
function signIn(mode=(inviteCode||location.hash==='#register')?'register':'password',name=''){
 const legacy=mode==='code',create=mode==='register';
 const title=staff?'教研工作台':'面试练习';
 const summary=legacy?'使用已有账号进入，原来的记录会保留。':staff?
  (create?'管理员通过后，才能进入工作台查看题库和录音。':'教研老师和管理员请用自己的工作台账号登录。'):
  (create?'注册后先阅读试用说明，再决定是否参加。':'425 道真题与变式题 · 15 分钟模考 · 基础入门');
 const tabs='<div class="entryModes" role="group" aria-label="选择登录或注册">'+
  '<button type="button" id="modeLogin" aria-pressed="'+(!create&&!legacy)+'">登录</button>'+
  '<button type="button" id="modeRegister" aria-pressed="'+create+'">'+(staff?'注册教研账号':'注册')+'</button></div>';
 const foot=staff?'':'<div class="entryFoot"><button type="button" id="viewPolicy" class="link">查看试用说明</button><button type="button" id="decline" class="quiet">不参加，退出</button></div>';
 const needInvite=!staff&&create&&state?.inviteRequired===true;
 const teacherClosed=staff&&create&&state?.teacherSignupEnabled===false;
 const invStatus=state?.inviteStatus;
 let inviteBanner='',canRegister=true;
 if(teacherClosed){
  canRegister=false;
  inviteBanner='<div class="entryInviteGate errBox" role="alert"><strong>教研注册链接已停用</strong><p>管理员当前已关闭教研自主注册通道，请联系管理员重新开放或登录已有账号。</p></div>';
 }else if(needInvite){
  if(!inviteCode){
   canRegister=false;
   inviteBanner='<div class="entryInviteGate" role="status"><strong>需要专属邀请链接才能注册</strong><p>本练习仅限通过老师发放的邀请链接注册（每条链接限额注册，满员后自动失效）。已有账号请点击上方「登录」。</p></div>';
  }else if(invStatus&&!invStatus.valid){
   canRegister=false;
   inviteBanner='<div class="entryInviteGate errBox" role="alert"><strong>邀请链接不可用</strong><p>'+esc(invStatus.message||'该邀请链接已失效，请联系老师获取新链接。')+'</p></div>';
  }else if(invStatus?.valid){
   inviteBanner='<div class="entryInviteGate okBox" role="status"><strong>'+(invStatus.label?esc(invStatus.label)+' · ':'')+'邀请链接有效</strong><p>当前剩余 '+esc(invStatus.remaining)+' / '+esc(invStatus.maxUses)+' 个注册名额，满员后链接自动失效。</p></div>';
  }
 }
 panel(title,'<p class="entrySubtitle">'+summary+'</p>'+(legacy?'':tabs)+inviteBanner+(canRegister?accountForm(mode,name):'')+
  '<button class="quiet entryAlt" id="modeLegacy" type="button">'+(legacy?'返回用户名登录':create?'已有登录码？用原账号进入':'使用原登录码')+'</button>'+foot);
 if(!legacy){
  $('modeLogin').onclick=()=>{if(create)signIn('password',$('username')?.value||name)};
  $('modeRegister').onclick=()=>{if(!create)signIn('register',$('username')?.value||name)}
 }
 $('modeLegacy').onclick=()=>signIn(legacy?'password':'code');
 if(!staff){$('viewPolicy').onclick=()=>receipt(false);$('decline').onclick=()=>closeApp()}
 if(canRegister)wireAccountForm(mode)
}
window.bindAccount=()=>{
 const u=state?.user;
 if(!u||u.username!==null||ended||modal.open)return;
 if(staff?!['admin','teacher'].includes(u.role):u.role!=='student'||!u.acceptedAt)return;
 const hint=u.role==='admin'?'管理员原登录码仍可使用。':'设置后原登录码将失效。';
 modal.innerHTML='<div class="notice-wrap entryBind"><h2 id="bindTitle">设置用户名和密码</h2>'+
  '<p class="entrySubtitle">保留原账号 <b>'+esc(u.name)+'</b> 和全部记录。'+hint+'其他设备需重新登录。</p>'+
  accountForm('bind')+'<button class="quiet" type="button" id="skipBind">稍后再说</button></div>';
 modal.setAttribute('aria-labelledby','bindTitle');
 modal.oncancel=e=>{if($('authSubmit')?.disabled)e.preventDefault()};
 modal.onclose=()=>{
  if($('bindTitle'))modal.replaceChildren();
  modal.removeAttribute('aria-labelledby');modal.onclose=modal.oncancel=null
 };
 $('skipBind').onclick=()=>modal.close();wireAccountForm('bind');modal.showModal();modal.scrollTop=0
};
function offerBinding(){
 if(!suggestBind)return;
 suggestBind=false;
 if(state?.user?.username===null)window.bindAccount()
}
function deleteUnaccepted(){
 const u=state.user;
 if(!u?.username||u.role!=='student'||u.acceptedAt)return;
 modal.innerHTML='<div class="notice-wrap"><h2>删除这个账号？</h2><p>你还没有同意试用。删除后，用户名 <strong>'+esc(u.name)+'</strong>、密码验证信息和本账号的登录记录会一起清除，无法恢复。</p><p class="err" id="eraseError" role="alert"></p><button type="button" class="btn" id="keepAccount">保留账号</button><button type="button" class="danger" id="deleteAccount">删除账号并退出</button></div>';
 $('keepAccount').onclick=()=>modal.close();
 const remove=$('deleteAccount');
 remove.onclick=async()=>{
  if(remove.disabled)return;
  remove.disabled=$('keepAccount').disabled=true;
  try{await api('/withdraw',{confirm:true});closeApp('deleted')}
  catch(err){$('eraseError').textContent=err.message;remove.disabled=$('keepAccount').disabled=false}
 };
 modal.showModal();modal.scrollTop=0
}
function consent(){
 const n=state.notice,shown=aiAvailable()?state.aiNotice:null;
 const canDelete=state.user.username&&!state.user.acceptedAt;
 panel('参加前，请先读一读', '<p class="muted">自愿参加 · '+esc(n.version)+'</p>'+noticeHtml(n)+'<form id="agree"><label class="choice"><input type="checkbox" id="audio" checked required>'+esc(n.agree)+'</label>'+aiSection('first')+'<p class="err" id="err" role="alert"></p><button type="submit" class="btn">同意试用说明并进入</button><button class="quiet" id="decline" type="button">不同意，退出</button></form>'+(canDelete?'<button id="eraseNew" type="button" class="quiet">删除刚注册的账号</button>':''),true);
 if(canDelete)$('eraseNew').onclick=deleteUnaccepted;
 window.scrollTo(0,0);
 const b=$('agree').querySelector('button[type=submit]');
 $('audio').checked=true;
 if(shown)$('aiOptIn').checked=true;
 const ready=()=>$('audio').checked&&(!shown||$('aiOptIn').checked);
 const syncBtn=()=>{b.disabled=!ready()};
 syncBtn();
 $('audio').onchange=syncBtn;
 if(shown)$('aiOptIn').onchange=syncBtn;
 $('decline').onclick=async()=>{try{await api('/logout',{})}finally{closeApp()}};
 $('agree').onsubmit=async e=>{
  e.preventDefault();if(!ready()||b.disabled)return;
  b.disabled=$('decline').disabled=true;
  if(canDelete)$('eraseNew').disabled=true;
  const ai=shown?aiPayload($('aiOptIn').checked,shown):{};
  $('audio').disabled=true;
  if(shown)$('aiOptIn').disabled=true;
  try{await api('/consent',{hash:n.hash,version:n.version,agree:true,audio:true,...ai});await init()}
  catch(err){
   if(ended)return;
   $('err').textContent=err.message;
   $('decline').disabled=$('audio').disabled=false;
   if(canDelete)$('eraseNew').disabled=false;
   if(shown)$('aiOptIn').disabled=false;
   syncBtn()
  }
 }
}
function scheduleCheck(){
 if(ended||!state?.notice||staff)return;
 clearTimeout(expiry);
 const end=state.notice.endAt;
 const left=end==null?Infinity:end-Date.now()-offset;
 if(left<=0){closeApp('ended');return}
 expiry=setTimeout(checkSession, Math.min(60000,left));
}
async function checkSession(){
 if(ended||!state?.notice||staff||syncing)return;
 if(state.notice.endAt!=null&&Date.now()+offset>=state.notice.endAt)return closeApp('ended');
 syncing=true;
 const before=state;
 try{
  const current=await api('/me');
  if(ended||before!==state)return;
  if(typeof current?.active!=='boolean'||!Object.hasOwn(current,'user'))return;
  if(!current.active)return closeApp('ended');
  if(!current.notice?.hash||!current.cycleId)return;
  if(current.cycleId!==before.cycleId)return closeApp('ended');
  if(before.user&&(current.user===null||current.user?.id&&current.user.id!==before.user.id||
     before.uploadCacheKey&&current.uploadCacheKey!==before.uploadCacheKey)){
   ended=true;clearTimeout(expiry);window.stopStudent?.();root.replaceChildren();
   document.querySelectorAll('dialog').forEach(d=>{d.close();d.replaceChildren()});
   // A different, valid login may already be storing new drafts in another
   // tab. Let the new page prune entries it cannot decrypt instead.
   if(current.uploadCacheKey)return location.reload();
   return clearUploads(()=>location.reload())
  }
  if(current.notice.hash!==before.notice.hash){window.stopStudent?.();return clearUploads(()=>location.reload())}
  if(before.user?.acceptedAt&&!modal.open&&current.aiNotice?.hash===before.aiNotice?.hash){
   before.user.aiAccepted=current.user.aiAccepted
  }
  if(before.user&&current.user?.quota)before.user.quota=current.user.quota;
  offset=(current.serverNow??Date.now())-Date.now()
 } catch {} finally {syncing=false;scheduleCheck()}
}
async function init(){
 try{
  state=await api('/me'+(!staff&&inviteCode?'?invite='+encodeURIComponent(inviteCode):''));
  const {user,notice}=state;
  clearTimeout(expiry);
  if(!staff){
   const cache=window.createUploadCache?.(base,state);
   if(cache?.enabled)window.uploadCache=cache;
   // Finish stale-session cleanup before showing the sign-in or consent page.
   // Never clear drafts on a normal authenticated refresh.
   else if(cache)await cache.clear();
   if(!notice||state.active===false){
    panel(state.ended?'本轮试用已结束':'在线练习还没开始', '<p>'+(state.ended?'本轮测试数据已清理。下一轮开放后，请重新注册。':'老师开启测试后，你就可以注册参加。')+'</p><button class="btn mt" id="recheck">重新检查</button>');
    $('recheck').onclick=()=>location.reload();return
   }
   offset=(state.serverNow??Date.now())-Date.now();
   scheduleCheck()
  }
  if(!user || (staff!==(user.role!=='student')))return signIn();
  if(staff){await window.startStudio(user);return offerBinding()}
  if(!user.acceptedAt||user.acceptedHash!==notice.hash)return consent();
  if(aiAvailable()&&user.aiAccepted==null)return chooseAi();
  await window.startStudent(user);
  offerBinding()
 } catch(e){if(!ended){panel('连接暂时中断','<p>'+esc(e.message)+'</p><button class="btn mt" id="reload">重新连接</button>');$('reload').onclick=()=>location.reload()}}
}
if(location.pathname===base+'/closed'){
 const titles={deleted:'你的测试数据已删除',ended:'本轮试用已结束',closed:'已退出本次试用'};
 panel(titles[location.hash.slice(1)]||'已退出','<p>可以关闭此页面。</p><button class="quiet" id="backLogin">返回登录</button>');
 $('backLogin').onclick=()=>location.replace(base+'/');
}else{
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkSession()});
 addEventListener('online',checkSession);
 addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 init()
}
})();
