const types = ['综合分析','人际关系','应急应变','计划组织','特殊题型'];
const stages = { new:'待开始', editing:'磨题中', review:'待复核', published:'已发布' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const activityNames = {release:'发布到题库', opinion:'提交专家意见', trial:'完成作答试评', revision:'保存细则稿', collect:'录入题目'};
const stamp = date => {
  if(!date) return '—';
  const time = new Date(date.replace(' ','T') + 'Z');
  return Number.isFinite(time.valueOf()) ? new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(time) : '—';
};
function badge(q) {
  return '<span class="st-badge st-'+q.stage+'"><i></i>'+stages[q.stage]+'</span>';
}
function questionRows(rows, full) {
  if (!rows.length) return '<p class="st-empty">没有符合条件的题目。</p>';
  const head='<thead><tr><th scope="col">题目</th><th scope="col">题型</th><th scope="col">状态</th>' +
    (full?'<th scope="col">作答</th><th scope="col">细则</th>':'')+'<th scope="col"><span class="studio-sr">打开题目</span></th></tr></thead>';
  return '<div class="st-table-wrap"><table class="st-table">'+head+'<tbody>'+rows.map(q=>
    '<tr data-q="'+q.id+'"><td><a class="st-title-link" href="#question/'+q.id+'" data-route="question/'+q.id+'">'+escape(q.title)+'</a><span class="st-mobile-type">'+escape(q.category||'待归类')+'</span></td><td>'+escape(q.category||'待归类')+'</td><td>'+badge(q)+'</td>'+
    (full?'<td>'+q.samples+' 份</td><td>'+(q.drafts?'第 '+q.drafts+' 稿':'—')+'</td>':'')+'<td aria-hidden="true">↗</td></tr>').join('')+'</tbody></table></div>';
}
function recent(entries) {
  return '<section class="st-activity"><div class="st-section-head"><h2>最近动态</h2></div>'+
    (entries.length?'<ol>'+entries.slice(0,4).map(e=>'<li><i class="st-event-dot e-'+e.action+'"></i><div><a data-route="question/'+e.question_id+'" href="#question/'+e.question_id+'">'+escape(e.title)+'</a><p>'+activityNames[e.action]+(e.action==='release'?' · V'+e.number:'')+'<time>'+stamp(e.created_at)+'</time></p></div></li>').join('')+'</ol>':'<p class="st-empty">有新的教研记录后，会显示在这里。</p>')+'</section>';
}
function focusCard(q,editor,isRecent) {
  const state = q ? (q.stage==='published'?'查看磨题记录':q.stage==='new'?'打开题目':'继续磨题') : '查看 Agent 来题';
  const cta=q?'<a href="#question/'+q.id+'" data-route="question/'+q.id+'" class="st-main-cta">'+state+' <span>↗</span></a>':editor?'<a class="st-main-cta" href="#intake" data-route="intake">'+state+' <span>→</span></a>':'';
  const heading=q?.title || '题库待收题';
  return '<article class="st-focus"><div class="st-focus-art" aria-hidden="true"></div><div class="st-focus-copy"><div class="st-focus-label"><i></i>'+(isRecent?'上次查看':q?'当前题目':'收题')+'</div>'+
   '<h2>'+escape(heading)+'</h2>'+(q?'<div class="st-focus-meta">'+escape(q.category||'待归类')+'<i></i>'+q.samples+' 份作答'+(q.drafts?'<i></i>第 '+q.drafts+' 稿':'')+'</div>':'<p>收录第一道面试题后，就可以开始打磨点评细则。</p>')+cta+'</div></article>';
}
function progress(rows) {
  const cards = [['new','待开始'],['active','磨题中'],['published','已发布']];
  return '<section class="st-progress"><div class="st-section-head"><h2>磨题进度</h2></div><dl>'+cards.map(([key,label])=>{
    const n=rows.filter(q=>key==='active'?['editing','review'].includes(q.stage):key===q.stage).length;
    return '<div><dt><button type="button" data-stage-link="'+key+'"><i class="st-indicator i-'+key+'"></i>'+label+'</button></dt><dd>'+n+'</dd></div>';
  }).join('')+'</dl></section>';
}
function categoryOptions() {return '<option value="">全部题型</option>'+types.map(t=>'<option>'+t+'</option>').join('');}

export function openStudioHome(screen,{api,role,library=false,filter='',openQuestion,goToList,reportCounts}) {
  let data=null, active=true, category='', stage=filter, search='', page=1, sequence=0;
  const editor=Boolean(role);
  const holder=document.createElement('section');holder.className='st-dashboard';screen.replaceChildren(holder);
  const current=()=>active && holder.isConnected;
  const lastKey='kkl.studio.last-question.'+location.pathname;
  function heading() {
    const extra=library?'<button class="st-small-link" data-reload aria-label="刷新题库">刷新 ↻</button>': '';
    return '<header class="st-page-head"><h1>'+(library?'全部磨题':'磨题首页')+'</h1><div>'+extra+
     (editor?'<a class="st-compose" href="#intake" data-route="intake">搜题 <b aria-hidden="true">→</b></a>':'')+'</div></header>';
  }
  function renderLibrary(){
    const list=holder.querySelector('[data-list]'); if(!list||!data) return;
    const query=search.trim().toLocaleLowerCase();
    const rows=data.questions.filter(q=>(!category||category===q.category)&&(!query||q.title.toLocaleLowerCase().includes(query)||q.excerpt.toLocaleLowerCase().includes(query)) && (!stage||(stage==='active'?q.stage==='review'||q.stage==='editing':q.stage===stage)));
    const start=(page-1)*15;
    list.innerHTML=questionRows(rows.slice(start,start+15),true)+'<div class="st-list-footer"><span>共 '+rows.length+' 道题</span>'+
      (rows.length>15?'<div><button data-prev '+(page===1?'disabled':'')+'>上一页</button><span>'+page+' / '+Math.ceil(rows.length/15)+'</span><button data-next '+(start+15>=rows.length?'disabled':'')+'>下一页</button></div>':'')+'</div>';
  }
  function render(){
    reportCounts?.(data);
    if(library){
      holder.innerHTML=heading()+'<div class="st-library"><div class="st-toolbar"><label class="st-search"><i class="st-mag"></i><input type="search" placeholder="查找题名或题干" aria-label="查找题名或题干"></label><label><span class="studio-sr">筛选题型</span><select data-category>'+categoryOptions()+'</select></label><label><span class="studio-sr">筛选状态</span><select data-stage><option value="">全部状态</option><option value="new">待开始</option><option value="active">磨题中（含待复核）</option><option value="editing">磨题中 · 尚未试评</option><option value="review">待复核</option><option value="published">已发布</option></select></label></div><div data-list></div></div>';
      if(data.archive) holder.insertAdjacentHTML('beforeend','<p><a class="st-small-link" href="#rounds" data-route="rounds">查看旧版按题型保存的教研记录</a></p>');
      holder.querySelector('input').value=search;holder.querySelector('[data-category]').value=category;holder.querySelector('[data-stage]').value=stage;renderLibrary();return;
    }
    let last='';try{last=sessionStorage.getItem(lastKey);}catch{}
    const seen=data.questions.find(q=>String(q.id)===last);
    const focus=seen || data.questions.find(q=>q.stage==='review'||q.stage==='editing') || data.questions[0];
    holder.innerHTML=heading()+'<div class="st-upper">'+focusCard(focus,editor,!!seen)+progress(data.questions)+'</div><div class="st-lower"><section class="st-index"><div class="st-section-head"><h2>题目索引</h2><a href="#questions" data-route="questions" class="st-small-link">查看全部 <span>→</span></a></div>'+
     (data.questions.length?questionRows(data.questions.slice(0,5),false):'<p class="st-empty">题库里还没有题目。</p>')+'</section>'+recent(data.activity)+'</div>';
  }
  async function read(){
    const seq=++sequence;holder.setAttribute('aria-busy','true');
    try{const result=await api('api/studio');if(current()&&seq===sequence){data=result;render();}}
    catch(e){if(current()&&seq===sequence){holder.innerHTML=heading()+'<p class="st-empty" role="alert">'+escape(e.message)+' <button data-reload class="st-small-link">重试</button></p>';}}
    finally{if(current()&&seq===sequence)holder.removeAttribute('aria-busy');}
  }
  holder.addEventListener('click',e=>{
    const a=e.target.closest('[data-route]');if(a)return;
    const b=e.target.closest('button');
    if(b?.hasAttribute('data-reload'))return read();
    if(b?.dataset.stageLink)return goToList(b.dataset.stageLink);
    if(b?.hasAttribute('data-prev')){page--;renderLibrary();return;}
    if(b?.hasAttribute('data-next')){page++;renderLibrary();return;}
    const row=e.target.closest('[data-q]');if(row)openQuestion(Number(row.dataset.q));
  });
  holder.addEventListener('input',e=>{if(e.target.type==='search'){search=e.target.value;page=1;renderLibrary();}});
  holder.addEventListener('change',e=>{if(e.target.matches('[data-category],[data-stage]')){category=holder.querySelector('[data-category]').value;stage=holder.querySelector('[data-stage]').value;page=1;renderLibrary();}});
  holder.innerHTML=heading()+'<p class="st-empty" role="status">正在读取题库…</p>';read();
  return {leave:()=>{active=false;}};
}
