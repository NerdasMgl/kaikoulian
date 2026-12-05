import {openEditorial} from './editorial-ui.js';

const html = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false
});
function time(value) {
  const date = new Date(String(value).replace(' ', 'T') + 'Z');
  return Number.isNaN(date.valueOf()) ? '—' : dateFormat.format(date);
}

function roomLink(q) {
  return 'question/' + q.id + (q.trial_id ? '/trial/' + q.trial_id : '');
}
function link(route, label, style='desk-link') {
  return '<a class="'+style+'" href="#'+html(route)+'" data-route="'+html(route)+'">'+html(label)+'</a>';
}
function queueRow(q, action) {
  return '<li class="desk-row"><div><span class="desk-meta">'+html([q.category,q.label].filter(Boolean).join(' · '))+'</span>'+
    link(roomLink(q),q.title,'desk-row-title')+'</div>'+link(roomLink(q),action,'desk-row-action')+'</li>';
}

export function openReviewQueue(screen, {api,role}) {
  const root=document.createElement('section');
  root.className='desk-page';
  screen.replaceChildren(root);
  root.innerHTML='<header class="desk-head"><h1>磨题首页</h1><div>'+link('questions','全部磨题')+
    link('rubrics','通用评分细则')+'</div></header><div data-switch class="desk-switch"></div>'+
    '<div data-room aria-busy="true"><p role="status">正在读取待看的点评…</p></div>'+
    '<div data-groups></div><p data-notice class="desk-notice" role="status"></p>';
  const host=root.querySelector('[data-room]'),switcher=root.querySelector('[data-switch]');
  const groups=root.querySelector('[data-groups]'),notice=root.querySelector('.desk-notice');
  let active=true,requestNo=0,snapshot='',data,room,current;
  function switchRoom(q) {
    if(room?.busy())return false;
    if(room?.dirty()&&!confirm('本份点评有尚未提交的意见，仍要切换吗？'))return false;
    room?.leave();
    current=q;
    room=openEditorial(host,{api,role,questionId:q.id,initialTrialId:q.trial_id,embedded:true,onChange:read});
    return true;
  }
  function draw() {
    // Keep the open recording, draft and reading position while other tasks change.
    if(!room&&data.review.length)switchRoom(data.review[0]);
    if(!room) {
      host.innerHTML='<div class="desk-clear"><h2>当前没有等你判断的点评</h2><p>'+
        (data.preparing.length?'准备完成后，点评会出现在这里。':'已经处理过的内容可以在「全部磨题」中查看。')+'</p></div>';
    }
    const selected=current && roomLink(current);
    const choices=data.review.filter(q=>roomLink(q)!==selected);
    let navigation='<span>待我判断 <b>'+data.review.length+'</b></span>';
    if(choices.length)navigation+='<label><span class="studio-sr">切换待判断的点评</span><select data-pick>'+
      '<option value="">切换题目</option>'+choices.map(q=>'<option value="'+roomLink(q)+'">'+html(q.title)+' · '+html(q.label)+'</option>').join('')+'</select></label>';
    if(current)navigation+=link(roomLink(current),'单独打开本题','desk-permalink');
    switcher.innerHTML=navigation;
    const open=new Set([...groups.querySelectorAll('details[open]')].map(node=>node.dataset.group));
    let other='';
    for(const [key,title,action] of [['ready','可以发布','查看并发布'],['preparing','Agent 正在准备','查看进度'],['attention','需要处理','查看题目']]) {
      if(!data[key].length)continue;
      other+='<details class="desk-group" data-group="'+key+'" '+(open.has(key)||key==='ready'?'open':'')+'><summary>'+title+
        '<span>'+data[key].length+'</span></summary><ul class="desk-list">'+data[key].map(q=>queueRow(q,action)).join('')+'</ul></details>';
    }
    groups.innerHTML=other;
  }
  async function read() {
    const seq=++requestNo;
    try{
      const result=await api('api/studio/review-queue');
      if(!active||seq!==requestNo)return;
      const next=JSON.stringify(result);
      if(next!==snapshot){data=result;snapshot=next;draw();}
      notice.replaceChildren();
    }catch(error){
      if(active&&seq===requestNo){
        if(!data)host.replaceChildren();
        notice.innerHTML=html(error.message)+' <button type="button" class="desk-link" data-retry>重试</button>';
      }
    }finally{if(active&&seq===requestNo)host.removeAttribute('aria-busy');}
  }
  switcher.addEventListener('change',e=>{
    const pick=data.review.find(q=>roomLink(q)===e.target.value);
    if(pick&&switchRoom(pick))draw();else e.target.value='';
  });
  notice.addEventListener('click',e=>{if(e.target.closest('[data-retry]'))read();});
  const poll=()=>{if(!document.hidden)read();};
  const timer=setInterval(poll,20000);
  document.addEventListener('visibilitychange',poll);
  read();
  return {dirty:()=>Boolean(room?.dirty()),busy:()=>Boolean(room?.busy()),leave(){
    active=false;room?.leave();clearInterval(timer);document.removeEventListener('visibilitychange',poll);
  }};
}

const categories=['综合分析','人际关系','应急应变','计划组织','特殊题型'];
export function openPublished(screen,api) {
  const root=document.createElement('section');
  root.className='desk-page';
  screen.replaceChildren(root);
  root.innerHTML='<header class="desk-head"><h1>App 题库</h1></header><p class="desk-sub">考生可从工作台同步到 App 的正式题目。</p>'+
    '<form class="desk-filter" role="search"><label><span class="studio-sr">搜索已发布题目</span><input type="search" placeholder="搜索题名或题干" maxlength="250"></label>'+
    '<label><span class="studio-sr">按题型筛选</span><select><option value="">全部题型</option>'+categories.map(c=>'<option>'+c+'</option>').join('')+
    '</select></label></form><p data-count role="status" class="desk-meta"></p><div data-list aria-busy="true"></div>';
  const list=root.querySelector('[data-list]'), count=root.querySelector('[data-count]');
  const field=root.querySelector('input'),choice=root.querySelector('select');
  let active=true,seq=0,page=1,timer;
  async function read() {
    const ticket=++seq;
    list.setAttribute('aria-busy','true');
    const query=new URLSearchParams({q:field.value.trim(),category:choice.value,page:String(page)});
    try{
      const result=await api('api/studio/published?'+query);
      if(!active||ticket!==seq)return;
      page=result.page;
      count.textContent='共 '+result.total+' 道';
      if(!result.total) {
        const filtered=Boolean(field.value.trim()||choice.value);
        list.innerHTML='<div class="desk-clear"><h2>'+(filtered?'没有找到符合条件的题目':'还没有从工作台正式上架的题目')+'</h2>'+
          (filtered?'<button type="button" data-reset class="desk-link">清除筛选</button>':'<p>磨题通过并发布后，这里会显示题目和上架版本。</p>'+link('home','去磨题首页'))+'</div>';return;
      }
      list.innerHTML='<div class="desk-releases">'+result.items.map(q=>'<details data-release="'+q.question_id+'"><summary><div><span class="desk-meta">'+
        html([q.category,q.topic].filter(Boolean).join(' · '))+'</span><strong>'+html(q.title)+'</strong></div><div class="desk-release-meta"><b>V'+q.version+'</b><time>'+
        time(q.created_at)+'</time></div></summary><div class="desk-release-body" data-history></div></details>').join('')+'</div>'+
        (result.pages>1?'<div class="desk-paging"><button data-page="-1" '+(page===1?'disabled':'')+'>上一页</button><span>'+page+' / '+result.pages+
        '</span><button data-page="1" '+(page>=result.pages?'disabled':'')+'>下一页</button></div>':'');
    }catch(error){
      if(active && ticket===seq){count.textContent='';list.innerHTML='<p role="alert">'+html(error.message)+' <button data-retry class="desk-link">重试</button></p>';}
    }finally{if(active && ticket===seq)list.removeAttribute('aria-busy');}
  }
  async function history(details){
    const box=details.querySelector('[data-history]');
    if(!details.open || ['loaded','loading'].includes(box.dataset.state))return;
    box.dataset.state='loading';box.textContent='正在读取发布记录…';
    try{
      const result=await api('api/studio/published/'+details.dataset.release);
      if(!active||!box.isConnected)return;
      const latest=result.versions[0];
      box.innerHTML='<p class="desk-question-body">'+html(latest.body)+'</p>'+link('question/'+details.dataset.release,'打开磨题记录')+
        '<h3>发布记录</h3><ul class="desk-version-list">'+result.versions.map((v,i)=>'<li><span>V'+v.version+(i===0?' · 当前版':'')+
        '</span><time>'+time(v.created_at)+'</time></li>').join('')+'</ul>';
      box.dataset.state='loaded';
    }catch(error){
      if(active&&box.isConnected){box.dataset.state='error';box.innerHTML=html(error.message)+' <button data-history-retry>重试</button>';}
    }
  }
  root.addEventListener('toggle',e=>{if(e.target.matches('details[data-release]'))history(e.target);},true);
  root.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.hasAttribute('data-history-retry'))return history(b.closest('details'));
    if(b.matches('[data-reset]')){field.value='';choice.value='';page=1;read();}
    if(b.matches('[data-retry]'))read();
    if(b.dataset.page){page+=Number(b.dataset.page);read();}
  });
  field.addEventListener('input',()=>{seq++;clearTimeout(timer);page=1;timer=setTimeout(read,220);});
  choice.addEventListener('change',()=>{clearTimeout(timer);page=1;read();});
  root.querySelector('form').addEventListener('submit',e=>{e.preventDefault();clearTimeout(timer);page=1;read();});
  read();
  return {leave(){active=false;clearTimeout(timer);}};
}
