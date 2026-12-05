function renderSearch(main){
  const total=state.searchItems.length;
  const settled=state.searchItems.filter(i=>!i.doubtful||i.fixedType).length;
  const rem=total-settled;
  const pct=Math.round((settled/total)*100);
  const filtered=state.searchItems.filter(i=>{
    const curType=i.fixedType||i.type;
    const typeOk=state.searchFilter==='全部'||curType===state.searchFilter;
    const doubtOk=!state.onlyDoubtful||(i.doubtful&&!i.fixedType);
    return typeOk&&doubtOk;
  });

  const sources=['ChatGPT','Antigravity','DeepSeek Agent'];
  const dayLog=state.showLog?`<section class="batch-log" aria-label="每日整理记录"><h2>11 月 28 日 · 整理记录</h2><ol>
    <li><time>09:05</time><span>3 个搜题 Agent 共投递了 ${total} 道题。</span></li>
    <li><time>09:12</time><span>按第 2 版分类规则自动归类 ${state.searchItems.filter(i=>!i.doubtful).length} 道，转交人工判断 ${state.searchItems.filter(i=>i.doubtful).length} 道。</span></li>
    <li><time>当前</time><span>人工已核对 ${state.searchItems.filter(i=>i.fixedType).length} 道。${rem?'还有 '+rem+' 道等候确认。':'本批分类已完成。'}</span></li></ol></section>`:'';
  const rulesHtml=state.showRules?`
    <section class="panel-box" style="margin-bottom:14px">
      <div class="panel-bar"><span>分类规则 · 第 2 版</span><button type="button" class="stage-link" id="btnCloseRules" style="color:var(--ink-3)">收起</button></div>
      <div class="rubric-list">
        <div class="rubric-row"><span class="rubric-k">综合分析</span><span class="rubric-v">对社会现象、政策观点发表看法与对策，无具体现场身份指令。</span></div>
        <div class="rubric-row"><span class="rubric-k">应急应变</span><span class="rubric-v">突发状况、安全隐患或现场冲突，要求当场稳控并妥善处置。</span></div>
        <div class="rubric-row"><span class="rubric-k">计划组织</span><span class="rubric-v">筹备活动、调研、宣传或培训，考察方案设计与分众落地。</span></div>
        <div class="rubric-row"><span class="rubric-k">人际关系</span><span class="rubric-v">处理与同事、领导或群众之间的日常协作矛盾与误解。</span></div>
        <div class="rubric-row"><span class="rubric-k">特殊题型</span><span class="rubric-v">如题目要求演讲、串词等特殊作答形式，优先看它明确要求完成的任务。</span></div>
      </div>
    </section>
  `:'';

  main.innerHTML=`
    <div class="page-scroll">
      <div class="page-wrap">
        <div class="page-head">
          <div>
            <h1 class="page-title">搜题与定类</h1>
            <div class="page-sub">仅存疑题目需要一键改判，无需填写理由</div>
          </div>
          <div class="intake-actions">
          <button type="button" class="tool-btn" id="btnToggleLog" aria-expanded="${Boolean(state.showLog)}">整理记录</button>
          <button type="button" class="tool-btn ${state.showRules?'active':''}" id="btnToggleRules" aria-expanded="${state.showRules}">
            ${ICO.list}<span>分类规则</span>
          </button></div>
        </div>
        ${dayLog}
        <div class="batch-bar">
          <div>
            <div style="font-size:14px;font-weight:600">11 月 28 日 · 第 4 批搜题</div>
            <div style="font-size:12.5px;color:var(--ink-3);margin-top:2px">已定类 ${settled} / ${total} 题 · ${rem>0?`剩余 ${rem} 题存疑待判`:'本批存疑已全部改判'}</div>
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            <div class="prog-track" aria-hidden="true"><div class="prog-fill" style="width:${pct}%"></div></div>
            <span style="font:600 12px/1 var(--mono);color:var(--accent)">${pct}%</span>
          </div>
        </div>
        ${rulesHtml}
        <div class="filter-bar" role="group" aria-label="按题型筛选">
          ${['全部',...TYPES].map(t=>`<button type="button" class="f-chip ${state.searchFilter===t?'active':''}" data-stype="${t}">${t}</button>`).join('')}
          <button type="button" class="f-chip ${state.onlyDoubtful?'active':''}" id="btnOnlyDoubt" style="margin-left:auto">仅看存疑（${rem}）</button>
        </div>
        <div class="list-sheet">
          ${filtered.length?filtered.map(item=>{
            const curType=item.fixedType||item.type;
            const needJudge=item.doubtful&&!item.fixedType;
            return `
              <div class="list-row">
                <div class="list-row-top">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <span class="tag ${needJudge?'amber':item.fixedType?'cobalt':'ok'}">${needJudge?'存疑待判':item.fixedType?'已改判':'已定类'}</span>
                    <span class="tag">${esc(curType)}</span>
                    <span class="list-title">${esc(item.title)}</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:10px">
                    <span style="font-size:12px;color:var(--ink-3)">${sources[(Number(item.id.slice(1))-1)%sources.length]} · ${esc(item.batch)}</span>
                    ${item.fixedType?`<button type="button" class="stage-link" data-undo-s="${item.id}" style="color:var(--ink-3)">撤销改判</button>`:''}
                  </div>
                </div>
                ${needJudge?`
                  <p class="list-desc">${esc(item.hint)}</p>
                  <div class="reclass-bar">
                    <span class="reclass-label">直接改判为：</span>
                    ${TYPES.map(t=>`<button type="button" class="type-pick" data-fix="${item.id}" data-to="${t}">${t}</button>`).join('')}
                  </div>
                `:''}
              </div>
            `;
          }).join(''):`<div class="list-row"><p class="list-desc">当前筛选条件下没有题目。</p></div>`}
        </div>
      </div>
    </div>
  `;

  document.getElementById('btnToggleLog').onclick=()=>{state.showLog=!state.showLog;save();render();};
  document.getElementById('btnToggleRules').onclick=()=>{state.showRules=!state.showRules;save();render();};
  const bcr=document.getElementById('btnCloseRules');
  if(bcr)bcr.onclick=()=>{state.showRules=false;save();render();};
  document.querySelectorAll('[data-stype]').forEach(b=>b.onclick=()=>{state.searchFilter=b.dataset.stype;save();render();});
  document.getElementById('btnOnlyDoubt').onclick=()=>{state.onlyDoubtful=!state.onlyDoubtful;save();render();};
  document.querySelectorAll('[data-fix]').forEach(b=>b.onclick=()=>{
    const it=state.searchItems.find(x=>x.id===b.dataset.fix);
    if(it){it.fixedType=b.dataset.to;save();render();showToast(`已改判为「${b.dataset.to}」`);}
  });
  document.querySelectorAll('[data-undo-s]').forEach(b=>b.onclick=()=>{
    const it=state.searchItems.find(x=>x.id===b.dataset.undoS);
    if(it){it.fixedType='';save();render();showToast('已恢复为存疑待判');}
  });
}

/* Render App Question Bank */
function renderBank(main){
  const list=state.bank.filter(b=>state.bankFilter==='全部'||b.type===state.bankFilter);
  let active=list.find(b=>b.id===state.activeBankId)||list[0]||null;
  if(active)state.activeBankId=active.id;

  main.innerHTML=`
    <div class="page-scroll">
      <div class="page-wrap">
        <div class="page-head">
          <div>
            <h1 class="page-title">App 题库</h1>
            <div class="page-sub">查看终验通过的示例题与版本演进记录</div>
          </div>
        </div>
        <div class="filter-bar">
          ${['全部',...TYPES].map(t=>`<button type="button" class="f-chip ${state.bankFilter===t?'active':''}" data-btype="${t}">${t}</button>`).join('')}
        </div>
        <div class="master-detail">
          <div class="list-sheet">
            ${list.length?list.map(b=>`
              <button type="button" class="md-item ${active&&b.id===active.id?'active':''}" data-bid="${b.id}">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:5px">
                  <span class="tag">${esc(b.type)}</span>
                  <span class="tag ${b.badge.includes('终验')?'cobalt':'ok'}">${esc(b.badge)}</span>
                </div>
                <div class="list-title" style="font-size:14.5px">${esc(b.title)}</div>
                <div style="font-size:12px;color:var(--ink-3);margin-top:4px">${esc(b.version)}</div>
              </button>
            `).join(''):`<div class="list-row"><p class="list-desc">该题型暂无已入库示例题。</p></div>`}
          </div>
          <div class="md-detail">
            ${active?`
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
                <span class="tag">${esc(active.type)}</span>
                <span class="tag ok">${esc(active.version)}</span>
                <span class="tag cobalt">${esc(active.badge)}</span>
              </div>
              <h2 class="q-title" style="font-size:18px">${esc(active.title)}</h2>
              <div class="prompt-box">${esc(active.prompt)}</div>
              <div class="sec-label">现行点评要点</div>
              <p class="list-desc" style="margin-bottom:16px">${esc(active.rubricSummary)}</p>
              <div class="sec-label">版本记录（共 ${active.history.length} 版）</div>
              ${active.history.map(h=>`<div class="ver-item"><strong>${esc(h.ver)}</strong><div style="color:var(--ink-2);margin-top:3px">${esc(h.note)}</div></div>`).join('')}
            `:`<p class="list-desc">请选择左侧题目查看详情。</p>`}
          </div>
        </div>
      </div>
    </div>
  `;
  document.querySelectorAll('[data-btype]').forEach(b=>b.onclick=()=>{state.bankFilter=b.dataset.btype;save();render();});
  document.querySelectorAll('[data-bid]').forEach(b=>b.onclick=()=>{state.activeBankId=b.dataset.bid;save();render();});
}

/* Render Candidate Feedback */
function renderFeedback(main){
  const cats=['全部','点评反馈','功能建议'];
  const list=state.feedbacks.filter(f=>state.fbFilter==='全部'||f.cat===state.fbFilter);
  let active=list.find(f=>f.id===state.activeFbId)||list[0]||null;
  if(active)state.activeFbId=active.id;

  main.innerHTML=`
    <div class="page-scroll">
      <div class="page-wrap">
        <div class="page-head">
          <div>
            <h1 class="page-title">考生反馈</h1>
            <div class="page-sub">区分点评反馈与功能建议，点开查看考生原话</div>
          </div>
        </div>
        <div class="filter-bar">
          ${cats.map(c=>{
            const cnt=c==='全部'?state.feedbacks.length:state.feedbacks.filter(x=>x.cat===c).length;
            return `<button type="button" class="f-chip ${state.fbFilter===c?'active':''}" data-fcat="${c}">${c}（${cnt}）</button>`;
          }).join('')}
        </div>
        <div class="master-detail">
          <div class="list-sheet">
            ${list.map(f=>`
              <button type="button" class="md-item ${active&&f.id===active.id?'active':''}" data-fid="${f.id}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px">
                  <span class="tag ${f.cat==='点评反馈'?'cobalt':''}">${esc(f.cat)}</span>
                  <span style="font-size:11.5px;color:${f.read?'var(--ink-3)':'var(--accent)'}">${f.read?'已阅':'未读'} · ${esc(f.time)}</span>
                </div>
                <div class="list-title" style="font-size:14px">${esc(f.summary)}</div>
                <div style="font-size:12px;color:var(--ink-3);margin-top:4px">${esc(f.user)}${f.ref?' · '+esc(f.ref):''}</div>
              </button>
            `).join('')}
          </div>
          <div class="md-detail">
            ${active?`
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px">
                <div style="display:flex;align-items:center;gap:8px">
                  <span class="tag ${active.cat==='点评反馈'?'cobalt':''}">${esc(active.cat)}</span>
                  <span style="font-size:13px;color:var(--ink-2)">${esc(active.user)}</span>
                  <span style="font-size:12px;color:var(--ink-3)">${esc(active.time)}</span>
                </div>
                <button type="button" class="btn-ghost" id="btnToggleRead">${active.read?'标为未读':'标记已阅'}</button>
              </div>
              <h2 class="q-title" style="font-size:17px;margin-bottom:6px">${esc(active.summary)}</h2>
              ${active.ref?`<div style="font-size:13px;color:var(--ink-3);margin-bottom:8px">关联题目：${esc(active.ref)}</div>`:''}
              <div class="sec-label" style="margin-top:14px">考生原话</div>
              <div class="quote-box">「${esc(active.quote)}」</div>
              ${active.ref==='赏花节现场的争执'?`<button type="button" class="tool-btn" id="btnJumpQ1">${ICO.mic}<span>前往磨题查看该题</span></button>`:''}
            `:''}
          </div>
        </div>
      </div>
    </div>
  `;

  document.querySelectorAll('[data-fcat]').forEach(b=>b.onclick=()=>{state.fbFilter=b.dataset.fcat;save();render();});
  document.querySelectorAll('[data-fid]').forEach(b=>b.onclick=()=>{state.activeFbId=b.dataset.fid;save();render();});
  const btr=document.getElementById('btnToggleRead');
  if(btr&&active)btr.onclick=()=>{active.read=!active.read;save();render();};
  const bjq=document.getElementById('btnJumpQ1');
  if(bjq)bjq.onclick=()=>{navigate(questionLink('q1'));};
}


async function renderLiveBank(main){
  main.innerHTML='<div class="page-wrap"><h1 class="page-title">App 题库</h1><p role="status">正在读取手机端题库…</p></div>';
  try{
    const response=await fetch('../api/app/catalog',{cache:'no-store'});
    if(!response.ok) throw new Error();
    const {questions:rows}=await response.json();
    if(parseRoute().section!=='bank') return;
    main.innerHTML='<div class="page-wrap"><h1 class="page-title">App 题库</h1><p class="page-sub">和考生手机同步，共 '+rows.length+' 道题。</p><div class="list-sheet">'+rows.map(row=>
      '<a class="md-item" href="'+esc(questionLink(row.id))+'"><span class="tag">'+esc(row.category)+'</span> <strong>'+esc(row.number)+' · '+esc(row.title)+'</strong><div class="list-desc">'+esc(row.status)+' · V'+row.rubricVersion+'</div></a>'
    ).join('')+'</div></div>';
  }catch{
    if(parseRoute().section==='bank') main.innerHTML='<div class="page-wrap"><h1>App 题库</h1><p role="alert">暂时连不上题库。</p><button type="button">重试</button></div>';
    main.querySelector('button')?.addEventListener('click',()=>renderLiveBank(main));
  }
}
