const fixture = JSON.parse(document.getElementById('fixture').textContent);
const questions = fixture.questions;
const byId = new Map(questions.map(q => [q.id, q]));
const TYPES = ['综合分析','人际关系','应急应变','计划组织','特殊题型'];
const PAGE_SIZE = 5;
const STORAGE = fixture.online ? 'kaikoulian.cloud.review-notebook.v1' : 'kaikoulian.local.review-notebook.v1';
const iconPaths = {
  review:'<path d="M5 4.5h13v15H5zM8 8h7M8 11.5h5M8 15h3"/>',
  search:'<circle cx="10" cy="10" r="5.7"/><path d="m14.4 14.4 4.7 4.7"/>',
  bank:'<path d="M3.5 5.5h4v13h-4zM9.5 5.5h3.5v13H9.5zM15 6.4l3.3-.9 3.1 12.2-3.4.8z"/>',
  feedback:'<path d="M4 5.2h16v11.2H9l-5 3.3zM7.5 9h9M7.5 12h6"/>',
  left:'<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',right:'<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
  back:'<path d="m10 6-6 6 6 6M5 12h15"/>',check:'<path d="m4.5 12 4.6 4.6 10.4-10.4"/>',
  play:'<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',pause:'<path d="M8 5v14m8-14v14" stroke-width="3.5"/>',
  rewind:'<path d="M4 9.5a8 8 0 1 1 0 5M4 4.8v5h5"/><text x="12" y="15.5" fill="currentColor" stroke="none" text-anchor="middle" font-size="10" font-weight="700">5</text>',
  forward:'<path d="M20 9.5a8 8 0 1 0 0 5M20 4.8v5h-5"/><text x="12" y="15.5" fill="currentColor" stroke="none" text-anchor="middle" font-size="10" font-weight="700">5</text>',
  edit:'<path d="m5 16-.8 3.8 4-.7L19.4 8l-3.2-3.1zM14.5 6.8l3 3"/>',
  sound:'<path d="M4 10v4m4-7v10m4-13v16m4-13v10m4-7v4"/>',
  mic:'<rect x="9" y="2.8" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"/>',
  list:'<path d="M8 6h12M8 12h12M8 18h12M4 6h.2M4 12h.2M4 18h.2"/>',
  arrow:'<path d="M5 15h7a4 4 0 0 0 4-4V5m-4 4 4-4 4 4"/>'
};
function icon(key){return '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+iconPaths[key]+'</svg>';}
const ICO={list:icon('list'),mic:icon('mic')};
const main=document.getElementById('main'), audio=document.getElementById('audio');
const compact=matchMedia('(max-width:900px)');
function esc(value){return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
function time(seconds){const whole=Math.floor(Math.max(0,seconds||0));return String(Math.floor(whole/60)).padStart(2,'0')+':'+String(whole%60).padStart(2,'0');}
function blankState(){return {...structuredClone(fixture.other),progress:{},notes:{},drafts:{},seen:{},clauseChoices:{},submittedClauses:{},edits:{},bankFilter:'全部',fbFilter:'全部',searchFilter:'全部',onlyDoubtful:false};}
function loadState(){
  try{return {...blankState(),...JSON.parse(localStorage.getItem(STORAGE)||'{}')};}
  catch{return blankState();}
}
let state=loadState(), lastList='#review', lastRow=null, savedListY=0;
let question=null, sample=null, sampleIndex=0, visibleVersion=0;
let links=[], selected=null, segmentOnly=null, hoverKey=null, activeEnd=null, playRequest=0, frame=0;
let observer=null, resizeFrame=0, toastTimer=0, lastPaint=0, renderedSection='';
function save(){try{localStorage.setItem(STORAGE,JSON.stringify(state));}catch{}}
function showToast(message){const el=document.getElementById('toast');el.textContent=message;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),2800);}
function reviewKey(q){return q.reviewKey||q.id;}
function progress(q){return state.progress[reviewKey(q)]||{step:'initial',first:0,verify:1};}
let incomingQuestions=[];
function pending(){return [...incomingQuestions,...questions].filter(q=>progress(q).step!=='done');}
function status(q){
  if(q.progressLabel)return q.progressLabel;
  if(!q.answers.length)return '待作答';
  const p=progress(q);
  if(p.step==='done')return '已完成';
  if(p.step==='verify')return '待终验';
  const saved=p.noted;
  return saved?'已提意见':'待复核';
}
function parseRoute(){
  const [path,qs='']=location.hash.slice(1).split('?');const [section,id]=path.split('/');
  return {section:section||'review',id,params:new URLSearchParams(qs)};
}
function listHash(params){const p=new URLSearchParams();for(const name of ['p','type','q'])if(params.get(name)&&!(name==='p'&&params.get(name)==='1'))p.set(name,params.get(name));return '#review'+(p.size?'?'+p:'');}
function questionLink(id){return '#question/'+encodeURIComponent(id)+lastList.slice(7);}
function navigate(hash){if(location.hash===hash)render();else location.hash=hash.slice(1);}
function goTo(hash,replace=false){if(replace){history.replaceState(null,'',hash);render();}else navigate(hash);}
function nav(){
  const here=parseRoute().section, items=[['review','磨题',pending().length],['search','搜题',0],['bank','App 题库',0],['feedback','考生反馈',0]];
  document.getElementById('navigation').innerHTML=items.map(([key,name,count])=>{
    const active=key===here||(here==='question'&&key==='review');
    return '<a href="'+(key==='review'?esc(lastList):'#'+key)+'" '+(active?'aria-current="page"':'')+'>'+icon(key)+'<span>'+name+'</span>'+(count?'<small>'+count+'</small>':'')+'</a>';
  }).join('');
}
function stopMedia(){
  flowTicket++; leaveOpinions(); workView=null;
  leaveCoaching();
  playRequest++;activeEnd=null;cancelAnimationFrame(frame);audio.pause();
  if(audio.hasAttribute('src')){audio.removeAttribute('src');audio.load();}
  observer?.disconnect();observer=null;cancelAnimationFrame(resizeFrame);
  question=null;sample=null;links=[];selected=null;hoverKey=null;segmentOnly=null;
}
function closeMenu(){
  const drawer=document.getElementById('nav-drawer');
  if(drawer.open)drawer.close();
  const panel=document.getElementById('nav-panel');
  if(panel.parentNode===drawer)document.querySelector('.sidebar').append(panel);
  document.getElementById('menu-toggle').setAttribute('aria-expanded','false');
}
function render(){
  const r=parseRoute();const fromDetail=Boolean(question);
  if(fixture.online && r.section==='question' && /^cloud-[1-9]\d*$/.test(r.id)){
    location.replace('../library/question/'+r.id.slice(6));return;
  }
  const moved=renderedSection!==r.section;renderedSection=r.section;
  stopMedia();closeMenu();
  document.body.classList.toggle('sheet-open',r.section==='question'&&byId.has(r.id));
  if(r.section==='question'&&byId.has(r.id)){
    lastList=listHash(r.params);nav();detail(byId.get(r.id));
    if(r.params.get('at')==='answer')document.querySelector('.answer-section').scrollIntoView({block:'start'});
    else window.scrollTo(0,0);
    return;
  }
  if(['search','bank','feedback'].includes(r.section)){
    state.tab=r.section;nav();main.className='other';
    if(fixture.online){
      if(r.section==='bank') renderLiveBank(main);
      else location.replace('../library/'+(r.section==='search'?'intake':'feedback'));
      return;
    }
    ({search:renderSearch,bank:renderBank,feedback:renderFeedback}[r.section])(main);
    document.title=({search:'搜题',bank:'App 题库',feedback:'考生反馈'}[r.section])+' · 开口练';
    if(moved)window.scrollTo(0,0);return;
  }
  if(r.section!=='review')history.replaceState(null,'','#review');
  listPage(r.params);
  if(fromDetail&&lastRow){const link=document.getElementById('row-'+lastRow);if(link){link.focus({preventScroll:true});window.scrollTo(0,savedListY);}else window.scrollTo(0,0);}
  else if(moved)window.scrollTo(0,0);
}
function listPage(params){
  document.title='待磨题目 · 开口练';main.className='index-main';
  main.innerHTML='<div class="index-wrap"><header class="index-head"><div class="index-symbol">'+icon('review')+'</div><div><h1>待磨题目</h1><p id="pending-count"></p></div></header>'+
    '<div class="index-tools"><label class="search-field">'+icon('search')+'<span class="sr">搜索题号、题目或题干</span><input id="query" type="search" placeholder="搜索题号或题目" maxlength="120" autocomplete="off"></label>'+
    '<label><span class="sr">筛选题型</span><select id="category"><option value="">全部题型</option>'+TYPES.map(s=>'<option>'+s+'</option>').join('')+'</select></label></div>'+
    '<div id="rows"></div><nav class="pagination" aria-label="题目分页" id="pages"></nav></div>';
  const query=document.getElementById('query'),category=document.getElementById('category');
  query.value=params.get('q')||'';category.value=TYPES.includes(params.get('type'))?params.get('type'):'';
  function update(){
    const ps=parseRoute().params;
    if(query.value.trim())ps.set('q',query.value.trim());else ps.delete('q');
    if(category.value)ps.set('type',category.value);else ps.delete('type');
    ps.delete('p');history.replaceState(null,'',listHash(ps));drawList(ps);
  }
  let composing=false;
  query.oncompositionstart=()=>{composing=true;};
  query.oncompositionend=()=>{composing=false;update();};
  query.oninput=()=>{if(!composing)update();};category.onchange=update;drawList(params);
}
function drawList(params){
  const all=pending(),q=(document.getElementById('query').value||'').trim().toLowerCase(),type=document.getElementById('category').value;
  const rows=all.filter(item=>(!type||item.category===type)&&(!q||(item.number+' '+item.title+' '+item.stem).toLowerCase().includes(q)));
  const total=Math.max(1,Math.ceil(rows.length/PAGE_SIZE));let page=Math.floor(Number(params.get('p'))||1);page=Math.min(total,Math.max(1,page));
  const ps=new URLSearchParams(params);if(page>1)ps.set('p',page);else ps.delete('p');
  lastList=listHash(ps);if((location.hash||'#review')!==lastList)history.replaceState(null,'',lastList);
  nav();document.getElementById('pending-count').textContent='共 '+all.length+' 道待磨题';
  const slice=rows.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE), list=document.getElementById('rows');
  if(slice.length){
    list.innerHTML='<table class="question-table"><caption class="sr">待磨题目列表</caption><thead><tr><th>题号</th><th>题目</th><th>题型</th><th>进度</th><th><span class="sr">打开题目</span></th></tr></thead><tbody>'+
      slice.map(item=>'<tr data-question="'+item.id+'"><td class="table-no">'+item.number+'</td><td class="table-title"><a id="row-'+item.id+'" href="'+esc(questionLink(item.id))+'">'+esc(item.title)+'</a></td><td class="table-type">'+esc(item.category)+'</td><td class="table-status"><span class="status '+(progress(item).step==='verify'?'verify':'')+'">'+status(item)+'</span></td><td class="table-arrow">'+icon('right')+'</td></tr>').join('')+'</tbody></table>';
    list.querySelectorAll('tr[data-question]').forEach(row=>row.onclick=e=>{
      lastRow=row.dataset.question;savedListY=window.scrollY;
      if(!e.target.closest('a'))navigate(questionLink(lastRow));
    });
  }else{
    list.innerHTML='<div class="empty"><h2>'+(all.length?'没有找到对应题目':'待磨题目已全部处理')+'</h2>'+(all.length?'<a href="#review">清除筛选</a>':'<a href="#bank">查看 App 题库</a>')+'</div>';
  }
  const pages=document.getElementById('pages');
  function pageButton(target,label,active=false){
    const pp=new URLSearchParams(ps);pp.set('p',target);
    const name=typeof label==='number'?'第 '+target+' 页':label;
    return target<1||target>total?'<span class="page-disabled" aria-disabled="true">'+label+'</span>':'<a href="'+esc(listHash(pp))+'" '+(active?'aria-current="page"':'')+' aria-label="'+name+'">'+label+'</a>';
  }
  const nearby=[...new Set([1,page-1,page,page+1,total])].filter(n=>n>=1&&n<=total).sort((a,b)=>a-b);
  const numbers=nearby.map((n,i)=>(i&&n-nearby[i-1]>1?'<span class="page-ellipsis" aria-hidden="true">…</span>':'')+pageButton(n,n,n===page)).join('');
  pages.innerHTML=rows.length?'<span>第 '+((page-1)*PAGE_SIZE+1)+'–'+Math.min(page*PAGE_SIZE,rows.length)+' 题，共 '+rows.length+' 题</span><div>'+pageButton(page-1,'上一页')+numbers+pageButton(page+1,'下一页')+'</div>':'';
}
function numberedParts(text){
  const digits='一二三四五六七八九十';
  function number(v){
    if(/^\d+$/.test(v))return Number(v);
    const [tens,ones]=v.split('十');
    if(ones===undefined)return digits.indexOf(tens)+1;
    return (tens?digits.indexOf(tens)+1:1)*10+(ones?digits.indexOf(ones)+1:0);
  }
  const families=[/[(（](\d{1,2})[）)]/g,/[（(]([一二三四五六七八九十]{1,3})[）)]/g,/([一二三四五六七八九十]{1,3})、/g,/([①②③④⑤⑥⑦⑧⑨⑩])/g,/(?:^|(?<=[\n\r；;：:]))[ \t]*(\d{1,2})[、.．](?!\d)/gm];
  for(const re of families){
    const found=[...text.matchAll(re)],value=m=>m[1][0]>='①'&&m[1][0]<='⑩'?m[1].codePointAt(0)-'①'.codePointAt(0)+1:number(m[1]);
    const start=found.findIndex((m,i)=>value(m)===1&&found[i+1]&&value(found[i+1])===2);
    if(start<0)continue;
    const seq=[];let expected=1;for(const m of found.slice(start)){if(value(m)===expected){seq.push(m);expected++;}}
    if(seq.length<2)continue;
    let end=text.length,ask='';
    const last=seq.at(-1),tail=text.slice(last.index+last[0].length);
    const boundary=/(?:[。！？；;\n]\s*)(?=(?:请问|请你|请结合|作为|针对上述|面对上述|你会怎么|你会如何|你该怎么|你怎么办|以上|你准备|对此你|这几|你认为))/.exec(tail);
    if(boundary){end=last.index+last[0].length+boundary.index+1;ask=text.slice(end).trim();}
    return {intro:text.slice(0,seq[0].index).trim(),items:seq.map((m,i)=>text.slice(m.index+m[0].length,seq[i+1]?.index??end).trim().replace(/[;；]\s*$/,'')),ask};
  }
  return null;
}
function typeset(text){
  return esc(text).replace(/\d{1,2}[:：]\d{2}(?:\s*[—–~～至-]\s*\d{1,2}[:：]\d{2})?/g,v=>'<span class="time-token">'+v+'</span>');
}
function stemHTML(text){
  const parts=numberedParts(text);
  if(!parts)return text.trim().split(/\n+/).map(p=>'<p>'+typeset(p)+'</p>').join('');
  return (parts.intro?'<p>'+typeset(parts.intro)+'</p>':'')+'<ol class="stem-list" role="list">'+parts.items.map((line,i)=>'<li><span class="stem-number" aria-hidden="true">'+(i+1)+'</span><span>'+typeset(line)+'</span></li>').join('')+'</ol>'+(parts.ask?'<p class="question-ask">'+typeset(parts.ask)+'</p>':'');
}
const expandedBaselines=new Set();
function baselineText(text){
  const inline=value=>esc(value).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>');
  const paragraphs=text.trim().split(/\n\s*\n|\n(?=\s*\d+[.、．]\s*)/);
  let numbered=false,html='';
  for(const paragraph of paragraphs){
    const match=paragraph.trim().match(/^\d+[.、．]\s*([\s\S]+)/);
    if(match){
      if(!numbered){html+='<ol>';numbered=true;}
      html+='<li>'+inline(match[1]).replace(/^<strong>(.*?)<\/strong>/,'<strong class="baseline-rule">$1</strong>')+'</li>';
    }else{
      if(numbered){html+='</ol>';numbered=false;}
      html+='<p>'+inline(paragraph)+'</p>';
    }
  }
  return html+(numbered?'</ol>':'');
}
function questionPaper(q){
  const back='<a class="back-link" href="'+esc(lastList)+'">'+icon('back')+'待磨题目</a>';
  const head='<header class="sheet-head"><div class="sheet-meta"><span>题号</span><b>'+esc(q.number)+'</b><span>题目类型</span><strong>'+esc(q.category)+'</strong></div>'+
    '<div class="sheet-stem"><h1 id="question-title">'+esc(q.title)+'</h1><div class="stem">'+stemHTML(q.stem)+'</div></div></header>';
  const rubric='<details class="baseline"'+(expandedBaselines.has(q.id)?' open':'')+'><summary><span class="baseline-version">V0</span> <strong>基础评分细则</strong>'+
    '<span class="baseline-by">DeepSeek 拟定</span><span class="baseline-action"><span class="when-closed">查看细则</span><span class="when-open">收起细则</span>'+icon('right')+'</span></summary>'+
    '<div class="baseline-text">'+baselineText(q.baseline.rubric)+'</div></details>';
  return back+'<section class="question-paper" aria-labelledby="question-title">'+head+rubric+'</section>';
}
function bindBaseline(q){
  const details=main.querySelector('.baseline');
  details.ontoggle=()=>{
    if(!details.isConnected)return;
    if(details.open)expandedBaselines.add(q.id);
    else expandedBaselines.delete(q.id);
    queueLines();
  };
}
function detail(q){
  question=q;
  const p=progress(q);
  const code=parseRoute().params.get('answer');
  const requested=q.answers.findIndex(a=>a.candidate===code);
  sampleIndex=requested>=0?requested:(p.step==='initial'?(state.seen[reviewKey(q)]??0):p.verify);
  if(!q.answers[sampleIndex])sampleIndex=0;
  sample=q.answers[sampleIndex];visibleVersion=0;
  document.title=q.number+' '+q.title+' · 开口练';
  main.className='detail-main';
  if(!sample){
    main.innerHTML='<div class="manuscript">'+questionPaper(q)+'<section class="answer-section"><h2>考生作答</h2><p class="sample-empty">这道题还没有作答。</p></section></div>';
    bindBaseline(q);
    return;
  }
  const recorded=sample.kind==='recorded';
  const candidateTabs=q.answers.map((a,i)=>`<button type="button" id="sample-tab-${i}" role="tab" aria-label="考生 ${esc(a.candidate)}，${a.kind==='recorded'?'考生原声':'模拟作答'}" aria-controls="sample-panel" aria-selected="${i===sampleIndex}" tabindex="${i===sampleIndex?0:-1}" data-sample="${i}">考生 <b>${esc(a.candidate)}</b>${a.kind==='recorded'?'<span class="tab-origin">原声</span>':''}</button>`).join('');
  const transcriptNote=`<span class="transcript-status">${recorded?'原始转写 · '+(sample.transcriptChecked?'已核对':'待核对'):'模拟作答文本'}</span>`;
  const cues=sample.segments.map((seg,i)=>`<li class="cue" data-line="${i}"><button type="button" class="cue-target" data-cue="${i}"><span class="sr">播放原话</span><time>${time(seg.start)}</time><span class="spoken">${esc(seg.text)}</span></button><button class="back-to-note" type="button" hidden>回到这条点评 ${icon('arrow')}</button></li>`).join('');
  main.innerHTML=`<div class="manuscript">
    ${questionPaper(q)}
    <section class="answer-section" aria-labelledby="answer-heading"><h2 class="sr" id="answer-heading" tabindex="-1">考生作答</h2>
      <div class="sample-bar"><div class="sample-tabs" role="tablist" aria-label="选择考生">${candidateTabs}</div><span class="answer-count">${q.answers.length} 份作答</span></div>
      <div id="sample-panel" role="tabpanel" aria-labelledby="sample-tab-${sampleIndex}">${playerHTML()}
      <div class="compare-caption"><h2>对照试评</h2><div id="compare-context"></div></div>
      <div id="flow-status" role="status"></div>
      <div class="coaching-kinds" role="group" aria-label="选择点评内容" hidden></div>
      <div class="version-switch" role="tablist" aria-label="选择评分细则版本" hidden></div>
      <div class="evidence-zone one-version" id="zone"><svg id="wires" aria-hidden="true" preserveAspectRatio="none"></svg>
        <article class="version version-0 waiting-report"><h3>正在读取本题点评…</h3></article>
        <section class="transcript-section" aria-labelledby="transcript-heading"><header class="transcript-caption"><h3 id="transcript-heading">考生原话</h3>${transcriptNote}</header><div class="rewrite-controls" hidden></div><ol class="cues" aria-label="按时间排列的录音转写" tabindex="0">${cues}</ol></section>
      </div></div></section>
    <section class="judgment" id="judgment" aria-labelledby="judge-heading"><header class="sheet-section-heading"><h2 id="judge-heading">专家点评</h2><span id="judge-context"></span></header><div id="decision-body"></div></section>
    <section class="revision-section" aria-labelledby="revision-heading"><header class="sheet-section-heading"><h2 id="revision-heading">评分细则怎么改</h2><span id="revision-context"></span></header><div id="revision-body"></div></section>
    </div>`;
  bindBaseline(q);
  audio.src=fixture.audio[sample.clip];audio.playbackRate=1;audio.load();
  const tabButtons=[...main.querySelectorAll('[data-sample]')];
  tabButtons.forEach((el,i)=>{
    el.onclick=()=>{if(i!==sampleIndex)switchSample(i);};
    el.onkeydown=e=>{
      const next=tabDestination(e,i,tabButtons.length);
      if(next!==null){if(next!==sampleIndex)switchSample(next);document.getElementById('sample-tab-'+next).focus({preventScroll:true});}
    };
  });
  document.getElementById('listen').onclick=toggleFull;
  main.querySelectorAll('[data-rate]').forEach(btn=>btn.onclick=()=>{
    audio.playbackRate=Number(btn.dataset.rate);
    main.querySelectorAll('[data-rate]').forEach(other=>other.setAttribute('aria-pressed',String(other===btn)));
  });
  main.querySelectorAll('[data-skip]').forEach(btn=>btn.onclick=()=>seekFull(audio.currentTime+Number(btn.dataset.skip)));
  document.getElementById('seek').oninput=e=>seekFull(Number(e.target.value));
  main.querySelectorAll('[data-cue]').forEach(el=>el.onclick=()=>playLine(Number(el.dataset.cue)));
  main.querySelectorAll('.back-to-note').forEach(el=>el.onclick=()=>{
    if(selected)reveal(main.querySelector('[data-reference="'+selected+'"]'),true);
  });
  const list=main.querySelector('.cues');
  list.onscroll=queueLines;
  bindCoachingBoundary();
  loadReview();tick();
  observer=new ResizeObserver(queueLines);
  for(const el of [list, main.querySelector('#zone'), main.querySelector('#revision-body')])observer.observe(el);
  document.fonts.ready.then(()=>{if(question===q)queueLines();});
  queueLines();
}
function tabDestination(event,index,length){
  const destinations={ArrowLeft:(index-1+length)%length,ArrowRight:(index+1)%length,Home:0,End:length-1};
  if(!Object.hasOwn(destinations,event.key))return null;
  event.preventDefault();return destinations[event.key];
}
function seekFull(at){
  if(!Number.isFinite(at)||!sample)return;
  playRequest++;activeEnd=null;clearSelection();
  audio.currentTime=Math.max(0,Math.min(at,sample.duration));tick();
}
function playerHTML(){
  const bars=sample.bars.map(h=>`<i style="height:${Math.max(4,h*.32)}px"></i>`).join('');
  const skip=delta=>`<button type="button" class="skip-audio" data-skip="${delta}" aria-label="${delta<0?'后退':'前进'} 5 秒" title="${delta<0?'后退':'前进'} 5 秒">${icon(delta<0?'rewind':'forward')}</button>`;
  return `<div class="audio-player"><div class="transport">${skip(-5)}<button id="listen" class="listen" aria-label="播放整段作答">${icon('play')}</button>${skip(5)}</div>
    <span class="player-source">${sample.kind==='recorded'?'作答原声':'模拟录音'}</span><div class="track-wrap"><div class="wave" aria-hidden="true">${bars}</div><input id="seek" aria-label="录音进度" type="range" min="0" max="${sample.duration}" step=".01" value="0"></div>
    <span class="clock"><b id="clock-now">00:00</b> / ${time(Math.round(sample.duration))}</span>
    <div class="speeds" role="group" aria-label="播放速度">${[1,1.25,1.5,2].map(rate=>`<button type="button" data-rate="${rate}" aria-pressed="${rate===1}" aria-label="${rate} 倍速">${rate}×</button>`).join('')}</div></div>`;
}
function versionHTML(v,report,slot){
  const label='V'+v.v, heading=v.v===0?'基础稿点评':(v.v===workView.selected?'修订稿点评':'上一稿点评');
  return `<article class="version version-${slot}" id="version-${slot}" data-rubric-hash="${esc(v.hash)}" aria-label="${label} 点评"><header class="version-head"><div><h3><span>${label}</span> ${heading}</h3>
    <details class="rubric-note"><summary>本次使用的 ${label} 细则</summary><div class="grading-rules">${baselineText(v.rubric)}</div></details></div>
    <span class="estimate"><b>${report.score}</b><small>练习估分</small></span></header>
    <details class="score-reason"><summary>估分依据 · 逐条核对 ${report.checks.length} 条细则</summary><p>${esc(report.rationale)}</p>
    <ol class="clause-checks">${report.checks.map(c=>`<li><strong>${esc(ruleTitle(v.clauses[c.clause-1]))}</strong><small>${esc(c.verdict)}</small><p>${esc(c.reason)}</p></li>`).join('')}</ol></details>
    ${coachingGroups(report,slot)}</article>`;
}
function bindReportActions(){
  main.querySelectorAll('[data-finding]').forEach(el=>el.onclick=()=>playReference(el.dataset.finding+'-0'));
  main.querySelectorAll('[data-reference]').forEach(el=>el.onclick=()=>playReference(el.dataset.reference));
  bindCoachingActions();
  main.querySelectorAll('[data-card]').forEach(card=>{
    card.onpointerenter=e=>{if(e.pointerType==='mouse'){hoverKey=card.dataset.card;paintWires();}};
    card.onpointerleave=()=>{hoverKey=null;paintWires();};
    card.onfocusin=()=>{hoverKey=card.dataset.card;paintWires();};
    card.onfocusout=()=>{hoverKey=null;paintWires();};
  });
  main.querySelectorAll('[data-version]').forEach(el=>{
    el.onclick=()=>setVersion(Number(el.dataset.version));
    el.onkeydown=e=>{
      const next=tabDestination(e,visibleVersion,workView.reports.length);
      if(next!==null){setVersion(next);document.getElementById('version-tab-'+next).focus();}
    };
  });
  main.querySelectorAll('.rubric-note').forEach(el=>el.ontoggle=queueLines);

  main.querySelectorAll('[data-cite-clause]').forEach(btn=>btn.onclick=()=>{
    returnToTranscript();
    const [slot,n]=btn.dataset.citeClause.split('-').map(Number);
    const details=document.getElementById('version-'+slot).querySelector('.rubric-note');
    details.open=true;
    const item=details.querySelectorAll('li')[n-1];
    if(item){details.querySelectorAll('.cited-rule').forEach(el=>el.classList.remove('cited-rule'));item.classList.add('cited-rule');item.tabIndex=-1;reveal(item,true);}
  });
  main.querySelectorAll('.score-reason').forEach(el=>el.ontoggle=queueLines);
}
function setVersion(index){
  index=Math.min(index,Math.max(0,(workView?.reports.length||1)-1));visibleVersion=index;
  for(let i=0;i<2;i++){
    const article=document.getElementById('version-'+i),tab=document.getElementById('version-tab-'+i);
    if(!article||!tab)continue;
    article.hidden=compact.matches&&i!==index;tab.setAttribute('aria-selected',String(i===index));tab.tabIndex=i===index?0:-1;
    if(compact.matches&&workView?.reports.length>1){article.setAttribute('role','tabpanel');article.setAttribute('aria-labelledby',tab.id);}else{article.removeAttribute('role');article.removeAttribute('aria-labelledby');}
  }
  if(compact.matches&&selected&&links.find(l=>l.key===selected)?.version!==index){audio.pause();activeEnd=null;clearSelection();}
  if(compact.matches&&rewriteSlot!==null&&rewriteSlot!==index)showRewrites(index);
  queueLines();
}
function reveal(el,focus=false){
  if(!el)return;
  const r=el.getBoundingClientRect(),top=compact.matches?65:18;
  if(r.top<top||r.bottom>innerHeight-20)el.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  if(focus)el.focus({preventScroll:true});
}
function clearSelection(){
  selected=null;segmentOnly=null;hoverKey=null;
  if(!sample)return;
  main.querySelectorAll('.cue').forEach((c,i)=>{c.classList.remove('cited');c.querySelector('.spoken').textContent=sample.segments[i].text;c.querySelector('.back-to-note').hidden=true;});
  paintWires();queueLines();
}
function citeLine(line,left,right){
  const row=main.querySelector('.cue[data-line="'+line+'"]');
  const spoken=row.querySelector('.spoken'),text=Array.from(sample.segments[line].text);
  const mark=document.createElement('mark');mark.textContent=text.slice(left,right).join('');
  spoken.replaceChildren(document.createTextNode(text.slice(0,left).join('')),mark,document.createTextNode(text.slice(right).join('')));
  row.classList.add('cited');row.querySelector('.back-to-note').hidden=!selected;
  return row;
}
function playReference(key){
  const ref=links.find(l=>l.key===key);if(!ref)return;
  returnToTranscript();
  clearSelection();selected=key;
  const row=citeLine(ref.line,ref.left,ref.right);paintWires();queueLines();playRange(ref.start,ref.end);
  row.querySelector('.cue-target').focus({preventScroll:true});
  const mark=row.querySelector('mark');
  const pane=main.querySelector('.cues'), bounds=pane.getBoundingClientRect(), line=mark.getBoundingClientRect();
  if(line.top<bounds.top+8||line.bottom>bounds.bottom-8)pane.scrollTop+=line.top-bounds.top-(pane.clientHeight-line.height)/2;
  reveal(mark);
}
function playLine(line){
  returnToTranscript();
  const seg=sample.segments[line];clearSelection();segmentOnly=line;citeLine(line,0,Array.from(seg.text).length);paintWires();queueLines();playRange(seg.start,seg.end);
}
function playRange(start,end){
  const req=++playRequest;const id=sample?.clip;audio.pause();activeEnd=end;
  function seekToStart(){
    if(req!==playRequest||sample?.clip!==id)return;
    audio.currentTime=start;tick();
  }
  if(audio.readyState>=1)seekToStart();
  else audio.addEventListener('loadedmetadata',seekToStart,{once:true});
  // Start inside the tap so a phone can unlock audio even before its metadata arrives.
  audio.play().catch(error=>{if(req===playRequest&&error.name!=='AbortError')showToast('请再点一次播放');});
}
function toggleFull(){
  if(!audio.paused){audio.pause();return;}
  if(!sample)return;
  playRequest++;activeEnd=null;
  if(audio.ended||audio.currentTime>sample.duration-.035)audio.currentTime=0;
  audio.play().catch(()=>showToast('请再点一次播放'));
}
function tick(force=true){
  if(!sample||!document.getElementById('listen'))return;
  const now=audio.currentTime||0;
  if(activeEnd!==null&&!audio.paused&&now>=activeEnd-.016){
    const end=activeEnd;activeEnd=null;audio.pause();if(now>end+.035)audio.currentTime=end;
  }
  const stamp=performance.now();if(force===false&&stamp-lastPaint<90)return;lastPaint=stamp;
  const btn=document.getElementById('listen'),mode=audio.paused?'play':'pause';
  if(btn.dataset.mode!==mode){
    btn.dataset.mode=mode;btn.innerHTML=icon(mode);btn.setAttribute('aria-label',audio.paused?'播放整段作答':'暂停录音');
  }
  const shown=audio.ended?Math.round(sample.duration):now;
  const seek=document.getElementById('seek');seek.value=String(now);seek.setAttribute('aria-valuetext',time(shown)+'，共 '+time(Math.round(sample.duration)));
  document.getElementById('clock-now').textContent=time(shown);
  const bars=main.querySelectorAll('.wave i');bars.forEach((bar,i)=>bar.classList.toggle('past',i/bars.length<now/sample.duration));
  main.querySelectorAll('.cue').forEach((row,i)=>row.classList.toggle('speaking',!audio.paused&&now>=sample.segments[i].start&&now<sample.segments[i].end));
}
function animate(){cancelAnimationFrame(frame);tick(false);if(!audio.paused)frame=requestAnimationFrame(animate);}
function queueLines(){cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(drawWires);}
function drawWires(){
  drawRevisionWires();
  const svg=document.getElementById('wires'),zone=document.getElementById('zone');
  if(!svg||!zone||!sample)return;
  const box=zone.getBoundingClientRect(),pane=zone.querySelector('.cues').getBoundingClientRect();
  if(!box.width||!box.height)return;
  svg.setAttribute('viewBox',`0 0 ${box.width} ${box.height}`);
  const paths=[];
  for(const ref of links){
    if(ref.kind!==coachingKind||rewriteSlot!==null)continue;
    const button=zone.querySelector('[data-reference="'+ref.key+'"]');
    if(!button||button.closest('[hidden]'))continue;
    const card=button.closest('.finding').getBoundingClientRect();
    const row=zone.querySelector('.cue[data-line="'+ref.line+'"]');
    const r=row.getBoundingClientRect(),mark=selected===ref.key?row.querySelector('mark')?.getBoundingClientRect():null;
    const top=Math.max(r.top,pane.top),bottom=Math.min(r.bottom,pane.bottom);
    if(bottom-top<10)continue;
    const endY=Math.max(top+3,Math.min(bottom-3,mark?mark.top+mark.height/2:(top+bottom)/2))-box.top;
    let x1,x2;
    const fromRight=ref.version===1&&!compact.matches;
    const y1=card.top+Math.min(card.height*.58,48)-box.top;
    if(compact.matches){
      x1=card.left-box.left;x2=r.left-box.left;
    }else{
      x1=(fromRight?card.left:card.right)-box.left;
      x2=(fromRight?r.right:r.left)-box.left;
    }
    const lane=compact.matches?4:(x1+x2)/2;
    const dir=fromRight?-1:1;
    const point=compact.matches?1:dir;
    paths.push(`<g class="wire wire-${ref.version}" data-wire="${ref.key}"><path d="M ${x1} ${y1} H ${lane} V ${endY} H ${x2}"/><path class="tip" d="m ${x2-point*4} ${endY-3} ${point*4} 3 ${-point*4} 3"/><circle cx="${x1}" cy="${y1}" r="2.4"/></g>`);
  }
  svg.innerHTML=paths.join('');paintWires();
}
function paintWires(){
  const lines=[...main.querySelectorAll('[data-wire]')];
  const initial=lines[0]?.dataset.wire;
  for(const line of lines){
    const ref=links.find(r=>r.key===line.dataset.wire);
    if(!ref){line.remove();continue;}
    const active=selected?ref.key===selected:hoverKey?ref.card===hoverKey:segmentOnly!==null?ref.line===segmentOnly:false;
    line.classList.toggle('active',active);
    line.classList.toggle('quiet',!active&&!hoverKey&&!selected&&segmentOnly===null&&ref.key===initial);
  }
  for(const card of main.querySelectorAll('[data-card]'))card.classList.toggle('linked',Boolean(selected?.startsWith(card.dataset.card+'-')));
  for(const b of main.querySelectorAll('[data-reference]'))b.setAttribute('aria-pressed',String(b.dataset.reference===selected));
}
function switchSample(index,scroll=false){
  const q=question;if(!q?.answers[index])return;
  const here=main.querySelector('.sample-bar').getBoundingClientRect().top;
  state.seen[reviewKey(q)]=index;save();
  const params=parseRoute().params;params.set('answer',q.answers[index].candidate);
  history.replaceState(null,'','#question/'+q.id+'?'+params);render();
  const heading=document.getElementById('sample-tab-'+index);
  if(scroll){heading.tabIndex=-1;heading.focus({preventScroll:true});heading.scrollIntoView({block:'start'});}
  else window.scrollTo(0,Math.max(0,window.scrollY+main.querySelector('.sample-bar').getBoundingClientRect().top-here));
}
function boot(){
 const drawer=document.getElementById('nav-drawer'),panel=document.getElementById('nav-panel');
 document.getElementById('menu-toggle').onclick=e=>{
   drawer.append(panel);drawer.showModal();e.currentTarget.setAttribute('aria-expanded','true');
 };
 document.getElementById('nav-close').onclick=closeMenu;
 drawer.addEventListener('cancel',e=>{e.preventDefault();closeMenu();});
 drawer.addEventListener('close',()=>{if(!drawer.open)closeMenu();});
 drawer.addEventListener('click',e=>{
   if(e.target.closest('nav a')||(e.target===drawer&&e.clientX>drawer.getBoundingClientRect().right))closeMenu();
 });
 matchMedia('(min-width:741px)').addEventListener('change',e=>{if(e.matches)closeMenu();});
 document.querySelector('.skip').onclick=e=>{e.preventDefault();main.focus();};
 document.querySelector('.brand').onclick=()=>{lastList='#review';lastRow=null;};
 const reset=document.getElementById('reset-dialog');
 document.getElementById('reset-open').onclick=()=>{closeMenu();reset.showModal();};
 reset.addEventListener('close',()=>{if(reset.returnValue==='reset'){const defaults=blankState();for(const key of Object.keys(fixture.other))if(!['bank','activeBankId'].includes(key))state[key]=defaults[key];save();lastList='#review';lastRow=null;savedListY=0;goTo('#review',true);showToast('已恢复搜题和考生反馈示例');}});
 document.addEventListener('play', e=>{if(e.target instanceof HTMLMediaElement){document.querySelectorAll('audio').forEach(other=>{if(other!==e.target)other.pause();});}},true);
 audio.addEventListener('play',animate);audio.addEventListener('pause',()=>{cancelAnimationFrame(frame);tick();});
 for(const evt of ['timeupdate','loadedmetadata','ended','seeked'])audio.addEventListener(evt,tick);
 window.addEventListener('hashchange',render);window.addEventListener('resize',queueLines);
 window.addEventListener('scroll',onReaderScroll,{passive:true});
 compact.addEventListener('change',()=>{if(sample)setVersion(visibleVersion);});
 if(!location.hash)history.replaceState(null,'','#review');
 render();syncCatalog();
}
