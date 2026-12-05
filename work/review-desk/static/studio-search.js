import {sourceMarkup} from './studio-collector.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[c]));
const emptyFilters = () => ({date:'',agent:'',status:'',category:'',batch:'',batch_key:'',undated:'',receipt:'',page:1});
const categories = ['综合分析','人际关系','应急应变','计划组织','特殊题型'];
const states = {auto:'自动收录',manual:'人工收录',accepted:'旧记录已入库',duplicate:'重复',review:'待核对',
  skipped:'已跳过',sorting:'整理中',classified:'已归类'};
const runs = {done:'搜题完成',partial:'部分题源未完成',running:'搜题中',failed:'搜题失败',
  interrupted:'搜题中断',unreported:'批次未记录'};
const people = {admin:'管理员',uploader:'录题专家',reviewer:'点评专家',auto:'工作台'};
const stats = [['received','收到'],['duplicate','重复'],['classified','已归类'],['review','待核对']];
const fmt = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',
  hour:'2-digit',minute:'2-digit',hour12:false});
const dated = value => {
  if(value == null) return '未记录';
  const date = typeof value === 'number' ? new Date(value*1000)
    : new Date(String(value).replace(' ','T').replace(/^(\d{4}-.+T\d\d:\d\d:\d\d)$/,'$1Z'));
  return Number.isFinite(date.getTime()) ? fmt.format(date) : '未记录';
};
const query = params => new URLSearchParams(Object.entries(params).filter(([,v]) => v !== '' && v != null)).toString();
const post = data => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
const versionLink = version => version
  ? '<button type="button" class="sr-text sr-version" data-version="'+esc(version)+'">'+esc(version)+'</button>' : '未记录版本';
const stateTag = state => '<span class="sr-state sr-state-'+esc(state)+'">'+esc(states[state] || runs[state] || state)+'</span>';
const button = (attr,label) => '<button type="button" class="sr-text" '+attr+'>'+esc(label)+'</button>';
const pagination = (page,more) => page>1 || more
  ? '<nav class="sr-pages" aria-label="翻页"><button type="button" data-page="'+(page-1)+'" '+(page<2?'disabled':'')+'>上一页</button><span>第 '+page+' 页</span><button type="button" data-page="'+(page+1)+'" '+(!more?'disabled':'')+'>下一页</button></nav>' : '';

function countLink(row,key,label) {
  const value=row.counts[key];
  return (row.kind==='unbatched' || row.tracked) && value!=null
    ? '<button type="button" class="sr-count" data-log-items="'+esc(key)+'" aria-label="'+esc(label+' '+value+' 道，查看题目')+'"><span>'+esc(label)+'</span><b>'+value+'</b></button>'
    : '<span class="sr-count"><span>'+esc(label)+'</span><b>'+(value==null?'—':value)+'</b></span>';
}

function logRows(rows) {
  if(!rows.length) return '<p class="sr-empty">这个范围还没有搜题记录。</p>';
  let day='';
  return rows.map(row => {
    const heading=day!==row.day ? '<h3 class="sr-day"><time>'+esc(row.day||'收件日期未记录')+'</time></h3>' : '';
    day=row.day;
    const source=row.kind==='unbatched'?'未上报批次的投递':row.kind==='builtin'?'内置公开题源':'外部 Agent';
    const name=row.kind==='unbatched'?'按收件日期归档':row.kind==='builtin'?'第 '+row.batch_key+' 批':row.batch_key;
    const clock=row.kind==='unbatched'?'任务开始、结束时间未记录。'
      :'开始 '+dated(row.started)+'　·　'+(row.finished?'结束 '+dated(row.finished):'尚未回报结束');
    const details=row.kind!=='unbatched' && row.tracked ? button('data-attempts="'+row.id+'"','批次详情'):'';
    const extra=['sorting','skipped'].filter(k=>row.counts[k]>0).map(k=>'<button type="button" class="sr-text" data-log-items="'+k+'">'+states[k]+' '+row.counts[k]+'</button>').join('');
    const foot=row.kind!=='unbatched'&&!row.tracked?'旧日志只保留了合计数，没有逐题名单。'
      :row.processed?'本批核对已完成。':'';
    return heading+'<article class="sr-log" data-log="'+esc(row.id||'unbatched')+'" data-day="'+esc(row.day)+'" data-agent="'+esc(row.agent)+'">'+
      '<div class="sr-log-top"><div class="sr-log-name"><span>'+esc(source)+'</span><h4>'+esc(row.agent)+'</h4></div>'+stateTag(row.status)+'</div>'+
      '<div class="sr-log-meta"><b>'+esc(name)+'</b><span>'+esc(clock)+'</span></div>'+
      '<div class="sr-numbers">'+stats.map(([k,l])=>countLink(row,k,l)).join('')+'</div>'+
      (details||extra||foot?'<div class="sr-log-foot"><span>'+esc(foot)+'</span>'+extra+details+'</div>':'')+
      (row.error?'<p class="sr-warning">'+esc(row.error)+'</p>':'')+'</article>';
  }).join('');
}

function itemRows(rows) {
  if(!rows.length) return '<p class="sr-empty">这个范围还没有来题。</p>';
  return '<ul class="sr-items">'+rows.map(i=>'<li><button class="sr-row" type="button" data-item="'+i.id+'"><div><strong>'+esc(i.title)+'</strong><small>'+esc([i.agent,i.source,dated(i.received)].filter(Boolean).join(' · '))+'</small></div><span class="sr-item-cat">'+esc(i.category || '题型待定')+'</span>'+stateTag(i.state)+'<span class="sr-arrow" aria-hidden="true">›</span></button></li>').join('')+'</ul>';
}

function skillsView(data) {
  const s=data.current;
  const scores=['agent','deepseek'].map(key=>{
    const score=s.verification[key];
    return '<div><dt>'+(key==='agent'?'外部 Agent':'工作台 DeepSeek')+' 与人工复核一致</dt><dd>'+(score.total?score.correct+' / '+score.total:'暂无已核对的新题')+'</dd></div>';
  }).join('');
  return '<section class="sr-skill"><div class="sr-section-head"><h2>生效中的分类 Skill</h2><a class="sr-text" href="static/studio-question-intake.zip" download="开口练收题Skill.zip">下载收题 Skill ↓</a></div>'+
    '<p class="sr-muted">全国题目共用五类。这里的规律来自老师确认过的 '+s.confirmed_count+' 道题。</p>'+
    '<div class="sr-cats">'+categories.map(c=>'<span>'+esc(c)+' <b>'+Number(s.counts[c]||0)+'</b></span>').join('')+'</div>'+
    '<dl class="sr-metrics">'+scores+'</dl>'+versionLink(s.version)+'</section>'+
    '<section class="sr-panel"><div class="sr-section-head"><h2>生效记录</h2></div><ul class="sr-versions">'+data.versions.map((v,i)=>'<li><span>'+esc(dated(v.activated))+(data.page===1&&i===0?' · 当前':'')+'</span>'+versionLink(v.version)+'</li>').join('')+'</ul>'+pagination(data.page,data.more)+'</section>';
}

function detailView(item) {
  const open=['sorting','review'].includes(item.state);
  const chosen=item.model_category || item.submitted_category || '';
  const version=(label,cat,v)=>'<div class="sr-rule-row"><b>'+label+'</b><span>'+esc(cat || '未提供')+'</span>'+versionLink(v)+'</div>';
  const progress=item.question_id && (item.prepared || item.revisions || item.published || item.preparation?.status!=='new')
    ? esc([item.preparation?.label,item.preparation?.next_action].filter(Boolean).join(' · '))
    : (item.question_id && item.decision && item.batch?'等待本批搜题结束、全部疑难题核对完毕。':'');
  const controls=open?'<form class="sr-review" data-review><h2>核对这道题</h2><div class="sr-edit-grid"><label>题名<input name="title" required maxlength="200" value="'+esc(item.model_title || item.title)+'"></label>'+
    '<label>题型<select name="category" aria-label="题型" required><option value="">请选择</option>'+categories.map(c=>'<option '+(chosen===c?'selected':'')+'>'+esc(c)+'</option>').join('')+'</select></label></div>'+
    '<div class="sr-actions"><button class="sr-primary" type="submit">确认收录</button>'+
       button('data-skip-open','跳过这道题')+(item.sort_status==='failed'?button('data-retry-sort','重试自动分类'):'')+'</div>'+
    '<div class="sr-skip" data-skip-box hidden><label>跳过原因（选填）<input name="reason" maxlength="500"></label><button class="sr-ghost" type="button" data-skip>确认跳过</button></div></form>':'';
  return '<div class="sr-section-head"><h2>'+esc(item.title)+'</h2>'+stateTag(item.state)+'</div>'+
    '<p class="sr-muted">'+esc(item.agent)+' · '+esc(item.received?dated(item.received)+' 收到':'收件日期未记录')+(item.batch?' · '+esc(item.batch_key):' · 批次未记录')+'</p>'+
    '<section class="sr-panel"><h3>原题</h3><p class="sr-prose">'+esc(item.body)+'</p>'+
    (item.materials?'<h3>材料</h3><p class="sr-prose">'+esc(item.materials)+'</p>':'')+
    '<h3>题源</h3><p>'+esc([item.source_kind,item.source].filter(Boolean).join(' · '))+
      (item.source_url?'　'+sourceMarkup(item.source_url,'查看原文'):'')+'</p>'+
    (item.source_count>1?'<p>'+button('data-shared-receipt="'+item.receipt+'"','查看这道题的 '+item.source_count+' 次投递')+'</p>':'')+
    (item.state==='duplicate' ? '<p class="sr-muted">这次来题与已有题目重复。'+(item.original_delivery_id && item.original_delivery_id!==item.id ? ' '+button('data-item="'+item.original_delivery_id+'"','查看首次来题'):'')+'</p>':'')+'</section>'+
    '<section class="sr-panel"><h3>分类记录</h3>'+version('投递建议',item.submitted_category,item.submitted_version)+version('工作台复核',item.model_category,item.model_version)+
    (item.decision?version(people[item.actor] || '人工处理',item.decision==='skipped'?'已跳过':item.reviewed_category,item.review_version):'')+
    (item.changes||[]).map(c=>'<p class="sr-muted">'+esc(dated(c.changed))+' 题库中修正　'+esc(c.old_category||'未分类')+' → '+esc(c.category)+'</p>').join('')+
    (item.more_changes?button('data-more-changes','更早的人工修正'):'')+
    (item.decision && item.decision!=='skipped' && !item.question_id?'<p class="sr-muted">原题已从题库移除，这里保留收录记录。</p>':'')+
    (item.reason?'<p class="sr-note">'+esc(item.reason)+'</p>':item.state==='sorting'?'<p class="sr-muted">工作台正在整理这道题。</p>':'')+'</section>'+
    (controls||'')+(item.question_id?'<section class="sr-panel"><div class="sr-section-head"><h3>磨题进度</h3>'+button('data-question="'+item.question_id+'"','打开单题 →')+'</div><p>'+ (progress || esc(item.preparation?.label || '已收入题库'))+'</p></section>':'');
}

function connectionPanel(config) {
  return '<section class="sr-panel"><h2>收题接口</h2><p>把收题密钥放入 Agent 的秘密设置，按下载包里的步骤接入。</p>'+
    (config?'<dl class="sr-connection">'+[['投递地址',config.url],['开始批次',config.batch_start_url],['结束批次',config.batch_finish_url],['分类规则',config.classification_url]].map(([k,v])=>'<div><dt>'+k+'</dt><dd><code>'+esc(v)+'</code></dd></div>').join('')+'</dl>'+
      '<details><summary>显示收题密钥</summary><code class="sr-secret">'+esc(config.token)+'</code></details><details><summary>兼容旧任务的逐题模板</summary><pre>'+esc(JSON.stringify(config.template,null,2))+'</pre></details>':
      button('data-show-key','读取接入信息'))+
    '<p><a class="sr-text" href="static/studio-question-intake.zip" download="开口练收题Skill.zip">下载收题 Skill ↓</a></p></section>';
}

export function openSearch(screen,{api,onQuestion}) {
  const root=document.createElement('section');
  root.className='sr-search';
  screen.replaceChildren(root);
  let view='logs', params=emptyFilters(), detail=null, stack=[];
  let active=true, editing=false, saving=false, readId=0, readController=null, timer;
  let info=null, data=null, key=null, message='';
  const current=()=>active && root.isConnected;
  const clean=()=>!editing || window.confirm('这道题的修改还没保存，离开后会丢掉。继续离开吗？');
  const heading=()=>'<header class="sr-head"><h1>搜题</h1><div>'+
    (view==='logs'?'<button type="button" data-run class="sr-primary" '+(!info?.enabled||info?.running?'disabled':'')+'>'+(info?.running?'正在搜题…':'立即搜题')+'</button>':'')+'</div></header>';
  const tabs=()=>'<nav class="sr-tabs" aria-label="搜题页面">'+[['logs','每日记录'],['items','全部来题'],['skills','分类 Skill']].map(([id,t])=>'<button type="button" data-view="'+id+'" '+(view===id?'aria-current="page"':'')+'>'+t+'</button>').join('')+'</nav>';
  function filterBar() {
    const list=info?.agents||[];
    return '<form class="sr-filters" data-filters><label>日期<input type="date" name="date" value="'+esc(params.date)+'"></label><label>来源 Agent<input name="agent" maxlength="100" list="sr-agents" placeholder="全部 Agent" value="'+esc(params.agent)+'"></label>'+
      '<datalist id="sr-agents">'+list.map(a=>'<option value="'+esc(a)+'">').join('')+'</datalist>'+
      (view==='items'?'<label>批次<input name="batch_key" maxlength="160" placeholder="批次名或 #编号" value="'+esc(params.batch_key)+'"></label>'+
        '<label>题型<select name="category" aria-label="筛选题型"><option value="">全部题型</option>'+[...categories,'unclassified'].map(c=>'<option value="'+esc(c)+'" '+(c===params.category?'selected':'')+'>'+esc(c==='unclassified'?'待归类':c)+'</option>').join('')+'</select></label>':'')+
      (view==='items'?'<label>处理状态<select name="status" aria-label="处理状态"><option value="">全部状态</option>'+Object.entries(states).map(([k,v])=>'<option value="'+k+'" '+(k===params.status?'selected':'')+'>'+v+'</option>').join('')+'</select></label>':'')+
      '<button type="submit" class="sr-ghost">筛选</button>'+
      (params.date||params.agent||params.status||params.category||params.batch||params.batch_key||params.undated||params.receipt?button('data-clear','清除筛选'):'')+'</form>';
  }
  function draw(){
    if(!current())return;
    let body='';
    const back=stack.length?button('data-back','← 返回'+({logs:'每日记录',items:'来题列表',detail:'题目详情',skills:'分类 Skill',batch:'批次详情',version:'规则正文'}[stack.at(-1).view]||'')):'';
    if(!data) body='<p class="sr-empty" role="status">正在读取…</p>';
    else if(view==='logs') body='<div class="sr-subhead"><h2>搜题日志</h2><span>北京时间</span></div>'+filterBar()+logRows(data.logs)+pagination(data.page,data.more)+
      '<details class="sr-settings"><summary>题源与 Agent 接入</summary><p>'+esc(info.enabled?'内置搜题时间为'+info.frequency:'此环境已关闭内置搜题。')+'</p><ul>'+
      (info.sources||[]).map(s=>'<li>'+sourceMarkup(s.url,s.name)+'</li>').join('')+'</ul>'+button('data-connect','外部 Agent 接入')+'</details>';
    else if(view==='items') body='<div class="sr-subhead"><h2>全部来题</h2>'+(params.batch?'<span>'+esc(params.batch==='unbatched'?'批次未记录':'已选批次 #'+params.batch)+'</span>':'')+'</div>'+filterBar()+itemRows(data.items)+pagination(data.page,data.more);
    else if(view==='skills') body=skillsView(data);
    else if(view==='version') body='<div class="sr-section-head"><h2>分类规则正文</h2></div><p class="sr-muted">'+esc(data.version)+'</p><pre class="sr-rules">'+esc(data.markdown)+'</pre>';
    else if(view==='detail') body=detailView(data);
    else if(view==='connection') body=connectionPanel(key);
    else if(view==='batch') {
      const b=data.batch;
      body='<div class="sr-section-head"><h2>'+esc(b.agent)+'</h2>'+stateTag(b.status)+'</div><p class="sr-muted">'+esc(b.batch_key)+' · 开始 '+esc(dated(b.started))+' · '+(b.finished?'结束 '+dated(b.finished):'尚未回报结束')+'</p>'+
        '<section class="sr-panel"><h3>运行记录</h3>'+data.attempts.map(a=>'<article class="sr-attempt"><b>第 '+a.attempt+' 次</b>'+stateTag(a.status)+'<small>'+esc(dated(a.started))+' → '+esc(dated(a.finished))+'</small>'+(a.error?'<p>'+esc(a.error)+'</p>':'')+'</article>').join('')+
        (data.more?button('data-more-attempts','更早的尝试'):'')+'</section>'+button('data-batch-items="'+b.id+'"','查看这批来题 →');
    }
    root.innerHTML=heading()+tabs()+(back?'<div class="sr-back">'+back+'</div>':'')+'<p class="sr-status" role="status" '+(!message?'hidden':'')+'>'+esc(message)+'</p>'+body;
    root.setAttribute('aria-busy',String(saving));
    if(saving)root.querySelectorAll('button,input,select').forEach(b=>b.disabled=true);
  }
  function notice(text) {
    message=text;
    const node=root.querySelector('.sr-status');
    if(node){node.textContent=text;node.hidden=!text;}
  }
  function schedule(){
    clearTimeout(timer);
    const pending=(view==='logs' && (data?.logs||[]).some(l=>l.status==='running'||l.counts.sorting)) ||
      (view==='items' && (data?.items||[]).some(i=>i.state==='sorting'));
    if(pending) timer=setTimeout(()=>{if(!current())return;if(editing||saving||document.hidden||root.contains(document.activeElement)||root.querySelector('details[open]'))schedule();else read(true);},12000);
  }
  async function read(quiet=false){
    clearTimeout(timer);readController?.abort();
    const seq=++readId;
    readController=new AbortController();
    if(!quiet){data=null;draw();}
    const opts={signal:readController.signal};
    try {
      let value;
      if(view==='connection') value={};
      else if(view==='detail') value=await api('api/editorial/search/items/'+detail,opts);
      else if(view==='version') value=await api('api/editorial/classification-skill?'+query({version:detail}),opts);
      else if(view==='batch') value=await api('api/editorial/search/batches/'+detail,opts);
      else if(view==='skills') value=await api('api/editorial/search/skills?'+query({page:params.page}),opts);
      else value=await api('api/editorial/search/'+view+'?'+query(params),opts);
      if(!current()||seq!==readId || (quiet && editing))return;
      data=value;
      if(view==='logs')info=value;
      draw();schedule();
    }catch(e){
      if(!current() || seq!==readId)return;
      notice(e.message);
      if(!quiet){
        root.querySelector('.sr-empty')?.remove();
        root.insertAdjacentHTML('beforeend',button('data-retry','重新读取'));
      }
    }
  }
  function go(next,id=null,{remember=true,filters=null}={}){
    if(saving||!clean())return;
    if(remember)stack.push({view,detail,params:{...params}});else stack=[];
    if(view==='connection')key=null;
    view=next;detail=id;params={...emptyFilters(),...filters};
    editing=false;message='';read();
  }
  function back(){
    if(saving||!stack.length||!clean())return;
    const prior=stack.pop();
    if(view==='connection')key=null;
    view=prior.view;detail=prior.detail;params=prior.params;editing=false;message='';read();
  }
  async function mutate(fn,success){
    if(saving)return;
    saving=true;clearTimeout(timer);notice('正在保存…');
    root.setAttribute('aria-busy','true');
    const controls=[...root.querySelectorAll('button,input,select')].filter(b=>!b.disabled);
    controls.forEach(b=>b.disabled=true);
    try{
      const result=await fn();
      if(!current())return;
      editing=false;message=typeof success==='function'?success(result):success;
      await read(true);
    }catch(e){if(current())notice(e.message);}
    finally{
      saving=false;
      if(current()){
        root.setAttribute('aria-busy','false');
        if(controls.some(b=>b.isConnected))controls.forEach(b=>b.disabled=false);
        else draw();
        schedule();
      }
    }
  }
  root.addEventListener('input',e=>{if(e.target.closest('[data-review]'))editing=true;});
  root.addEventListener('submit',event=>{
    event.preventDefault();
    if(saving)return;
    const form=event.target, fields=new FormData(form);
    if(form.matches('[data-filters]')){
      const batchKey=String(fields.get('batch_key')||'').trim();
      params={...params,date:fields.get('date')||'',agent:String(fields.get('agent')||'').trim(),status:fields.get('status')||'',
        category:fields.get('category')||'',undated:fields.get('date')?'':params.undated,batch:batchKey?'':params.batch,batch_key:batchKey,page:1};
      message='';read();
    }else if(form.matches('[data-review]')){
      const values={title:fields.get('title'),category:fields.get('category')};
      mutate(()=>api('api/editorial/intake/'+data.receipt+'/accept',post(values)),'已收录这道题。');
    }
  });
  root.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b||b.disabled||saving)return;
    if(b.dataset.view) return go(b.dataset.view,null,{remember:false});
    if(b.hasAttribute('data-back'))return back();
    if(b.hasAttribute('data-retry'))return read();
    if(b.hasAttribute('data-clear')){params=emptyFilters();return read();}
    if(b.dataset.page){params.page=Number(b.dataset.page);return read();}
    if(b.dataset.item)return go('detail',Number(b.dataset.item));
    if(b.dataset.sharedReceipt)return go('items',null,{filters:{receipt:b.dataset.sharedReceipt,page:1}});
    if(b.dataset.version)return go('version',b.dataset.version);
    if(b.dataset.question && clean())return onQuestion(Number(b.dataset.question));
    if(b.dataset.attempts)return go('batch',Number(b.dataset.attempts));
    if(b.dataset.batchItems)return go('items',null,{filters:{date:'',agent:'',status:'',batch:b.dataset.batchItems,page:1}});
    if(b.dataset.logItems){
      const log=b.closest('[data-log]');
      return go('items',null,{filters:{date:log.dataset.day,undated:log.dataset.day?'':'1',agent:log.dataset.agent,batch:log.dataset.log,status:b.dataset.logItems==='received'?'':b.dataset.logItems,page:1}});
    }
    if(b.hasAttribute('data-run'))return mutate(()=>api('api/collection/run',post({})),r=>r.started?'已开始从公开题源搜题。':'已有搜题任务在运行。');
    if(b.hasAttribute('data-connect'))return go('connection');
    if(b.hasAttribute('data-show-key'))return mutate(async()=>{key=await api('api/editorial/intake-key');},'已读取接入信息。');
    if(b.hasAttribute('data-more-changes')){
      const old=data,seq=readId;b.disabled=true;
      api('api/editorial/search/items/'+detail+'/changes?before='+old.changes.at(-1).id).then(next=>{
        if(current()&&seq===readId){old.changes.push(...next.changes);old.more_changes=next.more;draw();}
      }).catch(e=>{if(current()&&seq===readId){notice(e.message);b.disabled=false;}});return;
    }
    if(b.hasAttribute('data-more-attempts')){
      const old=data,seq=readId;
      b.disabled=true;
      api('api/editorial/search/batches/'+detail+'?before='+old.attempts.at(-1).attempt).then(next=>{
        if(current()&&seq===readId){old.attempts.push(...next.attempts);old.more=next.more;draw();}
      }).catch(e=>{if(current()&&seq===readId){notice(e.message);b.disabled=false;}});return;
    }
    if(b.hasAttribute('data-retry-sort'))return mutate(()=>api('api/editorial/intake/'+data.receipt+'/sort',post({})),'已重新分类。');
    if(b.hasAttribute('data-skip-open')){const box=root.querySelector('[data-skip-box]');box.hidden=!box.hidden;if(!box.hidden)box.querySelector('input').focus();return;}
    if(b.hasAttribute('data-skip')){
      const reason=root.querySelector('[name=reason]').value;
      return mutate(()=>api('api/editorial/intake/'+data.receipt+'/skip',post({reason})),'已跳过这道题。');
    }
  });
  read();
  return {leave(){active=false;readId++;readController?.abort();clearTimeout(timer);key=null;},dirty:()=>editing,busy:()=>saving,
    refresh:()=>!editing&&!saving&&read(true)};
}
