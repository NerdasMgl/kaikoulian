let workView=null, flowTicket=0;
async function reviewCall(body){
  const response=await fetch(new URL('workflow', location.href),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(new Error(result.error||'本机工作台暂时无法读取，请重试。'),{status:response.status});
  return result;
}
function reviewRequest(q,a){
  return {question:q.id,candidate:a.candidate,baselineHash:q.baseline.hash,answerHash:a.hash};
}
function setProgress(q,n,approved,noted){
  const first=q.answers.findIndex(a=>a.hash===approved[0]);
  const verify=q.answers.findIndex(a=>!approved.includes(a.hash));
  const step=approved.length>=Math.min(2,q.answers.length)&&approved.length?'done':approved.length?'verify':'initial';
  state.progress[reviewKey(q)]={version:n,noted,step,first:Math.max(0,first),verify:verify>=0?verify:Math.max(0,first)};
}
async function syncCatalog(){
  try{
    const all=await reviewCall({op:'catalog'});
    if(fixture.online){
      const response=await fetch(new URL('incoming',location.href),{cache:'no-store'});
      if(response.ok) incomingQuestions=(await response.json()).questions;
    }
    for(const q of questions){
      if(all[q.id])setProgress(q,all[q.id].version,all[q.id].approved,all[q.id].noted);
    }
    save();nav();
    if(parseRoute().section==='review'&&document.getElementById('rows'))drawList(parseRoute().params);
  }catch{/* The question sheet offers a retry when its local service cannot be reached. */}
}
function reportStatus(text,retry){
  const box=document.getElementById('flow-status');
  if(!box)return;
  box.replaceChildren(document.createTextNode(text));
  if(retry){
    const button=document.createElement('button');
    button.className='secondary';button.type='button';button.textContent='重新载入';
    button.onclick=retry;box.append(' ',button);
  }
}
async function loadReview(version=null){
  const q=question,a=sample,ticket=++flowTicket;
  const selectable=main.querySelector('#pair-select');
  if(selectable){selectable.disabled=true;selectable.value=String(workView.selected);}
  reportStatus('正在读取细则和点评…');
  const waiting=setTimeout(()=>{
    if(ticket===flowTicket)reportStatus('正在准备'+(version===null?'本版':' V'+version)+'的逐句点评和改写，完成后会自动显示。');
  },2500);
  try{
    const data=await reviewCall({...reviewRequest(q,a),op:'view',version});
    if(ticket!==flowTicket)return;
    displayReview(data);
  }catch(error){
    if(ticket!==flowTicket)return;
    if(selectable)selectable.disabled=false;
    const placeholder=main.querySelector('.waiting-report h3');
    if(placeholder)placeholder.textContent='点评尚未载入';
    reportStatus(error.message,()=>loadReview(version));
  }finally{clearTimeout(waiting);}
}
function displayReview(data){
  if(data.question!==question.id||data.answer!==sample.hash||data.versions[0]?.hash!==question.baseline.hash||
     data.reports.some(r=>r.answerHash!==sample.hash||r.rubricHash!==data.versions[r.version]?.hash)){
    throw new Error('点评与当前作答或细则没有对上，请重新载入。');
  }
  if(workView){leaveOpinions();returnToTranscript();clearSelection();if(activeEnd!==null){audio.pause();activeEnd=null;}}
  document.getElementById('wires').replaceChildren();
  workView=data;links=[];revisionFocus=null;
  reportStatus('');
  const n=data.selected,latest=data.versions.length-1;
  if(n===latest){
    setProgress(question,n,data.approved,n>0||data.pending.length>0);save();nav();
  }
  const options=data.versions.map(v=>`<option value="${v.v}" ${v.v===n?'selected':''}>${v.v?'V'+(v.v-1)+' 与 V'+v.v:'V0 初评'}</option>`).join('');
  const context=document.getElementById('compare-context');
  context.innerHTML=latest?`<label>查看试评 <select id="pair-select">${options}</select></label>`:'<span>首次试评 · 使用本题 V0</span>';
  if(latest)document.getElementById('pair-select').onchange=e=>loadReview(Number(e.target.value));
  const zone=document.getElementById('zone'),transcript=zone.querySelector('.transcript-section');
  zone.querySelectorAll('.version').forEach(node=>node.remove());
  zone.classList.toggle('one-version',!n);
  data.reports.forEach((report,slot)=>{
    transcript.insertAdjacentHTML(slot?'afterend':'beforebegin',versionHTML(data.versions[report.version],report,slot));
  });
  const tabs=main.querySelector('.version-switch');
  tabs.hidden=!n;
  tabs.innerHTML=data.reports.map((r,i)=>`<button type="button" role="tab" id="version-tab-${i}" aria-controls="version-${i}" data-version="${i}">V${r.version} · ${r.version===0?'基础稿':i?'修订稿':'上一稿'}</button>`).join('');
  bindReportActions();setVersion(data.reports.length-1);
  document.getElementById('judge-context').textContent='考生 '+sample.candidate+' · V'+n+' 点评';
  document.getElementById('revision-context').textContent=n?'V'+(n-1)+' → V'+n:'本题从 V0 开始';
  renderJudgment();renderRevision();queueLines();
}
