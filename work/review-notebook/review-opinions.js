let revisionFocus=null;
let archiveUrls=[];
function clearArchiveAudio(){
  for(const url of archiveUrls)URL.revokeObjectURL(url);
  archiveUrls=[];
}
function opinionKey(q=question,a=sample){
  return q&&a&&workView?`${q.reviewKey}/${a.hash}/V${workView.selected}`:'';
}
function ruleTitle(text){
  return text.match(/^\*\*(.+?)\*\*/)?.[1]||text.slice(0,36);
}
function ruleBody(text){
  return text.replace(/^\*\*(.+?)\*\*\s*/,'').trim();
}
function peerHTML(q,a){
  const archived=a.peerReview;
  const original=archived?`<article class="peer-original"><header><strong>${esc(archived.author)} · 原始点评</strong><span>${time(Math.round(archived.duration))}</span></header>
    <audio controls preload="none" aria-label="专家原始点评录音" src="${fixture.audio[archived.clip]}"></audio>
    <details><summary>${archived.automatic?'录音转写 · 待核对':'查看原文'}</summary><p>${esc(archived.text)}</p></details></article>`:'';
  const n=workView.selected;
  const previous=workView.pending.filter(item=>item.answer===a.hash).map(item=>`<article><header><strong>对 V${n} 的意见</strong></header><p>${esc(item.note)}</p></article>`).join('');
  const old=q.id+'/'+a.candidate+'/V1', prior=state.notes[old]||state.drafts[old];
  const legacy=`<article class="old-record" ${prior?'':'hidden'}><header><strong>旧预览留下的意见</strong></header>${prior?'<p>'+esc(prior)+'</p>':''}<div data-old-voice></div></article>`;
  return `<div id="peer-feedback" class="peer-feed" aria-label="已有专家点评" hidden>${original}${previous}${legacy}<div data-version-voice></div>${!original&&!previous&&!prior?'<p class="no-peer">暂无这份作答的专家记录。</p>':''}</div>`;
}
async function mountArchive(key,panel,old){
  try{
    const take=await voiceStore('readonly',store=>store.get(key));
    if(!take?.blob||!panel.isConnected)return;
    const node=panel.querySelector(old?'[data-old-voice]':'[data-version-voice]');
    if(old)node.closest('article').hidden=false;
    panel.querySelector('.no-peer')?.remove();
    const player=document.createElement('audio');
    const url=URL.createObjectURL(take.blob);archiveUrls.push(url);
    player.controls=true;player.preload='none';player.src=url;player.setAttribute('aria-label',old?'旧预览意见原声':'本版专家意见录音');
    node.append(player);
  }catch{/* Text and the archived original recording remain available. */}
}
function renderJudgment(){
  const q=question,a=sample,view=workView,n=view.selected,v=view.versions[n],key=opinionKey();
  const archived=n!==view.versions.length-1;
  const saved=view.pending.filter(x=>x.answer===a.hash).at(-1);
  const scope=state.clauseChoices[key]??saved?.scope??'';
  const options=v.clauses.map((r,i)=>`<option value="${i+1}" ${String(scope)===String(i+1)?'selected':''}>V${n} 第 ${i+1} 条 · ${esc(ruleTitle(r))}</option>`).join('');
  const box=document.getElementById('decision-body');
  const p=progress(q);
  const gate=p.step==='done'?`<a class="text-action" href="${esc(lastList)}">${icon('check')}已通过本地终验</a>`:
    view.approved.includes(a.hash)?'<button type="button" class="secondary" id="verify-answer">查看另一份作答</button>':
    `<button type="button" class="secondary" id="approve">${icon('check')}${p.step==='verify'?'通过 V'+n+' 终验':'认可 V'+n+' 点评'}</button>`;
  box.innerHTML=`<div class="judge-grid"><div class="expert-tools">
    ${archived?'':`<button type="button" class="voice-button" id="voice-start">${icon('mic')}录音转文字</button>`}
    <button type="button" class="peer-toggle" aria-expanded="false" aria-controls="peer-feedback">查看已有专家点评</button></div>
    ${archived?`<p class="past-version">正在回看 V${n}。<button class="text-action" id="show-latest">查看最新一版</button></p>`:`
    <div class="expert-entry"><label class="sr" for="opinion">对 V${n} 点评的修改意见</label><textarea id="opinion" rows="3" maxlength="6000" placeholder="哪一句点评需要改？可以写下来，也可以点录音。">${esc(state.drafts[key]??saved?.note??'')}</textarea>
    <div id="voice-status" role="status"></div><div id="voice-clip"></div>
    <div class="entry-actions"><label class="clause-picker"><span class="sr">意见关联的当前细则</span><select id="clause-select"><option value="">整份点评</option>${options}</select></label>
    <span id="opinion-status" role="status">${saved?'意见已保存，可继续改稿':state.drafts[key]?'本机草稿':''}</span><button type="button" class="primary" id="save-note">提交意见并重评</button></div></div>`}
    ${peerHTML(q,a)}</div>${archived?'':`<div class="judge-verdict">${gate}</div>`}`;
  const panel=box.querySelector('#peer-feedback'),toggle=box.querySelector('.peer-toggle');
  toggle.onclick=()=>{
    panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));
    toggle.textContent=panel.hidden?'查看已有专家点评':'收起专家点评';
    if(panel.hidden)panel.querySelectorAll('audio').forEach(player=>player.pause());
  };
  mountArchive(q.id+'/'+a.candidate+'/V1',panel,true);
  if(archived){
    mountArchive(key,panel,false);
    box.querySelector('#show-latest').onclick=()=>loadReview();
    return;
  }
  const field=box.querySelector('#opinion'),picker=box.querySelector('#clause-select'),status=box.querySelector('#opinion-status');
  const button=box.querySelector('#save-note');
  function stash(){
    state.clauseChoices[key]=picker.value;state.drafts[key]=field.value;save();status.textContent='本机草稿';
  }
  field.oninput=stash;picker.onchange=stash;
  button.onclick=async()=>{
    const text=field.value.trim(),scope=picker.value?Number(picker.value):null;
    if(!text){status.textContent='请先写下或录下一条修改意见。';field.focus();return;}
    if(micSession||voiceJobs.has(key)){status.textContent='请先结束录音，等转写完成。';return;}
    state.submissions??={};
    const prev=state.submissions[key]||saved;
    const token=prev&&(prev.text??prev.note)===text&&prev.scope===scope?prev.token:crypto.randomUUID();
    state.submissions[key]={text,scope,token};stash();
    const ticket=++flowTicket;
    field.readOnly=true;picker.disabled=true;button.disabled=true;
    const approve=box.querySelector('#approve'),mic=box.querySelector('#voice-start');
    if(approve)approve.disabled=true;mic.disabled=true;
    status.textContent='正在按你的意见改细则，并重评这份作答…';
    try{
      const next=await reviewCall({...reviewRequest(q,a),op:'change',version:n,text,scope,token});
      delete state.drafts[key];delete state.submissions[key];save();
      if(ticket!==flowTicket||!box.isConnected)return;
      displayReview(next);
      document.querySelector('.compare-caption').scrollIntoView({block:'start'});
      showToast('已按新细则重评同一份作答');
    }catch(e){
      if(ticket!==flowTicket||!button.isConnected)return;
      status.textContent=e.message;button.disabled=false;field.readOnly=false;picker.disabled=false;syncVoiceButton(key);if(approve)approve.disabled=false;
      const retry=()=>loadReview();
      reportStatus('修改意见已留在本机，可以重试或载入最新进度。',retry);
    }
  };
  box.querySelector('#verify-answer')?.addEventListener('click',()=>switchSample(p.verify,true));
  box.querySelector('#approve')?.addEventListener('click',async e=>{
    const btn=e.currentTarget,ticket=++flowTicket;btn.disabled=true;
    try{
      const result=await reviewCall({...reviewRequest(q,a),op:'approve',version:n});
      if(ticket!==flowTicket||!btn.isConnected)return;
      displayReview(result);
      const now=progress(q);
      if(now.step==='verify'){
        switchSample(now.verify,true);showToast('已认可 V'+n+'，再看另一份作答');return;
      }
      const entry={id:'notebook-'+q.id,title:q.title,type:q.category,prompt:q.stem,badge:'本地终验',version:'V'+n,rubricSummary:v.rubric,
                   history:result.versions.slice(0,n+1).map(x=>({ver:'V'+x.v,note:x.rubric}))};
      state.bank=[entry,...state.bank.filter(item=>item.id!==entry.id)];state.activeBankId=entry.id;save();
      showToast('V'+n+' 已通过本地终验');
    }catch(error){
      if(ticket===flowTicket&&btn.isConnected){btn.disabled=false;reportStatus(error.message,()=>loadReview());}
    }
  });
  mountVoice(key);
}
function revisionData(){
  const n=workView.selected,base=Math.max(0,n-1),v=workView.versions[n];
  const evidence=n?v.changes:workView.pending;
  const opinions=evidence.map(x=>({
    id:x.token,author:'专家意见 · 考生 '+(question.answers.find(a=>a.hash===x.answer)?.candidate||''),
    text:x.note,from:x.scope?[x.scope-1]:[],to:(x.targets||[]).map(i=>i-1)
  }));
  return {base,n,before:workView.versions[base].clauses,after:n?v.clauses:[],opinions};
}
function renderRevision(){
  const box=document.getElementById('revision-body');
  const d=revisionData();
  const rule=(txt,i,stage)=>`<details class="rule-detail"><summary class="rule-text" data-rule="${stage}-${i}"><span>${String(i+1).padStart(2,'0')}</span><span>${esc(ruleTitle(txt))}</span></summary><p>${esc(ruleBody(txt))}</p></details>`;
  const comments=d.opinions.map((o,i)=>`<article class="origin-card tone-${i%2}" data-origin="${esc(o.id)}">
    <button type="button" data-trace="${esc(o.id)}" aria-pressed="false"><span class="origin-by"><b>${esc(o.author)}</b></span><span class="origin-body">${esc(o.text)}</span>
    <span class="origin-refs">${o.from.length?'V'+d.base+' 第 '+(o.from[0]+1)+' 条':'整份点评'}${o.to.length?' → V'+d.n+' 第 '+o.to.map(j=>j+1).join('、')+' 条':''}</span></button></article>`).join('');
  box.innerHTML=`<div class="revision-map ${d.n?'':'first-round'}" id="rule-map"><svg id="rule-wires" aria-hidden="true"></svg>
    <div class="rule-column before"><h3><span>V${d.base}</span> ${d.base===0?'基础评分细则':'修订前的细则'}</h3>${d.before.map((s,i)=>rule(s,i,'before')).join('')}</div>
    <div class="rule-column origins"><h3>专家修改意见</h3>${comments||'<p class="revision-hint">看完上面的 V0 点评，觉得哪里没评到位，就在「专家点评」里写下或录下意见。提交后，DeepSeek 会改出下一版，用同一份作答再评一次。</p>'}</div>
    ${d.n?`<div class="rule-column after"><h3><span>V${d.n}</span> 修订后的细则</h3>${d.after.map((s,i)=>rule(s,i,'after')).join('')}</div>`:''}</div>`;
  box.querySelectorAll('[data-trace]').forEach(btn=>btn.onclick=()=>{
    revisionFocus=revisionFocus===btn.dataset.trace?null:btn.dataset.trace;paintRevision();
  });
  box.querySelectorAll('[data-rule]').forEach(btn=>btn.onclick=()=>{
    revisionFocus=revisionFocus===btn.dataset.rule?null:btn.dataset.rule;queueLines();
  });
  box.querySelectorAll('details').forEach(el=>el.ontoggle=queueLines);
  queueLines();
}
let ruleEdges=[];
function drawRevisionWires(){
  const map=document.getElementById('rule-map'),svg=document.getElementById('rule-wires');
  if(!map||!svg||!question)return;
  const data=revisionData(),box=map.getBoundingClientRect();
  ruleEdges=[];const shapes=[];
  function edge(from,to,origin,colour,first){
    if(!from||!to)return;
    const ruleNode=first?from:to;
    ruleEdges.push({rule:ruleNode.dataset.rule,origin:origin.id});
    if(compact.matches)return;
    const a=from.getBoundingClientRect(),b=to.getBoundingClientRect();
    const x=a.right-box.left,y=a.top+a.height/2-box.top;
    const ex=b.left-box.left,ey=b.top+b.height/2-box.top;
    const mid=x+(ex-x)*(colour ? .64 : .38);
    shapes.push(`<g class="rule-wire tone-${colour}" data-idx="${ruleEdges.length-1}"><path d="M${x} ${y} H${mid} V${ey} H${ex-1}"/><path d="m${ex-5} ${ey-3} 4 3 -4 3"/></g>`);
  }
  for(const [i,o] of data.opinions.entries()){
    const node=map.querySelector('[data-origin="'+o.id+'"]');
    o.from.forEach(n=>edge(map.querySelector('[data-rule="before-'+n+'"]'),node,o,i%2,true));
    o.to.forEach(n=>edge(node,map.querySelector('[data-rule="after-'+n+'"]'),o,i%2,false));
  }
  svg.setAttribute('viewBox',`0 0 ${box.width} ${box.height}`);svg.innerHTML=shapes.join('');paintRevision();
}
function paintRevision(){
  const map=document.getElementById('rule-map');if(!map)return;
  const direct=ruleEdges.filter(e=>e.rule===revisionFocus);
  const origins=new Set(direct.length?direct.map(e=>e.origin):[revisionFocus]);
  const matching=ruleEdges.filter(e=>origins.has(e.origin));
  const rules=new Set(matching.map(e=>e.rule));
  map.querySelectorAll('[data-origin]').forEach(el=>{
    const picked=origins.has(el.dataset.origin);
    el.classList.toggle('picked',picked);el.querySelector('[data-trace]').setAttribute('aria-pressed',String(picked));
  });
  map.querySelectorAll('[data-rule]').forEach(el=>{
    const picked=rules.has(el.dataset.rule)||el.dataset.rule===revisionFocus;el.classList.toggle('picked',picked);el.setAttribute('aria-pressed',String(picked));
  });
  map.querySelectorAll('[data-idx]').forEach(el=>el.classList.toggle('dim',!!revisionFocus&&!origins.has(ruleEdges[el.dataset.idx].origin)));
}
