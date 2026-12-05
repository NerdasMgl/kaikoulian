import {matchesRubricCategory} from './round-editor.js';
import {openStudioHome} from './studio-home.js';
import {openReviewQueue,openPublished} from './studio-desk.js';
import {openSearch} from './studio-search.js';
import {openEditorial} from './editorial-ui.js';
import {openFeedback} from './feedback-ui.js';
import {createRoundView} from './round-ui.js';

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const roles = {uploader: '专家一', reviewer: '专家二', admin: '管理员'};
const id = value => String(value ?? '');
const same = (a, b) => id(a) === id(b);
const time = value => {
  if (!value) return '';
  const iso = String(value).replace(' ', 'T');
  const d = new Date(/^\d{4}-\d\d-\d\dT[\d:.]+$/.test(iso) ? iso + 'Z' : iso);
  return Number.isNaN(d.valueOf()) ? String(value) : d.toLocaleString('zh-CN', {timeZone: 'Asia/Shanghai', hour12: false});
};

let ctx, nav, screen, rounds, editorial;
let page = 'home', loaded, answerStamp;
let ticket = 0;
const work = () => $('#workspace');

const pages = {home:'磨题首页',questions:'全部磨题',question:'磨题室',records:'原始作答与点评',intake:'搜题',published:'App 题库',rubrics:'通用评分细则',feedback:'考生反馈',rounds:'旧版教研记录',backup:'设备与备份'};
const navGroups = [[['home','edit'],['intake','inbox'],['published','book'],['feedback','chat']]];
let routeKey='',homeView,sideOpen=false,backToRoomList='home';
function normalize(route) {
  const [key,arg,part,trial] = String(route || '').split('/');
  if(key==='work')return 'questions';
  if(!Object.hasOwn(pages,key))return 'home';
  if(key==='question' && /^\d+$/.test(arg) && part==='trial' && /^\d+$/.test(trial))return [key,arg,part,trial].join('/');
  if(['question','records'].includes(key))return /^\d+$/.test(arg||'') ? key+'/'+arg : 'questions';
  if(key==='questions' && ['active','new','published','review'].includes(arg))return 'questions/'+arg;
  return key;
}
function menu(open){
  sideOpen=open;
  const narrow = window.matchMedia('(max-width: 860px)').matches;
  $('#studio-side').inert=narrow&&!open;
  $('.studio-main').inert=open;
  work().classList.toggle('studio-menu-open',open);
  $('#studio-scrim').hidden=!open;
  $('#studio-menu').setAttribute('aria-expanded',String(open));
  $('#studio-menu').setAttribute('aria-label',open?'关闭导航':'打开导航');
  if(open)($('#studio-nav [aria-current=page]') || $('.desk-nav-close')).focus();
}
function navItem(key,icon) {
  const active=page===key || (['question','questions','records','rubrics','rounds'].includes(page) && key==='home');
  return '<a href="#'+key+'" data-route="'+key+'" '+(active?'aria-current="page"':'')+'><i aria-hidden="true" class="studio-icon si-'+icon+'"></i><span>'+pages[key]+'</span></a>';
}
function setNav() {
  nav.innerHTML=navGroups.map((items,i)=>'<div class="studio-group">'+(i?'<div class="studio-rule" aria-hidden="true"></div>':'')+items.map(([key,icon])=>navItem(key,icon)).join('')+'</div>').join('');
  $('#studio-foot').innerHTML=navItem('backup','vault');
  $('#studio-location').textContent=pages[page];
  $('#studio-avatar').textContent='研';
  const d=new Date();
  $('#studio-date').textContent=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',weekday:'long'}).format(d);
  document.title=pages[page]+' · 开口练';
  work().dataset.rubricSection=page;
  screen.hidden=page==='records';$('#expert-work').hidden=page!=='records';
}
async function showBackup(){
  const current=++ticket;
  screen.innerHTML='<div class="st-page-head"><h1>设备与备份</h1></div><p role="status">正在读取状态…</p>';
  try{
    const [backup,voice]=await Promise.allSettled([ctx.api('api/backup/status'),ctx.api('api/studio/voice')]);
    if(current!==ticket)return;
    const list=rows=>'<dl class="st-backup">'+rows.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>';
    const b=backup.value,v=voice.value;
    const restore=b?list([['备份位置',b.destination||'Mac mini'],['最近校验',b.last_verified_at?time(b.last_verified_at):'尚无校验记录'],['已校验的日期',b.last_verified_date||'暂无'],['待补传',(b.pending_dates||[]).join('、')||'暂无']]):'<p role="alert">'+esc(backup.reason.message)+'</p>';
    const device=v?list([['已配对设备',v.paired+' 台'],['最近联络',v.last_seen?time(new Date(v.last_seen*1000).toISOString()):'尚未联络'],['配对试音',v.checked_at?'阿里云已收到 · '+time(new Date(v.checked_at*1000).toISOString()):'等待 Mac mini 回传试音'],['配音任务',v.queued+' 份等待 · '+v.working+' 份生成中 · '+v.done+' 份已回传']]):'<p role="alert">'+esc(voice.reason.message)+'</p>';
    screen.innerHTML='<div class="desk-head"><h1>设备与备份</h1><button class="desk-link" data-backup-refresh>刷新</button></div>'+
      '<section class="desk-block"><h2>Mac mini 配音</h2>'+device+
      '<form method="post" action="./api/studio/voice/installer"><button type="submit" class="desk-link">下载 Mac mini 配对安装包</button></form></section>'+
      '<section class="desk-block"><h2>备份状态</h2>'+restore+'</section>';
  }catch(e){if(current===ticket)screen.innerHTML='<p role="alert">'+esc(e.message)+' <button data-backup-refresh>重试</button></p>';}
}

function displayError(message) {
  const node = $('#rb-alert', screen);
  if (node) {
    node.textContent = message; node.hidden = false;
    node.scrollIntoView({block: 'nearest'});
  }
  else ctx.toast(message);
}

async function readPage() {
  if (page === 'rounds') return rounds.load();
  const current = ++ticket;
  let result;
  try { result = await ctx.api('api/editorial/guidance'); }
  catch (error) {
    if (current === ticket && page !== 'records') {
      screen.setAttribute('aria-busy', 'false');
      screen.querySelector('[data-rb-loading]')?.remove();
      displayError(error.message);
    }
    return false;
  }
  if (current !== ticket || page === 'records') return false;
  loaded = result;
  screen.setAttribute('aria-busy', 'false');
  draw();
  return true;
}

function pendingForm() {
  return Boolean(homeView?.dirty?.() || editorial?.dirty() || (page === 'rounds' && rounds?.dirty()));
}

function navigate(target, requestedAnswer, options={}){
  if(target==='editorial')target='questions';
  const next=normalize(target), [key,arg,,trial]=next.split('/');
  if(next===routeKey && !requestedAnswer){menu(false);return true;}
  if(homeView?.busy?.() || editorial?.busy() || (page==='rounds'&&rounds?.busy()))return false;
  if(pendingForm() && !confirm('本页的意见还未保存，仍要离开吗？'))return false;
  if(page==='rounds')rounds.leave();
  editorial?.leave();editorial=null;homeView?.leave();homeView=null;
  if(key==='question' && ['home','intake','questions','published'].includes(page))backToRoomList=routeKey||'home';
  page=key;routeKey=next;ticket++;answerStamp=null;
  if(location.hash!=='#'+next){
    if(options.history===false)history.replaceState(null,'','#'+next);
    else history.pushState(null,'','#'+next);
  }
  menu(false);setNav();
  screen.removeAttribute('aria-busy');
  if(!options.initial){window.scrollTo(0,0);$('#studio-content').focus({preventScroll:true});}
  if(key==='records'){
    document.dispatchEvent(new CustomEvent('desk:record-question',{detail:{id:arg,manage:true}}));
    return true;
  }
  if(key==='home')homeView=openReviewQueue(screen,{api:ctx.api,role:ctx.data.role});
  else if(key==='published')homeView=openPublished(screen,ctx.api);
  else if(key==='intake')editorial=openSearch(screen,{api:ctx.api,onQuestion:qid=>navigate('question/'+qid)});
  else if(key==='questions'){
    homeView=openStudioHome(screen,{api:ctx.api,role:ctx.data.role,library:true,filter:arg,
      openQuestion:qid=>navigate('question/'+qid),goToList:filter=>navigate('questions/'+filter)});
  }else if(key==='question'){
    if(arg)try{sessionStorage.setItem('kkl.studio.last-question.'+location.pathname,arg);}catch{}
    editorial=openEditorial(screen,{api:ctx.api,role:ctx.data.role,questionId:Number(arg),section:key,initialTrialId:trial?Number(trial):undefined,
      onBack:()=>navigate(backToRoomList),onQuestion:qid=>navigate('question/'+qid)});
  }else if(key==='rounds')rounds.open();
  else if(key==='feedback')openFeedback(screen,{api:ctx.api,role:ctx.data.role,active:()=>page==='feedback'});
  else if(key==='backup')showBackup();
  else{
    loaded=null;
    screen.setAttribute('aria-busy','true');
    screen.innerHTML='<div class="st-page-head"><h1>评分细则</h1></div><p role="status" data-rb-loading>正在读取…</p><p id="rb-alert" class="error-line" role="alert" hidden></p>';
    readPage();
  }
  return true;
}

function rubricTable(headers, rows, title) {
  const columns = headers.map(name => `<th scope="col">${esc(name)}</th>`).join('');
  const body = rows.map(([item, ...descriptions]) => `<tr><th scope="row">${esc(item)}</th>${
    descriptions.map(value => `<td>${esc(value)}</td>`).join('')}</tr>`).join('');
  return `<table class="rb-rubric-table" aria-label="${esc(title)}评分细则"><thead><tr>${columns}</tr></thead><tbody>${body}</tbody></table>`;
}

function rubricText(body, preferredCategory) {
  const sections = [];
  let groups = [], group = {title: '', lines: []};
  const preface = groups;
  groups.push(group);
  for (const line of String(body || '').split(/\r?\n/)) {
    const heading = line.trim().match(/^##\s+(.+)$/);
    const subtitle = line.trim().match(/^###\s+(.+)$/);
    if (heading) {
      group = {title: '', lines: []};
      groups = [group];
      sections.push({title: heading[1], groups});
    } else if (subtitle) {
      group = {title: subtitle[1], lines: []};
      groups.push(group);
    } else group.lines.push(line);
  }
  const renderGroups = (groups, category) => groups.map(part => {
    const heading = part.title ? `<h3 class="rb-rubric-subtitle">${esc(part.title)}</h3>` : '';
    return heading + renderTextTables(part.lines,
      text => `<div class="rb-content">${esc(text)}</div>`,
      (headers, rows) => rubricTable(headers, rows, part.title || category));
  }).join('');
  const expanded = sections.find(s => matchesRubricCategory(s.title, preferredCategory))?.title;
  return renderGroups(preface, '') + sections.map(s => `<details class="rb-rubric-fold"${s.title === expanded ? ' open' : ''}>
    <summary>${esc(s.title)}</summary><div class="rb-rubric-section">${renderGroups(s.groups, s.title)}</div></details>`).join('');
}

function rubricMarkup() {
  const lines=loaded.body.split(/\r?\n/).slice(1);
  const sections=[];
  for(const line of lines){
    if(line.startsWith('## '))sections.push({title:line.slice(3),lines:[]});
    else if(sections.length)sections.at(-1).lines.push(line);
  }
  function paragraph(text){
    return text.split(/\n\s*\n/g).filter(Boolean).map(p=>'<p>'+esc(p).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')+'</p>').join('');
  }
  const groups=sections.map(group=>'<section><h2>'+esc(group.title)+'</h2>'+
    renderTextTables(group.lines,paragraph,(head,rows)=>rubricTable(head,rows,group.title))+'</section>');
  const categoryRules=Object.entries(loaded.category_guidance||{}).map(([category,rule])=>
    '<details class="desk-group"><summary>'+esc(category)+'</summary><p>'+esc(rule)+'</p></details>').join('');
  return '<article class="st-guidance"><header class="st-page-head"><div><h1>'+esc(loaded.title)+'</h1>'+
    '<p>'+esc(loaded.version)+' · 五种题型共用</p></div><button type="button" class="st-small-link" data-rb="refresh">刷新</button></header>'+
    '<p>DeepSeek 结合通用细则、所属题型的要求和本题材料，起草本题的 V0 细则。</p>'+groups.join('')+
    (categoryRules?'<section><h2>各题型的要求</h2>'+categoryRules+'</section>':'')+'</article>';
}

function originalCard(list, role) {
  const r = list.find(r => r.role === role);
  let audio = '';
  if (r?.audio_url) {
    const url = new URL(r.audio_url, location.href);
    if (url.origin === location.origin && /^https?:$/.test(url.protocol))
      audio = `<audio controls preload="none" aria-label="${roles[role]}原评录音" src="${esc(url.href)}"></audio>`;
  }
  return `<article class="rb-result-card"><h3>${roles[role]}原评</h3>${r?.legacy ? '<small class="rb-meta">历史留存，原评分版本未记录</small>' : ''}<p>${esc(r?.text || (audio ? '' : '未保存文字或录音'))}</p>${audio}</article>`;
}

function renderTextTables(lines, renderParagraph, renderTable) {
  const splitRow = line => {
    const row = line.trim();
    if (!row.startsWith('|') || !row.endsWith('|')) return [];
    const cells = [''];
    for (let i = 1; i < row.length - 1; i++) {
      if (row[i] === '\\' && row[i + 1] === '|') {
        cells[cells.length - 1] += '|';
        i++;
      } else if (row[i] === '|') cells.push('');
      else cells[cells.length - 1] += row[i];
    }
    return cells.map(cell => cell.trim());
  };
  const chunks = [], paragraph = [];
  const flush = () => {
    const body = paragraph.splice(0).join('\n').trim();
    if (body) chunks.push(renderParagraph(body));
  };
  for (let i = 0; i < lines.length; i++) {
    const headers = splitRow(lines[i]), separator = splitRow(lines[i + 1] || '');
    if (headers.length < 2 || separator.length !== headers.length ||
        !separator.every(cell => /^:?-{3,}:?$/.test(cell)) ||
        splitRow(lines[i + 2] || '').length !== headers.length) {
      paragraph.push(lines[i]);
      continue;
    }
    flush();
    i += 1;
    const rows = [];
    let cells = splitRow(lines[i + 1] || '');
    while (cells.length === headers.length) {
      rows.push(cells);
      i += 1;
      cells = splitRow(lines[i + 1] || '');
    }
    chunks.push(renderTable(headers, rows));
  }
  flush();
  return chunks.join('');
}

function modelOutput(text) {
  return renderTextTables(String(text || '').split(/\r?\n/), body => `<p>${esc(body)}</p>`,
    (headers, rows) => rows.map(cells => {
      const fields = cells.slice(1).map((value, n) =>
        `<dt>${esc(headers[n + 1])}</dt><dd>${esc(value)}</dd>`).join('');
      return `<details class="rb-criterion"><summary>${esc(cells[0])}</summary><dl>${fields}</dl></details>`;
    }).join(''));
}

function draw() {
  if (page !== 'rubrics' || !loaded) return;
  screen.innerHTML = '<p id="rb-alert" hidden class="error-line" role="alert"></p>' + rubricMarkup();
}

function connect(root) {
  nav = $('#studio-nav');screen = $('#rb-screen');
  $('#studio-menu').addEventListener('click',()=>menu(!sideOpen));
  const closeMenu=()=>{menu(false);$('#studio-menu').focus();};
  $('#studio-scrim').addEventListener('click',closeMenu);
  $('.desk-nav-close').addEventListener('click',closeMenu);
  document.addEventListener('keydown',e=>{
    if(!sideOpen)return;
    if(e.key==='Escape'){closeMenu();return;}
    if(e.key!=='Tab')return;
    const stops=$('#studio-side').querySelectorAll('a[href],button');
    const first=stops[0],last=stops[stops.length-1];
    if(e.shiftKey && document.activeElement===first){e.preventDefault();last.focus();}
    if(!e.shiftKey && document.activeElement===last){e.preventDefault();first.focus();}
  });
  window.matchMedia('(min-width: 861px)').addEventListener('change',()=>menu(false));
  document.addEventListener('desk:open-question',e=>{if(Number.isInteger(Number(e.detail?.id)))navigate('question/'+e.detail.id);});
  document.addEventListener('desk:open-records',e=>{document.dispatchEvent(new CustomEvent('desk:record-question',{detail:e.detail}));});
  window.addEventListener('hashchange',()=>{if(!navigate(location.hash.slice(1),null,{history:false}))history.replaceState(null,'','#'+routeKey);});
  rounds = createRoundView(screen, {
    context: () => ctx, visible: () => page === 'rounds', navigate, esc, originalCard, modelOutput, rubricText, time,
  });
  root.addEventListener('click', e => {
    const link=e.target.closest('[data-route]');
    if(link && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey){e.preventDefault();navigate(link.dataset.route);return;}
    if(e.target.closest('[data-add]')){document.dispatchEvent(new CustomEvent('desk:add-question'));return;}
    if(e.target.closest('[data-backup-refresh]')){showBackup();return;}
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.openAnswerRubric) return navigate('rubrics', button.dataset.openAnswerRubric);
    if (button.dataset.rbPage) return navigate(button.dataset.rbPage);
    if (!button.dataset.rb) return;
    if (button.dataset.rb === 'refresh') return readPage();
  });
  window.addEventListener('beforeunload', e => {
    if (rounds.busy() || pendingForm()) { e.preventDefault(); e.returnValue = ''; }
  });
}

export function updateRubricUI(context) {
  ctx = context;
  if (editorial && page==='question') {
    const q=ctx.data.questions.find(q=>String(q.id)===routeKey.split('/')[1]);
    const stamp=JSON.stringify((q?.answers||[]).map(a=>[a.id,a.transcript_status,a.transcript,a.recording_version]));
    if(answerStamp!==null && answerStamp!==stamp && !editorial.busy() && !editorial.dirty()) editorial.refresh?.();
    if(!editorial.busy() && !editorial.dirty()) answerStamp=stamp;
  }
  if (!nav) {
    connect(work());
    navigate(location.hash.slice(1) || 'home',null,{history:false,initial:true});
  }
}
