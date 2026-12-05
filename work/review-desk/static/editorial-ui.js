import {reportMarkup} from './feedback-ui.js';
import {createRecorder} from './expert.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[c]));
const btn = (name, label, style='') => `<button type="button" class="sv-btn ${style}" data-ed="${name}">${label}</button>`;
const option = (key, label, value) => `<option value="${esc(key)}"${String(key)===String(value)?' selected':''}>${esc(label)}</option>`;
const player = (url, label, preload='none') => url ? `<audio controls preload="${preload}" aria-label="${esc(label)}" src="${esc(url)}"></audio>` : '';
const empty = text => `<p class="sv-empty">${esc(text)}</p>`;
const fold = (label, html) => `<details class="sv-fold"><summary>${esc(label)}</summary><div>${html}</div></details>`;
const pre = text => `<p class="sv-prose">${esc(text)}</p>`;
const mark = text => esc(text).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
const dimensions = {content:'内容',structure:'结构',action:'具体做法',expression:'表达'};
function rubricText(source='') {
  const lines=source.split(/\r?\n/), blocks=[];
  for(let n=0;n<lines.length;n++){
    const line=lines[n].trim();
    if (!line) continue;
    if (line.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[n+1] || '')) {
      const cells=s=>s.trim().replace(/^\||\|$/g,'').split('|');
      const head=cells(line).map(c=>`<th>${mark(c.trim())}</th>`).join('');
      n++;const rows=[];
      while(n+1<lines.length && lines[n+1].includes('|')) rows.push(cells(lines[++n]).map(c=>`<td>${mark(c.trim())}</td>`).join(''));
      blocks.push(`<div class="sv-table"><table><thead><tr>${head}</tr></thead><tbody>${rows.map(r=>'<tr>'+r+'</tr>').join('')}</tbody></table></div>`);
    } else if (/^#{1,6}\s+/.test(line)) blocks.push('<h4>'+mark(line.replace(/^#{1,6}\s+/,''))+'</h4>');
    else if (/^[-*]\s+/.test(line)) {
      const li=[line];while(n+1<lines.length && /^\s*[-*]\s+/.test(lines[n+1])) li.push(lines[++n].trim());
      blocks.push('<ul>'+li.map(l=>'<li>'+mark(l.slice(2))+'</li>').join('')+'</ul>');
    } else if(!/^[-*_]{3,}$/.test(line)) blocks.push('<p>'+mark(line)+'</p>');
  }
  return '<div class="sv-rubric-text">'+blocks.join('')+'</div>';
}
function reportPaper(report) {
  const target=dimensions[report.data.nextPracticeCriterionId];
  return `<div class="cmp-score" data-paper="${report.side}">
    <h3>${esc(report.label)}</h3>
    <p class="cmp-value"><strong>${esc(report.data.score)}</strong><span>预估分</span></p>
    ${target?'<p class="cmp-target">建议复练 <b>'+esc(target)+'</b></p>':''}</div>`;
}

function reportPair(reports, render) {
  return '<div class="cmp-pair">'+reports.map(report=>
    `<div class="cmp-entry"><p class="cmp-entry-label">${esc(report.label)}</p>${render(report.data)}</div>`
  ).join('')+'</div>';
}

function reportBody(reports) {
  const fields=[['weaknesses','需要改进'],['actions','下次怎么答'],['strengths','答得好的地方'],['rationale','估分理由']];
  const rows=fields.map(([key,title])=>{
    const pair=reportPair(reports,data=>{
      if(key==='rationale')return pre(data.rationale);
      return '<ul>'+(data[key]||[]).map(line=>'<li>'+esc(line)+'</li>').join('')+'</ul>';
    });
    return `<details class="cmp-section"${key==='weaknesses'?' open':''}><summary>${title}</summary>${pair}</details>`;
  });
  const criterionIds=new Set(reports.flatMap(report=>(report.data.criteria||[]).map(c=>c.id)));
  if(criterionIds.size){
    const evidence=Array.from(criterionIds,id=>`<section class="cmp-evidence"><h4>${esc(dimensions[id]||id)}</h4>${reportPair(reports,data=>{
      const c=data.criteria?.find(row=>row.id===id);
      if(!c)return '<p class="cmp-missing">本稿未记录这一项</p>';
      const level=c.level==null?'依据不足':'表现等级 '+esc(c.level)+' / 3';
      return `<p class="cmp-level">${level}</p>${c.quote?'<blockquote>'+esc(c.quote)+'</blockquote>':''}${pre(c.reason)}`;
    })}</section>`).join('');
    rows.push('<details class="cmp-section cmp-proofs"><summary>原话与判断依据</summary>'+evidence+'</details>');
  }
  return rows.join('');
}

const draftMemory=new Map();
let draftDatabase;
function draftStore(){
  if(!draftDatabase) draftDatabase=new Promise(resolve=>{
    if(!globalThis.indexedDB){resolve(null);return;}
    try{
      const request=indexedDB.open('kkl-editorial-opinions',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
      request.onsuccess=()=>resolve(request.result);
      request.onerror=request.onblocked=()=>resolve(null);
    }catch{resolve(null);}
  });
  return draftDatabase;
}
async function readDraft(key){
  if(draftMemory.has(key))return draftMemory.get(key);
  const db=await draftStore();
  if(!db)return null;
  return new Promise(resolve=>{
    try{
      const request=db.transaction('drafts').objectStore('drafts').get(key);
      request.onsuccess=()=>resolve(draftMemory.has(key)?draftMemory.get(key):request.result);
      request.onerror=()=>resolve(null);
    }catch{resolve(null);}
  });
}
async function saveDraft(key,value){
  draftMemory.set(key,value);
  const db=await draftStore();
  if(!db)return;
  try{
    const tx=db.transaction('drafts','readwrite');
    if(value)tx.objectStore('drafts').put(value,key);
    else tx.objectStore('drafts').delete(key);
    await new Promise(resolve=>{tx.oncomplete=tx.onabort=tx.onerror=resolve;});
  }catch{/* Keep the in-memory draft when this browser cannot store blobs. */}
}
const operationId=()=>globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random();
function compareRubrics(before,after){
  const both=[before,after].map(text=>text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean));
  const columns=both.map((lines,index)=>{
    const other=new Set(both[1-index]);
    return '<div><h4>'+(index?'这一稿':'上一稿')+'</h4>'+lines.map(line=>other.has(line)?
      '<p>'+mark(line)+'</p>':'<p class="rr-difference"><small>'+(index?'改后':'改前')+'</small>'+mark(line)+'</p>').join('')+'</div>';
  });
  return fold('细则改了哪里','<div class="rr-rubric-pair">'+columns.join('')+'</div>');
}

export function openEditorial(screen,config){
  const {api,onBack,onChange}=config, qid=Number(config.questionId||config.qid), staff=Boolean(config.role);
  const base='api/editorial/questions/'+qid, root=document.createElement('div');
  root.className='sv-workspace rr-workspace';screen.replaceChildren(root);
  const $=selector=>root.querySelector(selector);
  const post=(path,data)=>api(base+path,data instanceof FormData?{method:'POST',body:data}:
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  let detail,version,selected,rows=[],initial=Number(config.initialTrialId)||null;
  let busy=false,reading=false,readTicket=0,recording=false,disposed=false,recorder,objectURL,timer,noticeTimer;
  let activeDraft=null,draftKey='',adjustOpen=false,otherDirty=false,editorGeneration=0,followLatest=true,followResult=false;
  let currentNotice=null,inviteUrl='',chosenFeedback=new Set();
  const active=()=>!disposed&&screen.contains(root);
  const revision=()=>detail?.revisions.find(r=>r.id===version);
  const sample=()=>rows.find(r=>r.key===selected);
  const trial=()=>sample()?.trial;
  const latest=()=>Boolean(version&&version===detail?.revisions[0]?.id);
  const versionName=id=>{
    const idx=detail.revisions.findIndex(r=>r.id===id);
    if(idx<0)return '旧稿';
    const order=detail.revisions.length-1-idx;
    return detail.baseline?.revision?'V'+order:'历史第 '+(order+1)+' 稿';
  };
  const dirty=()=>Boolean(recording||otherDirty||activeDraft?.text||activeDraft?.audio||chosenFeedback.size);
  const playing=()=>Array.from(root.querySelectorAll('audio,video')).some(node=>!node.paused&&!node.ended);
  function note(message,error=false){
    clearTimeout(noticeTimer);currentNotice=message?{message,error}:null;
    const host=$('[data-notice]');
    if(host){host.textContent=message;host.classList.toggle('sv-error',error);}
    if(message&&!error)noticeTimer=setTimeout(()=>{if(active()&&currentNotice?.message===message)note('');},5000);
  }
  function closeRecorder(){
    recorder?.();recorder=null;
    if(objectURL)URL.revokeObjectURL(objectURL);
    objectURL=null;
  }
  function preserve(){
    if(!draftKey)return Promise.resolve();
    const value=activeDraft&&(activeDraft.text||activeDraft.audio)?{...activeDraft}:null;
    return saveDraft(draftKey,value);
  }
  function resetOther(){
    if(busy||recording)return false;
    if(otherDirty&&!confirm('还有未保存的表单，确定切换吗？'))return false;
    otherDirty=false;inviteUrl='';chosenFeedback.clear();
    return true;
  }
  function listSamples(){
    const sims=detail.simulations||[detail.simulation].filter(Boolean);
    const list=detail.answers.map(a=>({...a,key:'real:'+a.id,field:'answer_id',label:'真人作答 · '+a.student}));
    list.push(...sims.map((s,index)=>({...s,key:'sim:'+s.id,field:'simulation_id',label:s.label||'AI 模拟作答 '+(index+1)})));
    for(const run of revision()?.trials||[]){
      const key=run.simulation_id?'sim:'+run.simulation_id:'real:'+run.answer_id;
      const source=list.find(item=>item.key===key);
      if(source&&!source.trial&&run.matches_current){source.trial=run;}
      else list.push({key:'trial:'+run.id,trial:run,label:(run.simulation_id?'AI 模拟':'真人作答')+' · 已存试评 #'+run.id});
    }
    for(const item of list)if(item.trial?.id===revision()?.validation?.trial_id)item.label+=' · 终验';
    return list;
  }
  async function select(tid=null){
    const specific=tid&&detail.revisions.find(r=>r.trials.some(t=>t.id===tid));
    if(specific)version=specific.id;
    if(!revision())version=detail.revisions[0]?.id??null;
    rows=listSamples();
    const focus=tid&&rows.find(row=>row.trial?.id===tid);
    if(focus)selected=focus.key;
    else if(!sample())selected=(rows.find(row=>row.trial)||rows[0])?.key;
    const key=trial()?new URL('../',import.meta.url).pathname+'|'+detail.person+'|'+qid+'|'+trial().id:'';
    if(key!==draftKey){
      closeRecorder();draftKey=key;activeDraft=null;adjustOpen=false;
      const token=++editorGeneration;
      const stored=key?await readDraft(key):null;
      if(!active()||token!==editorGeneration)return;
      activeDraft=stored||{operation:operationId(),text:'',audio:null,filename:''};
      adjustOpen=Boolean(stored);
    }
  }
  function schedule(){
    clearTimeout(timer);
    if(!active()||!detail)return;
    const job=detail.workflow.job;
    const pendingAudio=(detail.simulations||[]).some(s=>!s.audio_url&&['queued','synthesizing','retrying'].includes(s.audio_status));
    // Preserve a playing answer, a recording, a focused form and its insertion point.
    const delay=job&&['working','pending'].includes(job.status)?2200:pendingAudio?12000:25000;
    timer=setTimeout(async()=>{
      if(!document.hidden&&!busy&&!reading&&!dirty()&&!playing()&&!root.querySelector('input:focus,textarea:focus,select:focus')){
        try{await load(true);}catch{/* Keep the last readable copy until the next refresh. */}
      }
      schedule();
    },delay);
  }
  async function load(background=false){
    if(background&&reading)return;
    const ticket=++readTicket;reading=true;
    try{
      const next=await api(base);
      if(ticket!==readTicket||!active()||(background&&(dirty()||busy||playing())))return;
      if(background&&JSON.stringify(next)===JSON.stringify(detail))return;
      let tid=initial;
      const old=detail,oldLatest=old?.revisions[0]?.id;
      detail=next;
      if(!tid&&(!old||(followLatest&&oldLatest!==next.revisions[0]?.id)||
          (followResult&&(!next.workflow.job||next.workflow.job.status==='failed')))){
        version=next.revisions[0]?.id;selected=null;tid=next.workflow.trial_id;
      }
      if(!next.workflow.job)followResult=false;
      if(tid&&!next.revisions.some(r=>r.trials.some(t=>t.id===tid))){
        note('这份试评已经无法读取，显示本题当前记录。',true);tid=next.workflow.trial_id;
      }
      const deepLink=Boolean(initial);initial=null;
      await select(tid);
      if(deepLink&&!latest())followLatest=false;
      if(active()&&ticket===readTicket)render();
    }finally{if(ticket===readTicket){reading=false;schedule();}}
  }
  async function execute(task,message,done,update=true){
    if(busy||recording||!active())return;
    busy=true;root.setAttribute('aria-busy','true');note(message);
    try{
      await task();
      if(!active())return;
      if(update){await load();onChange?.({questionId:qid});}
      if(done)note(done);
    }catch(error){if(active())note(error.message||'操作未完成，可以重试。',true);}
    finally{busy=false;root.removeAttribute('aria-busy');schedule();}
  }
  function header(){
    const q=detail.question,topic=detail.topics[q.category]?.[detail.book?.topic],w=detail.workflow;
    const titleTag=config.embedded?'h2':'h1';
    const questionBody=q.title===q.body?'':'<p class="rr-question">'+esc(q.body)+'</p>';
    const base=detail.baseline;
    const initialRubric=base?fold('V0 基础评分细则 · DeepSeek '+(base.revision?'拟定':'补拟'),rubricText(base.rubric)):'';
    return '<header class="rr-case"><div class="rr-meta"><div>'+[onBack?btn('back','← 返回','sv-text'):'','题号 '+esc(detail.book?.app_key||q.id),esc(q.category||'待归类'),
      topic&&topic!=='本类通用'?esc(topic):''].filter(Boolean).join('<span aria-hidden="true"> / </span>')+'</div>'+
      btn('refresh','刷新','sv-text')+'</div><div class="rr-title"><'+titleTag+'>'+esc(q.title)+'</'+titleTag+'><span class="sv-state"><i></i>'+esc(w.label)+
      '</span></div>'+questionBody+initialRubric+'</header>';
  }
  function progress(){
    const j=detail.workflow.job;
    if(!j)return '';
    const replace=j.status==='failed'&&j.kind==='validate'?fold('换一份新作答重试',
      '<form class="sv-form" data-form="retry-validation"><label>终验作答<select name="answer_id">'+
      option('','另生成一份 AI 模拟作答','')+detail.answers.filter(a=>detail.workflow.fresh_answers.includes(a.id)).map(a=>option(a.id,'真人 · '+a.student,null)).join('')+
      '</select></label><div><button class="sv-btn">用这份作答重试</button></div></form>'):'';
    return '<section class="rr-progress '+(j.status==='failed'?'rr-failed':'')+'" aria-live="polite"><div><strong>'+
      esc(j.status==='failed'?'这一步需要重试':detail.workflow.label)+'</strong><p>'+esc(j.status==='failed'?j.error:j.step)+
      '</p></div>'+(j.status==='failed'?btn('retry','重试这一步'):'')+replace+'</section>';
  }
  function materials(){
    const r=revision();
    if(!r)return '';
    const previous=detail.revisions.find(x=>x.id===r.previous_id);
    const options=detail.revisions.map(v=>option(v.id,versionName(v.id)+(v.published?' · 已发布':''),version)).join('');
    const redraft=staff&&latest()&&!detail.workflow.job?'<div class="rr-action">'+btn('redraft','按现题干重新拟稿')+'</div>':'';
    return '<div class="rr-materials"><label class="sv-picker">当前细则<select data-select="version">'+options+'</select></label>'+
      (detail.baseline?.revision===r.id?redraft:fold('查看这版评分细则',rubricText(r.rubric)+redraft))+
      (previous?compareRubrics(previous.rubric,r.rubric):'')+'</div>';
  }
  function audioStatus(row){
    const status=row?.audio_status;
    return ({queued:'模拟录音已排队，可以先看原文。',synthesizing:'正在合成模拟录音，可以先看原文。',
      retrying:'模拟录音等待重试，可以先看原文。'})[status]||'这份作答仅有文字。';
  }
  function samplePanel(){
    const row=sample(),t=trial(),display=t||row;
    if(!row)return '';
    const sim=Boolean(row.field==='simulation_id'||t?.simulation_id);
    const control=player(display.audio_url||row.audio_url,sim?'播放 AI 模拟作答':'播放真人作答','metadata');
    const retry=row.audio_status==='retrying'?btn('retry-voice','重新安排配音','sv-text'):'';
    return '<section class="rr-sheet rr-answer"><div class="rr-heading"><h2>考生作答</h2>'+
      '<label class="sv-picker"><span class="rr-sr">选择作答样本</span><select data-select="sample">'+
      rows.map(item=>option(item.key,item.label,selected)).join('')+'</select></label></div>'+
      '<div class="rr-listen">'+(control||'<small>'+esc(audioStatus(row))+'</small>'+retry)+'</div>'+
      '<p class="sv-prose">'+esc(display.transcript)+'</p></section>';
  }
  function comparison(){
    const t=trial(),r=revision();
    if(!r||!sample())return '';
    if(!t)return '<section class="rr-sheet"><h2>试评</h2>'+((latest()&&!r.published)?
      '<div class="rr-action">'+btn('test','用本稿试评这份作答','sv-primary')+'</div>':empty('这份作答在本稿中没有试评记录。'))+'</section>';
    const reports=[];
    if(t.before_output)reports.push({label:versionName(r.previous_id)+' · 上一稿',side:'before',data:t.before_output});
    reports.push({label:versionName(r.id)+' · '+(r.published?'已发布':'本稿'),side:'after',data:t.after_output});
    const final=r.validation?.trial_id===t.id;
    const models=t.before_output&&t.before_model&&t.before_model!==t.model?'上稿 '+t.before_model+' / 本稿 '+t.model:t.model;
    return '<section class="rr-sheet" data-comparison><div class="rr-heading"><h2>'+
      (final?'新作答终验':reports.length===2?'同一份作答，两稿对照':'本稿试评')+'</h2><span class="rr-model">'+esc(models)+
      '</span></div><div class="cmp-panel '+(reports.length===2?'cmp-dual':'cmp-single')+'"><div class="cmp-scores">'+
      reports.map(reportPaper).join('')+'</div>'+reportBody(reports)+'</div></section>';
  }
  function people(){
    const v=revision()?.validation;
    if(!v?.participants?.length)return '';
    return '<ul class="rr-people">'+v.participants.map(p=>{
      const approved=v.votes.some(vote=>vote.person===p.person&&vote.decision==='approve');
      return '<li><span>'+esc(p.name)+'</span><small>'+(!v.trial_id?'参与本题':approved?'已确认终验':'待确认终验')+'</small></li>';
    }).join('')+'</ul>';
  }
  function opinions(){
    const t=trial(),r=revision();
    if(!t)return '';
    const final=r.validation?.trial_id===t.id;
    const mySolid=t.opinions.some(n=>n.person===detail.person&&(n.judgment==='solid'||(!n.judgment&&n.text==='点评到位')));
    const approved=r.validation?.votes.some(v=>v.person===detail.person&&v.decision==='approve');
    let actions='';
    if(latest()&&!['adjusting','failed'].includes(detail.workflow.status)){
      const confirmButton=r.published?'':final?(approved?'<span class="rr-saved">你已确认这份终验</span>':btn('confirm','终验通过，同意上架','sv-primary')):
        mySolid?'<span class="rr-saved">你已认可这份点评</span>':btn('solid','点评到位','sv-primary');
      const available=detail.answers.filter(a=>detail.workflow.fresh_answers.includes(a.id));
      const choose=!mySolid&&!r.published&&!final&&available.length?fold('指定终验作答（可选）',
        '<label class="sv-picker">新作答<select data-validation-sample>'+option('auto','自动选择','auto')+
        available.map(a=>option(a.id,'真人 · '+a.student,null)).join('')+option('ai','另生成一份 AI 模拟作答',null)+'</select></label>'):'';
      actions='<div class="rr-judgment"><h2>'+(r.published?'对已发布稿提意见':final?'确认这次终验':'这份点评到位吗？')+'</h2><div class="rr-action">'+confirmButton+
        '<button type="button" class="sv-btn" data-ed="adjust" aria-expanded="'+adjustOpen+'" aria-controls="rr-adjustment">需要调整</button></div>'+choose+
        '<form data-form="opinion" id="rr-adjustment" class="sv-form" '+(adjustOpen?'':'hidden')+'><label>调整意见<textarea name="text" rows="3" maxlength="10000" placeholder="哪句点评需要改？你会怎样判断？">'+
        esc(activeDraft?.text)+'</textarea></label><div class="rr-record-actions">'+btn('mic','开始录音')+btn('cancel-rec','取消录音')+
        '</div><p data-voice-status role="status" class="sv-muted"></p><div data-take></div><div class="rr-action"><button class="sv-btn sv-primary" data-submit>提交意见并重评原作答</button></div></form></div>';
    }
    const notes=t.opinions.length?fold('本份试评的专家记录（'+t.opinions.length+'）','<div class="sv-notes">'+
      t.opinions.map(n=>'<article><h4>'+esc(n.name)+'</h4>'+pre(n.text||(n.audio_url?'语音意见':'已记录'))+player(n.audio_url,'播放专家意见')+'</article>').join('')+'</div>'):'';
    return actions||notes?'<section class="rr-sheet">'+actions+notes+'</section>':'';
  }
  function feedbackRow(f){
    const c=f.context;
    return '<article class="sv-feedback">'+pre(f.text)+(latest()?'<label class="sv-check"><input type="checkbox" data-feedback-id="'+f.id+'" '+
      (chosenFeedback.has(f.id)?'checked':'')+'>纳入下一稿</label>':'')+(c?fold('查看原作答与当时的点评',pre(c.transcript)+
      player(c.staff_audio_url,'考生原声')+reportMarkup(c.review)+fold('当时细则',typeof c.rubric==='string'?rubricText(c.rubric):reportMarkup(c.rubric))):'')+'</article>';
  }
  function feedback(){
    if(!detail.feedback.length)return '';
    return fold('本题考生反馈（'+detail.feedback.length+(detail.feedback_before?'+':'')+'）',
      '<div data-feedback-list>'+detail.feedback.map(feedbackRow).join('')+'</div>'+
      (detail.feedback_before?btn('more-feedback','更早的反馈','sv-text'):'')+(latest()?'<div class="rr-action">'+btn('revise-feedback','按所选反馈改稿')+'</div>':''));
  }
  function release(){
    const r=revision(),w=detail.workflow;
    if(!r)return '';
    const v=r.validation;
    let contents='';
    if(latest()&&w.can_validate){
      const options=detail.answers.filter(a=>w.fresh_answers.includes(a.id)).map(a=>option(a.id,'真人 · '+a.student,null));
      contents+='<form class="sv-form" data-form="validate"><label>另选一份新作答<select name="answer_id">'+
        option('','生成新的 AI 模拟作答','')+options.join('')+'</select></label><div><button class="sv-btn sv-primary">用新作答终验</button></div></form>';
    }else if(v?.trial_id&&trial()?.id!==v.trial_id){
      contents+=btn('see-final','查看本稿的终验作答');
    }else if(latest()&&!r.published&&!v?.trial_id&&!w.job){
      contents+='<p class="sv-muted">点评到位后，系统会另取一份新作答检验本稿。</p>';
    }
    if(latest()&&v?.trial_id&&!r.published&&w.status==='confirm')
      contents+='<p class="sv-muted">参与本题的专家都确认后，系统会制作念题视频，自动上架到 App。</p>';
    contents+=people();
    if(r.verdicts?.length)contents+=fold('之前的整稿确认记录','<ul class="rr-people">'+r.verdicts.map(v=>'<li><span>'+esc(v.name)+'</span><small>'+(v.decision==='approve'?'当时确认可用':'当时提出修改')+'</small></li>').join('')+'</ul>');
    if(latest()&&staff){
      contents+=fold('邀请其他专家','<form data-form="invite" class="sv-inlineform"><label>专家姓名<input name="name" required maxlength="80"></label><button class="sv-btn">生成邀请链接</button></form><div data-invite></div>');
      if(w.status==='ready'||(w.status==='failed'&&w.kind==='publish')){
        contents+='<form class="sv-form rr-publish" data-form="publish"><label>考官念题视频<input name="video" type="file" accept="video/mp4"></label>'+
          '<small>可上传含人声的 MP4，留空会自动生成。</small><div><button class="sv-btn sv-accent">发布到 App 题库</button></div></form>';
      }
      contents+='<div class="rr-support">'+btn('records','录入真人作答','sv-text')+'</div>';
    }
    if(detail.releases.length)contents+=fold('已发布版本（'+detail.releases.length+'）',detail.releases.map(rel=>
      '<div class="rr-released"><h4>正式版 V'+esc(rel.version)+'</h4><video controls playsinline preload="none" src="'+esc(rel.video_url)+'"></video></div>').join(''));
    return '<aside class="rr-sheet rr-release"><h2>终验与发布</h2>'+contents+'</aside>';
  }
  function render(){
    if(!active())return;
    const open=new Set(Array.from(root.querySelectorAll('details[open]')).map(el=>el.querySelector(':scope > summary')?.textContent));
    const r=revision(),w=detail.workflow;
    closeRecorder();
    let content=progress();
    if(!r&&w.status==='waiting_batch')content+='<section class="rr-progress"><div><strong>等待同批核对</strong><p>'+esc(w.next_action)+'</p></div></section>';
    if(!r&&!w.job&&w.status!=='waiting_batch')content+='<section class="rr-sheet"><h2>V0 基础评分细则</h2>'+
      empty(detail.topics[detail.question.category]?'这道题正在排队，DeepSeek 会先拟定基础细则。':'确定题型后，DeepSeek 会为这道题拟定基础细则。')+'</section>';
    if(r){
      content+=materials()+samplePanel()+comparison()+opinions()+release()+feedback();
      if(staff&&!rows.length&&!w.job)content+='<div class="rr-action">'+btn('prepare','准备第一份作答与点评','sv-primary')+'</div>';
    }
    root.innerHTML='<div data-notice role="status" aria-live="polite"></div>'+header()+'<div class="sv-room rr-room">'+content+'</div>';
    for(const d of root.querySelectorAll('details'))if(open.has(d.querySelector(':scope > summary')?.textContent))d.open=true;
    if(currentNotice){const el=$('[data-notice]');el.textContent=currentNotice.message;el.classList.toggle('sv-error',currentNotice.error);}
    if($('[data-form=opinion]'))bindRecorder();
    if(inviteUrl&&$('[data-invite]'))displayInvite();
  }
  function bindRecorder(){
    const form=$('[data-form=opinion]'),status=$('[data-voice-status]'),cancel=$('[data-ed=cancel-rec]'),mic=$('[data-ed=mic]');
    cancel.hidden=true;
    function preview(){
      if(objectURL)URL.revokeObjectURL(objectURL);
      objectURL=activeDraft?.audio?URL.createObjectURL(activeDraft.audio):null;
      $('[data-take]').innerHTML=objectURL?player(objectURL,'试听我的意见')+btn('discard-audio','移除录音','sv-text'):'';
      if(objectURL)mic.disabled=true;
    }
    recorder=createRecorder({toggle:mic,cancel,status,active:()=>active()&&form.isConnected,name:'专家意见',
      onBusy:value=>{recording=value;cancel.hidden=!value;form.querySelector('[data-submit]').disabled=value;},
      onError:message=>note(message,true),onCancel:()=>{status.textContent='这次录音已取消。';},
      receive:async(blob,filename)=>{
        const mine=activeDraft,field=form.elements.text,before=field.value;
        mine.audio=blob;mine.filename=filename;mine.text=before;preserve();preview();
        status.textContent='原声已保留，正在转写…';
        const data=new FormData();data.append('audio',blob,filename);
        try{
          const got=await post('/transcribe',data);
          if(activeDraft!==mine||mine.audio!==blob||!form.isConnected)return;
          if(field.value===before){
            field.value=[before,got.text].filter(Boolean).join('\n');mine.text=field.value;
            mine.transcribed={before,after:field.value};preserve();
          }
          status.textContent='录音已转写，可以修改文字。';
        }catch(error){
          if(activeDraft===mine&&mine.audio===blob&&form.isConnected)status.textContent=(error.message||'转写遇到问题。')+' 可以提交原声。';
        }
      }
    });
    preview();
    if(activeDraft?.audio)status.textContent='上次录下的意见已保留。';
  }
  function displayInvite(){
    const host=$('[data-invite]');if(!host)return;
    host.innerHTML='<label class="sv-secret">本题邀请链接<textarea rows="2" readonly></textarea></label>';
    host.querySelector('textarea').value=inviteUrl;
  }
  root.addEventListener('input',e=>{
    const form=e.target.closest('form');if(!form)return;
    if(form.dataset.form==='opinion'&&activeDraft){activeDraft.text=form.elements.text.value;preserve();}
    else if(form.dataset.form!=='validate')otherDirty=true;
  });
  root.addEventListener('change',async e=>{
    const el=e.target;
    if(el.dataset.feedbackId){
      const id=Number(el.dataset.feedbackId);
      if(el.checked)chosenFeedback.add(id);else chosenFeedback.delete(id);
      return;
    }
    if(!el.dataset.select)return;
    if(!resetOther()){el.value=el.dataset.select==='version'?version:selected;return;}
    await preserve();
    if(el.dataset.select==='version'){version=Number(el.value);selected=null;followLatest=latest();}
    else selected=el.value;
    followResult=false;
    await select();if(active())render();
  });
  root.addEventListener('click',event=>{
    const b=event.target.closest('[data-ed]');if(!b||busy)return;
    const action=b.dataset.ed,t=trial(),r=revision(),w=detail?.workflow;
    if(action==='mic'||action==='cancel-rec')return;
    if(action==='refresh'){
      if(recording||dirty()){note('请先保存当前意见或切换回已保存的内容。');return;}
      return execute(()=>Promise.resolve(),'正在读取…','',true);
    }
    if(action==='back'){if(!recording)onBack?.();return;}
    if(action==='records'){if(!recording)document.dispatchEvent(new CustomEvent('desk:open-records',{detail:{id:qid}}));return;}
    if(action==='adjust'){
      const f=$('[data-form=opinion]');if(!f)return;
      adjustOpen=true;f.hidden=false;b.setAttribute('aria-expanded','true');f.elements.text.focus();return;
    }
    if(action==='discard-audio'){
      const field=$('[data-form=opinion]').elements.text;
      if(activeDraft.transcribed?.after===field.value)field.value=activeDraft.transcribed.before;
      activeDraft.audio=null;activeDraft.filename='';activeDraft.text=field.value;delete activeDraft.transcribed;
      preserve();render();return;
    }
    if(action==='see-final'){
      if(!resetOther())return;
      preserve();select(r.validation.trial_id).then(()=>{render();$('[data-comparison]')?.scrollIntoView({block:'start'});});return;
    }
    if(action==='more-feedback')return execute(async()=>{
      const page=await api(base+'/feedback?before='+detail.feedback_before);
      if(!active())return;
      detail.feedback.push(...page.items);detail.feedback_before=page.next_before;
      $('[data-feedback-list]')?.insertAdjacentHTML('beforeend',page.items.map(feedbackRow).join(''));
      if(!page.next_before)b.remove();
    },'正在读取更早的反馈…','',false);
    if(action==='revise-feedback'){
      if(!chosenFeedback.size){note('请先勾选要采用的考生反馈。',true);return;}
      if(activeDraft?.audio||activeDraft?.text){note('请先提交当前专家意见。',true);return;}
      return execute(async()=>{
        const result=await post('/revise',{revision:version,feedback_ids:[...chosenFeedback]});
        version=result.revision;selected=null;chosenFeedback.clear();followLatest=true;
      },'正在按反馈改稿…','已保存新稿。');
    }
    if(action==='retry-voice'&&sample()?.field==='simulation_id')return execute(()=>post('/simulations/'+sample().id+'/retry-voice',{}),'正在安排配音…','已重新加入配音队列。');
    if(action==='retry'||action==='prepare'){
      followResult=true;
      return execute(()=>post(action==='retry'?'/jobs/'+w.job_id+'/retry':'/prepare',{}),'正在安排准备…','已排队。');
    }
    if(action==='redraft'){
      if(dirty()){note('请先保存正在编辑的内容。',true);return;}
      return execute(async()=>{
        const result=await post('/draft-rubric',{apply:true,revision:version});
        version=result.revision;selected=null;followLatest=true;
      },'正在按本题和题型细则拟稿…','已保存本题细则。');
    }
    if(action==='test'){
      const row=sample();
      return execute(async()=>{initial=(await post('/test',{revision:version,[row.field]:row.id})).id;},'正在试评…','点评已保存。');
    }
    if((action==='solid'||action==='confirm')&&(activeDraft?.audio||activeDraft?.text)){
      note('还有一条调整意见，请先提交或清空。',true);return;
    }
    if(action==='solid'&&t){
      const chosen=$('[data-validation-sample]')?.value||'auto';
      followResult=true;followLatest=true;
      return execute(async()=>{
        await post('/trials/'+t.id+'/judge',{judgment:'solid',operation_id:activeDraft.operation,
          validation_sample:['auto','ai'].includes(chosen)?chosen:Number(chosen)});
        activeDraft.operation=operationId();
      },'正在保存…','已记录本份点评的判断。新作答准备好后会在这里打开。');
    }
    if(action==='confirm'&&t)return execute(()=>post('/validation/decision',{revision:version,trial_id:t.id,decision:'approve'}),
      '正在保存终验确认…','已记录同意上架。全员确认后会自动发布。');
  });
  root.addEventListener('submit',event=>{
    event.preventDefault();
    if(busy||recording)return;
    const form=event.target,kind=form.dataset.form,data=new FormData(form),t=trial();
    if(kind==='opinion'){
      const mine=activeDraft,key=draftKey;
      if(!mine?.text.trim()&&!mine?.audio){note('请说一段或写下哪里需要调整。',true);return;}
      data.set('judgment','adjust');data.set('operation_id',mine.operation);
      if(mine.audio)data.set('audio',mine.audio,mine.filename);
      return execute(async()=>{
        await post('/trials/'+t.id+'/judge',data);
        await saveDraft(key,null);
        activeDraft={operation:operationId(),text:'',audio:null,filename:''};
        adjustOpen=false;followResult=true;followLatest=true;
      },'正在保存调整意见…','意见已保存，正在安排同一份作答的重评。');
    }
    if(kind==='invite')return execute(async()=>{
      inviteUrl=(await post('/invite',{name:data.get('name')})).url;otherDirty=false;
      await load();displayInvite();
      const field=$('[data-invite] textarea');if(field){field.focus();field.select();}
    },'正在生成本题邀请链接…','',false);
    if(kind==='validate'||kind==='retry-validation'){
      const aid=data.get('answer_id');followResult=true;followLatest=true;
      return execute(()=>post('/validation',{revision:version,...(aid?{answer_id:Number(aid)}:{}),...(kind==='retry-validation'?{retry_failed:true}:{})}),
        '正在安排终验…','正在用一份新作答检验本稿。');
    }
    if(kind==='publish'){
      if(!confirm('将本稿连同考官念题视频发布到 App 题库？'))return;
      const video=data.get('video');data.set('revision',version);
      return execute(async()=>{await post('/publish',video?.size?data:{revision:version,generate:true});otherDirty=false;},
        '正在准备考官视频并发布…','本版已发布到 App 题库。');
    }
  });
  root.innerHTML='<div data-notice role="status">正在读取本题…</div>';
  load().catch(error=>{
    if(active()){root.innerHTML='<div data-notice role="alert"></div>'+btn('refresh','重新读取');note(error.message,true);}
  });
  return {dirty,busy:()=>busy||recording,refresh:()=>{
    if(!busy&&!reading&&!dirty()&&!playing())return load(true).catch(()=>{});
  },leave:()=>{
    preserve();disposed=true;editorGeneration++;clearTimeout(timer);clearTimeout(noticeTimer);closeRecorder();
  }};
}
