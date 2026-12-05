// The transcript is the source of truth. Rewrites exist only while the reader is comparing wording.
const coachingKinds=[['strength','答得好的地方'],['gap','欠缺之处'],['next','下次怎么答']];
let coachingKind='strength', rewriteSlot=null, lastRewriteSlot=null, readerY=0;

function leaveCoaching(){
  coachingKind='strength';rewriteSlot=null;lastRewriteSlot=null;
}
function bindCoachingBoundary(){
  const page=main.querySelector('.manuscript');
  function onOtherSection(event){
    if(event.target.closest('.question-paper,.audio-player,.judgment,.revision-section,#compare-context,.rubric-note,.score-reason'))returnToTranscript();
  }
  page.addEventListener('focusin',onOtherSection);
  page.addEventListener('click',onOtherSection,true);
  readerY=window.scrollY;
}
function onReaderScroll(){
  const y=window.scrollY,delta=y-readerY;readerY=y;
  if(!sample)return;
  if(rewriteSlot!==null&&delta){
    const zone=document.getElementById('zone').getBoundingClientRect(),middle=innerHeight*.48;
    if((delta>0&&zone.bottom<middle)||(delta<0&&zone.top>middle))returnToTranscript();
  }
  if(rewriteSlot===null)queueLines();
}
function shortQuote(value){
  const chars=Array.from(value.replace(/[，。！？；,;!?]+$/u,''));
  return chars.slice(0,13).join('')+(chars.length>13?'…':'');
}
function coachingGroups(report,slot){
  const byKind=Object.fromEntries(coachingKinds.map(([kind])=>[kind,report.findings.filter(f=>f.kind===kind)]));
  const label='V'+report.version;
  function cardHTML(f,i){
    const card=slot+'-'+i;
    const next=f.kind==='next';
    const evidence=f.refs.map((r,j)=>{
      const key=card+'-'+j;
      links.push({key,card,version:slot,kind:f.kind,...r});
      const description=(r.timing==='segment'?'听所在录音段':'听这句原话')+' '+time(r.start)+' 至 '+time(r.end)+'，'+r.quote;
      return `<button type="button" data-reference="${key}" title="${esc(description)}" aria-label="${esc(description)}">${icon('play')}<time>${time(r.start)}</time><span>${esc(shortQuote(r.quote))}</span></button>`;
    }).join('');
    const citations=f.clauses.map(n=>`<button type="button" class="cite-clause" data-cite-clause="${slot}-${n}">${label} 第 ${n} 条</button>`).join('');
    const related=next?['keep','fix'].map((key,k)=>{
      const group=byKind[k?'gap':'strength'];
      const names=f[key].map(n=>group[n-1].title);
      return names.length?`<div><dt>${k?'补足':'保留'}</dt><dd>${esc(names.join('、'))}</dd></div>`:'';
    }).join(''):'';
    const heading=esc(f.title),body=esc(f.text);
    const copy=next?`<div class="finding-copy"><strong>${heading}</strong><span>${body}</span></div>`:
      `<button type="button" class="finding-copy" data-finding="${card}" aria-label="${esc(f.title+'，听对应原话')}"><strong>${heading}</strong><span>${body}</span></button>`;
    const editLinks=next?f.edits.map((edit,j)=>`<button type="button" class="edit-jump" data-edit-jump="${card}-${j}" aria-label="${esc('在原文中查看「'+f.title+'」的改写，'+time(edit.source.start))}">${icon('arrow')} 看改写 <time>${time(edit.source.start)}</time></button>`).join(''):'';
    return `<div class="finding" id="finding-${card}" data-card="${card}">${copy}${related?'<dl class="coach-basis">'+related+'</dl>':''}
      ${next?'<div class="edit-jumps">'+editLinks+'</div>':''}
      <div class="source-label">${next?'改写处的原声':f.context?'相关原话 · 这一处还没说清':'对应原话'}</div>
      <div class="references evidence-links">${evidence}</div><div class="references clause-links">${citations}</div></div>`;
  }
  return coachingKinds.map(([kind,name])=>{
    const cards=report.findings.map((f,i)=>f.kind===kind?cardHTML(f,i):'').join('');
    const empty=kind==='strength'?'这份作答里，暂未找到有原话支持的优点。':kind==='gap'?'按本版细则，暂未发现明确欠缺。':'这份转写提供的信息太少，暂时无法示范改写。';
    const toggle=kind==='next'&&cards?`<button type="button" class="all-rewrites" data-show-rewrites="${slot}">查看 ${label} 全部改写</button>`:'';
    return `<section class="finding-group" data-kind="${kind}" aria-label="${esc(label+' '+name)}" hidden>
      <header class="group-heading"><span>${name} <small>${byKind[kind].length} ${kind==='next'?'步':'项'}</small></span>${toggle}</header>
      ${cards||'<p class="coach-empty">'+empty+'</p>'}</section>`;
  }).join('');
}
function bindCoachingActions(){
  const group=main.querySelector('.coaching-kinds');
  group.hidden=false;
  group.innerHTML=coachingKinds.map(([kind,label])=>`<button type="button" data-coaching-kind="${kind}" aria-pressed="false">${label}</button>`).join('');
  const buttons=[...group.children];
  buttons.forEach((btn,i)=>{
    btn.onclick=()=>selectCoachingKind(btn.dataset.coachingKind);
    btn.onkeydown=e=>{
      const j=tabDestination(e,i,buttons.length);
      if(j!==null){buttons[j].focus();selectCoachingKind(buttons[j].dataset.coachingKind);}
    };
  });
  main.querySelectorAll('[data-show-rewrites]').forEach(btn=>btn.onclick=()=>{
    showRewrites(Number(btn.dataset.showRewrites));
    const heading=document.getElementById('transcript-heading');
    heading.tabIndex=-1;reveal(heading,true);
  });
  main.querySelectorAll('[data-edit-jump]').forEach(btn=>btn.onclick=()=>{
    const [slot,step,edit]=btn.dataset.editJump.split('-').map(Number);
    showRewrites(slot,step,edit);
  });
  selectCoachingKind('strength');
}
function selectCoachingKind(kind){
  if(!workView)return;
  coachingKind=kind;
  main.querySelectorAll('[data-coaching-kind]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.coachingKind===kind)));
  main.querySelectorAll('.finding-group').forEach(group=>{group.hidden=group.dataset.kind!==kind;});
  if(activeEnd!==null){playRequest++;activeEnd=null;audio.pause();}
  returnToTranscript();
  clearSelection();
  if(kind==='next')showRewrites(compact.matches?visibleVersion:workView.reports.length-1);
  else {lastRewriteSlot=null;updateTranscriptCaption();}
  queueLines();
}
function updateTranscriptCaption(){
  const section=main.querySelector('.transcript-section');
  if(!section)return;
  const showing=rewriteSlot!==null;
  section.classList.toggle('showing-edits',showing);
  section.querySelector('h3').textContent=showing?'原话与改写 · V'+workView.reports[rewriteSlot].version:'考生原话';
  section.querySelector('.transcript-status').hidden=showing;
  const controls=section.querySelector('.rewrite-controls');
  controls.hidden=coachingKind!=='next'||!workView?.reports.some(report=>report.findings.some(f=>f.kind==='next'));
  controls.innerHTML=showing?'<span class="diff-key"><del>原话</del><ins>建议说法</ins></span><div class="rewrite-nav"><button type="button" data-original>只看原话</button><button type="button" data-back-step>回到建议 ↑</button></div>':'<button type="button" data-original>查看改写对照</button>';
  controls.querySelector('[data-original]').onclick=()=>{
    if(showing)returnToTranscript();
    else showRewrites(compact.matches?visibleVersion:(lastRewriteSlot??workView.reports.length-1));
    controls.querySelector('[data-original]').focus({preventScroll:true});
  };
  if(showing)controls.querySelector('[data-back-step]').onclick=()=>{
    const target=section.querySelector('.rewrite-focus')?.dataset.rewrite;
    const button=target?main.querySelector('[data-edit-jump="'+target+'"]'):main.querySelector('[data-show-rewrites="'+rewriteSlot+'"]');
    reveal(button,true);
  };
  for(const btn of main.querySelectorAll('[data-show-rewrites]'))btn.setAttribute('aria-pressed',String(showing&&Number(btn.dataset.showRewrites)===rewriteSlot));
  for(const row of section.querySelectorAll('[data-cue]')){
    if(showing)row.setAttribute('aria-label','听考生原声 '+time(sample.segments[Number(row.dataset.cue)].start));
    else row.removeAttribute('aria-label');
  }
}
function returnToTranscript(){
  if(rewriteSlot===null)return;
  rewriteSlot=null;clearSelection();
  updateTranscriptCaption();
}
function markChange(tag,value){
  const el=document.createElement(tag);el.textContent=value;return el;
}
function changedWords(source,edit){
  const original=Array.from(source),suggestion=Array.from(edit.text);
  const span=document.createElement('span');
  if(edit.mode==='after'){span.append(source,markChange('ins',edit.text));return span;}
  let left=0,right=0;
  const common=Math.min(original.length,suggestion.length);
  while(left<common&&original[left]===suggestion[left])left++;
  while(right<common-left&&original[original.length-1-right]===suggestion[suggestion.length-1-right])right++;
  const before=original.slice(left,original.length-right).join('');
  const after=suggestion.slice(left,suggestion.length-right).join('');
  span.append(original.slice(0,left).join(''));
  if(before)span.append(markChange('del',before));
  if(after)span.append(markChange('ins',after));
  span.append(original.slice(original.length-right).join(''));
  return span;
}
function showRewrites(slot,stepIndex=null,editIndex=null){
  const report=workView?.reports[slot];if(coachingKind!=='next'||!report)return;
  if(!report.findings.some(f=>f.kind==='next')){returnToTranscript();updateTranscriptCaption();return;}
  if(activeEnd!==null||!audio.paused){playRequest++;activeEnd=null;audio.pause();}
  clearSelection();rewriteSlot=slot;lastRewriteSlot=slot;
  const lines=new Map();
  report.findings.forEach((f,i)=>{
    if(f.kind!=='next')return;
    f.edits.forEach((e,j)=>{
      const line=e.source.line;
      if(!lines.has(line))lines.set(line,[]);
      lines.get(line).push({e,i,j});
    });
  });
  for(const [line,edits] of lines){
    const spoken=main.querySelector('.cue[data-line="'+line+'"] .spoken');
    if(!spoken)continue;
    const original=Array.from(sample.segments[line].text);
    const fragment=document.createDocumentFragment();
    let cursor=0;
    for(const {e,i,j} of edits.sort((a,b)=>a.e.source.left-b.e.source.left)){
      const {left,right,quote}=e.source;
      if(left<cursor||original.slice(left,right).join('')!==quote)continue;
      fragment.append(original.slice(cursor,left).join(''));
      const edit=changedWords(quote,e);
      edit.className='rewrite-piece';edit.dataset.rewrite=slot+'-'+i+'-'+j;
      if(i===stepIndex&&j===editIndex)edit.classList.add('rewrite-focus');
      fragment.append(edit);cursor=right;
    }
    fragment.append(original.slice(cursor).join(''));spoken.replaceChildren(fragment);
  }
  updateTranscriptCaption();queueLines();
  if(stepIndex!==null){
    const target=main.querySelector('.rewrite-focus');
    if(target){
      const pane=main.querySelector('.cues'),pos=target.getBoundingClientRect();
      pane.scrollTop+=pos.top-pane.getBoundingClientRect().top-Math.max(8,(pane.clientHeight-pos.height)/2);
      reveal(target);
    }
  }else{main.querySelector('.cues').scrollTop=0;}
}
