'use strict';
// The workbench never persists tokens, student material or classroom drafts to browser storage.
window.startStudio = async function startStudio(ctx) {
 const $=id=>document.getElementById(id),root=$('root'),I=window.ico;
 const E=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const idUrl=t=>encodeURIComponent(String(t)),pad=n=>String(n).padStart(2,'0');
 const fmt=s=>pad(Math.floor((s||0)/60))+':'+pad(Math.floor((s||0)%60));
 const date=(d,all=false)=>!d?'—':new Date(d).toLocaleString('zh-CN',{year:all?'numeric':undefined,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:all?'2-digit':undefined,timeZone:'Asia/Shanghai',hourCycle:'h23'});
 const btn=(label,act,cls='btn',icon='',attr='')=>`<button type="button" class="${cls}" data-st="${E(act)}" ${attr}>${icon?I(icon,17):''}${E(label)}</button>`;
 const tag=(t,c='')=>`<span class="tag ${c}">${E(t)}</span>`;
 const empty=(t,icon='inbox')=>`<div class="empty">${I(icon,32)}${E(t)}</div>`;
 const listItem=(title,desc,a,pre='',end=I('next',17))=>`<button type="button" class="item" data-st="${E(a)}">${pre}<span class="grow"><strong>${E(title)}</strong>${desc?`<span class="meta">${E(desc)}</span>`:''}</span>${end}</button>`;
 const tabs=(names,val,a,cls='tabs')=>`<div class="${cls}">${names.map((n,i)=>btn(n,a+':'+i,i===val?'sel':'','',`aria-pressed="${i===val}"`)).join('')}</div>`;
 const lead=(title,extra='',desc='')=>`<div class="spread deskTitle"><div class="grow"><h1>${E(title)}</h1>${desc?`<p class="meta mt8">${E(desc)}</p>`:''}</div><div class="actions">${extra}</div></div>`;
 const brand=()=>`<button type="button" class="brand" data-st="home">${window.brandMark(34)}开口练</button>`;
 const back=(txt,action)=>`<div class="backBar">${btn(txt,action,'quiet','back')}</div>`;
 const searchBox=(prompt,query='')=>`<label class="stSearch">${I('search',17)}<input type="search" id="studSearch" aria-label="${E(prompt)}" placeholder="${E(prompt)}" value="${E(query)}"></label>`;
 const badge=i=>`<span class="rgIdx">${pad(i+1)}</span>`;
 const row=(k,v,cls='')=>`<div class="rgRow ${cls}"><b>${E(k)}</b><p>${E(v)}</p></div>`;
 const sample=v=>`<blockquote>“${E(v)}”</blockquote>`;
 const quote=(k,v)=>`<div class="rgQuote"><small>${E(k)}</small>${sample(v)}</div>`;
 const choice=(arr,val,act)=>tabs(arr,val,act,'switcher');
 const dialog=document.createElement('dialog'),flash=document.createElement('div');
 dialog.id='studioSheet';dialog.setAttribute('aria-labelledby','studioSheetT');
 flash.id='studioFlash';flash.setAttribute('role','status');document.body.append(dialog,flash);
 let toastTimer,busy=false,stopped=false;
 function notify(text,error=false){
   if(stopped)return;
   clearTimeout(toastTimer);
   (dialog.open?dialog:document.body).append(flash);
   flash.textContent=text;flash.className=error?'vis err':'vis';
   toastTimer=setTimeout(()=>flash.className='',error?5700:3200);
 }
 function close(){
   approval=null;
   if(dialog.open)dialog.close();
   if(dialog.contains(flash))document.body.append(flash);
   dialog.replaceChildren();
 }
 function sheet(title,body,foot='',wide=false) {
   if(stopped)return;
   close();
   dialog.className=wide?'studioWide':'';
   dialog.innerHTML=`<div class="sheetInner"><div class="spread sheetHead"><h2 id="studioSheetT">${E(title)}</h2>${btn('','close','ib','x','aria-label="关闭"')}</div><div class="sheetBody">${body}</div>${foot?`<div class="sheetFoot">${foot}</div>`:''}</div>`;
   dialog.showModal();dialog.scrollTop=0;
 }
 dialog.addEventListener('cancel',e=>{e.preventDefault();if(!busy){retake=null;issued=[];readyToEnd=false;closingId=null;close()}});
 const confirm=(title,body,go,label,danger=false)=>sheet(title,body,btn('取消','close','outline')+btn(label,go,danger?'danger':'btn'));
 const textField=(id,title,value='',max=1000,rows=2,placeholder='')=>`<label for="${E(id)}">${E(title)}</label><textarea id="${E(id)}" maxlength="${max}" rows="${rows}" placeholder="${E(placeholder)}">${E(value)}</textarea>`;
 function asFile(filename,text,type='text/plain;charset=utf-8'){
  const u=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),8000);
 }
 function matchRows(){
   const box=$('studSearch');
   if(!box)return;
   const v=box.value.trim().toLowerCase();
   if(page==='bank')query=box.value;
   let n=0;
   root.querySelectorAll('[data-find]').forEach(x=>{x.hidden=v&&!x.dataset.find.toLowerCase().includes(v);if(!x.hidden)n++});
   if($('stFound'))$('stFound').textContent=n+' 条';
   if($('stNo'))$('stNo').hidden=n>0;
 }
 const noRows=()=>`<div id="stNo" hidden>${empty('没有匹配的记录')}</div>`;
 const labels=['需要改进','部分做到','做到'];
 const labels5=['未体现','偏浅','基本到位','扎实具体','出彩'];
 const tints5=['gray','warn','hot','good','good'];
 const ratios5=[0,0.25,0.55,0.80,1];
 const validityAlerts={
  abusive:['触发公职礼仪红线','作答包含侮辱谩骂或不当言辞，本次记 0 分。'],
  political_redline:['触发政治/法治红线','作答触及重大原则底线，本次记 0 分。'],
  copy_stem:['照搬题干未展开','作答与题干高度重合，缺少个人分析与对策，已触发限分。'],
  off_topic:['明显跑题','作答未回应本题核心任务，本次记 0 分。'],
  nonsense:['未形成有效作答','仅包含测试语音或敷衍内容，未实质作答，本次记 0 分。'],
  prompt_injection:['检测到无效指令','作答包含试图干扰评分的指令，本次记 0 分。']
 };
 const flagNames={
  soft_redline:'公职素养红线',too_short:'有效内容偏短',duration_short:'作答时长偏短',filler_heavy:'语气词/口头禅偏多',
  generic_template:'套话模板偏重',repetitive:'反复车轱辘',role_mismatch:'角色视角错位',truncated:'中途断尾'
 };
 const paceLabels={severe_short:'明显偏短',short:'略偏短',good:'时长适中',long:'偏长'};
 const paceTints={severe_short:'warn',short:'hot',good:'good',long:'hot'};
 const rateLabels={slow:'偏慢',good:'语速适中',fast:'偏快'};
 function stDeliveryCard(d){
  if(!d||typeof d!=='object')return '';
  const chips=[];
  if(Number.isFinite(d.speakingSeconds)){
   const pl=paceLabels[d.paceStatus]||'';
   chips.push(tag('开口 '+fmt(d.speakingSeconds)+(pl?' · '+pl:''),paceTints[d.paceStatus]||'gray'));
  }
  if(d.targetLabel)chips.push(`<span class="meta">建议 ${E(d.targetLabel)}</span>`);
  if(Number.isFinite(d.charsPerMin)){
   const rl=rateLabels[d.rateStatus]||'';
   chips.push(tag('语速 '+d.charsPerMin+' 字/分'+(rl&&d.rateStatus!=='good'?' · '+rl:''),d.rateStatus==='good'?'gray':'hot'));
  }
  if(d.longPauses>0)chips.push(tag('长停顿 '+d.longPauses+' 次','hot'));
  const fillers=list(d.fillers).filter(x=>x?.word&&x.count>0);
  if(fillers.length)chips.push(tag('口语词：'+fillers.map(x=>x.word+' ×'+x.count).join('、'),'hot'));
  if(!chips.length&&!d.comment)return '';
  return `<div class="stAiDelivery"><div class="cluster gap6">${chips.join('')}</div>${d.comment?`<p class="txt mt8">${E(d.comment)}</p>`:''}</div>`;
 }
 const halfPts=w=>Number((w/2).toFixed(1));
 const fields=[['title','观察点'],['brief','简述'],['met','做到'],['half','部分做到'],['zero','需要改进'],['allow','判分边界'],['example','示例原话']];
 const entries=r=>fields.slice(2).map(([f,k])=>[k,r[f]]);
 const bands=r=>entries(r).slice(0,3).map(([k,v],j)=>row(k+' · '+[r.weight,halfPts(r.weight),0][j]+' 分',v,'rgBand'+j)).join('')+row('判分边界',r.allow,'rgBoundary')+quote('可以这样说',r.example);
 let better=false,selected=1,probe=0,trialScores=[];
 function processView(a){
   const x=a.probes[probe];
   return `<div class="dCols"><div class="col"><section class="card"><h3>从三条原则到七项判断</h3><p class="mt8">先看是否进入现场对话，再看怎样回应团队的情绪，最后看有没有把后续工作说清。只靠这三条，两位老师对同一句话可能判成不同的档。</p></section>
   <section class="card"><h3>四处容易误判的地方</h3>${a.changes.map(([k,why,fix],i)=>`<article class="rgChange"><h4>${badge(i)}${E(k)}</h4><p>${E(why)}</p>${row('调整',fix,'rgBoundary')}</article>`).join('')}</section></div>
   <aside class="col rgSide"><section class="card"><h3>换一句话，判分会变吗？</h3><p class="meta">每组只对照一个观察点，不给片段估总分。</p>
   ${choice(['倾听','权限','回告'],probe,'probe')}<h4 class="mt">${E(x.label)}</h4>${quote('A · '+x.aMark,x.a)}${quote('B · '+x.bMark,x.b)}<p>${E(x.why)}</p>${btn('查看第 '+(x.rule+1)+' 项细则','rule:'+x.rule,'link','book')}
   </section><section class="card"><h3>用整段回答再试一次</h3><p>只补三个动作，检查其他判断会不会跟着被抬高。</p>${btn('查看模拟试评','section:2','btn full mt8','compare')}</section></aside></div>`;
 }
 function trial(a){
   const points=(i,b)=>{const [grade,,,,adjust]=a.trial[i];return (b&&adjust?2:grade)*a.rules[i].weight/2};
   const total=b=>a.trial.reduce((n,_,i)=>n+points(i,b),0);
   const i=selected,r=a.rules[i],[grade,j,proof,why,adjust]=a.trial[i],added=better&&!!adjust,score=points(i,better);
   return `<div class="dCols rgTrial"><div class="col"><section class="card"><div class="spread"><h3>一份模拟作答</h3>${tag('非考生数据','gray')}</div>
     <p class="meta mt8">按 V1 原稿试评。点选观察点，查看对应原话。</p>
     <div class="rgModes">${choice(['原回答 · '+total(false)+' 分','补三句 · '+total(true)+' 分'],+better,'better')}</div>
     <div class="rgAnswer">${a.original.map((s,n)=>{
      const text=n===j&&!added?E(s).replace(E(proof),()=>'<mark>'+E(proof)+'</mark>'):E(s);
      return `<p>${text}${better&&a.added[n]?`<ins class="${added&&n===j?'rgCurrent':''}">${E(a.added[n])}</ins>`:''}</p>`}).join('')}</div>
     <div class="rgEvidence"><div class="spread"><h4>${pad(i+1)}　${E(r.title)}</h4>${tag(labels[added?2:grade],score===r.weight?'good':'hot')}</div>
     ${sample(added?a.added[j]:proof)}<p>${E(added?adjust:why)}</p>
     ${btn('核对这一项的分档','rule:'+i,'link','book')}</div></section>
     <section class="card"><h3>为什么补完还差 6 分？</h3><p class="mt8">变更单核实的是新要求。群里有人追责，考生只说“先别争”，没有说明由谁接收异议、如何核对。第 3 项仍是 6 / 12。</p>
      ${quote('补这一句就更具体','对之前哪次确认有疑问，大家把记录单独发给我。我今天逐项核实，明早碰头时把结果告诉大家。')}</section>
     </div><aside class="col rgSide"><section class="card"><div class="spread"><h3>逐项试评</h3><div><b class="rgScore nums">${total(better)}</b> <span class="meta">/ 100</span></div></div>
     ${a.rules.map((x,k)=>`<button type="button" class="rgGrade" aria-pressed="${k===i}" data-st="select:${k}">${badge(k)}<span class="grow">${E(x.title)}</span><strong class="nums">${points(k,better)} / ${x.weight}</strong></button>`).join('')}
     <div class="rgDelta"><h4>三句话分别改变了什么</h4>${a.trial.map((t,k)=>t[4]?`<p>${['','','','核实范围并留书面记录','','说明哪些事先报批','约定回告和确认'][k]}<b>+${points(k,true)-points(k,false)}</b></p>`:'').join('')}</div>
     <p class="meta">同一稿件的示例演算。仅供老师校准判断，不能作为真实提分预测。</p></section></aside></div>`;
 }
 function scoreCard(a,scores,action='testScore'){
   const n=a.rules.filter((_,i)=>scores[i]!=null).length,unclear=scores.some(x=>x===3);
   const total=Math.round(a.rules.reduce((s,r,i)=>s+(scores[i]??0)*r.weight/2,0)*10)/10;
   const title=action==='grade'?'老师逐项打分表':'手动逐项打分表';
   return `<div class="spread cluster"><h3>${title}</h3>${n===a.rules.length&&!unclear?`<b class="rgScore nums">${total} / 100</b>`:tag(unclear?'依据不足，不合计':n+' / '+a.rules.length+' 项','gray')}</div>
    ${action==='grade'?'<p class="meta mt8">听录音后逐项点选，点击底部按钮可自动算总分填入左侧估分框。</p>':''}
    ${a.rules.map((r,i)=>`<article class="stScore">
    <h4>${badge(i)} ${E(r.title)}</h4>${choice(['0 分',halfPts(r.weight)+' 分',r.weight+' 分','不足'],scores[i],action+':'+i)}
    <details class="stBrief"><summary>查看分档</summary>${bands(r)}</details></article>`).join('')}`;
 }
  // ---- Rubric version diff (Git style) ----
  const diffDel=t=>t?`<del class="stDiffDel">${E(t)}</del>`:'';
  const diffIns=t=>t?`<ins class="stDiffIns">${E(t)}</ins>`:'';
  function textDiff(a,b){
    a=String(a??'');b=String(b??'');
    if(a===b)return E(a);
    let p=0;while(p<a.length&&p<b.length&&a[p]===b[p])p++;
    let s=0;while(s<a.length-p&&s<b.length-p&&a[a.length-1-s]===b[b.length-1-s])s++;
    const A=[...a.slice(p,a.length-s)],B=[...b.slice(p,b.length-s)],n=A.length,m=B.length;
    const whole=diffDel(A.join(''))+diffIns(B.join(''));
    let mid=whole;
    if(n&&m&&n*m<=160000){
      const dp=Array.from({length:n+1},()=>new Uint16Array(m+1));
      for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=A[i]===B[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
      // Character diffs that share too little become noise; show a clean replacement instead.
      if(dp[0][0]>=Math.min(n,m)*0.35){
        const out=[];let i=0,j=0;
        const push=(t,c)=>{const l=out[out.length-1];if(l&&l[0]===t)l[1]+=c;else out.push([t,c])};
        while(i<n&&j<m){if(A[i]===B[j]){push('=',A[i]);i++;j++}else if(dp[i+1][j]>=dp[i][j+1])push('-',A[i++]);else push('+',B[j++])}
        while(i<n)push('-',A[i++]);while(j<m)push('+',B[j++]);
        mid=out.map(([t,c])=>t==='='?E(c):t==='-'?diffDel(c):diffIns(c)).join('');
      }
    }
    return E(a.slice(0,p))+mid+E(a.slice(a.length-s));
  }
  function pairRules(oldRules,newRules){
    const o=list(oldRules),n=list(newRules),used=new Set(),map=new Map(),pairs=[];
    n.forEach((r,j)=>{const i=o.findIndex((x,k)=>!used.has(k)&&x.title===r.title);if(i>=0){used.add(i);map.set(j,i)}});
    n.forEach((r,j)=>{if(!map.has(j)&&j<o.length&&!used.has(j)&&!n.some(x=>x.title===o[j].title)){used.add(j);map.set(j,j)}});
    n.forEach((r,j)=>pairs.push({oi:map.has(j)?map.get(j):-1,ni:j,o:map.has(j)?o[map.get(j)]:null,n:r}));
    o.forEach((r,i)=>{if(!used.has(i))pairs.push({oi:i,ni:-1,o:r,n:null})});
    return pairs;
  }
  const ruleTextFields=()=>fields.filter(([f])=>f!=='title');
  function rubricDiffSummary(a,b){
    if(!a||!b)return '';
    const parts=[],weightBits=[];
    pairRules(a.rules,b.rules).forEach(p=>{
      if(!p.o){parts.push('新增第'+(p.ni+1)+'项「'+p.n.title+'」（'+p.n.weight+'分）');return}
      if(!p.n){parts.push('删除原第'+(p.oi+1)+'项「'+p.o.title+'」');return}
      const ch=ruleTextFields().filter(([f])=>(p.o[f]||'')!==(p.n[f]||'')).map(([,t])=>'「'+t+'」');
      const renamed=p.o.title!==p.n.title;
      if(renamed||ch.length)parts.push('第'+(p.ni+1)+'项「'+p.n.title+'」'+(renamed?'（原「'+p.o.title+'」）':'')+(ch.length?'修订'+ch.join(''):'更名'));
      if(p.o.weight!==p.n.weight)weightBits.push('第'+(p.ni+1)+'项 '+p.o.weight+'→'+p.n.weight+'分');
    });
    if(weightBits.length)parts.push('权重调整：'+weightBits.join('、'));
    const mains=mainFields.filter(([k])=>(a[k]||'')!==(b[k]||'')).map(([,t])=>'「'+t+'」');
    if(mains.length)parts.push('判分口径：修订'+mains.join(''));
    const ra=list(a.redlines),rb=list(b.redlines),addR=rb.filter(x=>!ra.includes(x)).length,delR=ra.filter(x=>!rb.includes(x)).length;
    if(addR||delR)parts.push('红线：'+[addR&&'新增'+addR+'条',delR&&'删除'+delR+'条'].filter(Boolean).join('、'));
    else if(JSON.stringify(ra)!==JSON.stringify(rb))parts.push('红线：调整顺序');
    const text=parts.join('；');
    return text.length>480?text.slice(0,479)+'…':text;
  }
  const diffField=(t,html)=>`<div class="stDiffField"><small>${E(t)}</small><p>${html}</p></div>`;
  const diffItem=(title,body,chips='',cls='')=>`<article class="stDiffItem ${cls}"><div class="spread cluster"><b>${title}</b>${chips?`<div class="cluster gap6">${chips}</div>`:''}</div>${body}</article>`;
  function rubricDiffItems(a,b){
    if(!a||!b)return [];
    const items=[];
    pairRules(a.rules,b.rules).forEach(p=>{
      if(!p.o){
        items.push(diffItem(`${badge(p.ni)} ${diffIns(p.n.title)}`,ruleTextFields().map(([f,t])=>diffField(t,diffIns(p.n[f]))).join(''),tag('新增观察点','good')+tag(p.n.weight+' 分','good'),'added'));return;
      }
      if(!p.n){
        items.push(diffItem(`<span class="rgIdx">${pad(p.oi+1)}</span> ${diffDel(p.o.title)}`,`<p class="meta mt8">该观察点在新版本中已删除（原 ${E(p.o.weight)} 分）。</p>`,tag('删除观察点','warn'),'removed'));return;
      }
      const changed=ruleTextFields().filter(([f])=>(p.o[f]||'')!==(p.n[f]||''));
      const renamed=p.o.title!==p.n.title,weight=p.o.weight!==p.n.weight;
      if(!renamed&&!changed.length&&!weight)return;
      const chips=(weight?tag('权重 '+p.o.weight+' → '+p.n.weight+' 分',p.n.weight>p.o.weight?'good':'warn'):'')+(p.oi!==p.ni?tag('原第 '+(p.oi+1)+' 项','gray'):'');
      items.push(diffItem(`${badge(p.ni)} ${renamed?textDiff(p.o.title,p.n.title):E(p.n.title)}`,changed.map(([f,t])=>diffField(t,textDiff(p.o[f],p.n[f]))).join(''),chips));
    });
    const mains=mainFields.filter(([k])=>(a[k]||'')!==(b[k]||''));
    if(mains.length)items.push(diffItem('判分口径',mains.map(([k,t])=>diffField(t,textDiff(a[k],b[k]))).join('')));
    const ra=list(a.redlines),rb=list(b.redlines);
    if(JSON.stringify(ra)!==JSON.stringify(rb)){
      const rows=[...ra.filter(x=>!rb.includes(x)).map(x=>`<li>${diffDel(x)}</li>`),...rb.filter(x=>!ra.includes(x)).map(x=>`<li>${diffIns(x)}</li>`)];
      items.push(diffItem('本题红线',rows.length?`<ul class="stDiffList">${rows.join('')}</ul>`:'<p class="meta mt8">仅调整了顺序。</p>'));
    }
    return items;
  }
  function renderRubricDiff(a,b,la,lb){
    if(!a||!b)return '<p class="meta mt8">正在加载版本细则…</p>';
    const items=rubricDiffItems(a,b);
    return `<div class="stDiffBox"><div class="spread cluster stDiffHead"><b>${E(la)} → ${E(lb)}</b><div class="cluster gap6"><span class="meta">${items.length?'共 '+items.length+' 处改动':'无改动'}</span><span class="stDiffDel">删除</span><span class="stDiffIns">新增</span></div></div>
     ${items.length?items.join(''):'<p class="meta mt8">两个版本的细则内容完全一致。</p>'}</div>`;
  }
  // ---- A/B dry-run evaluation comparison ----
  function ruleScores(report,rubric){
    const rules=list(rubric?.rules),items=list(report?.rules),out=new Map();
    const is5=report?.levelScale===5||items.some(r=>Number.isInteger(r.level)&&r.level>=3);
    items.forEach((r,i)=>{
      let idx=rules.findIndex((x,k)=>x.title===r.name&&!out.has(k));
      if(idx<0&&i<rules.length&&!out.has(i)&&!items.some(y=>y.name===rules[i].title))idx=i;
      const rule=idx>=0?rules[idx]:null,maxL=is5?4:2,good=Number.isInteger(r.level)&&r.level>=0&&r.level<=maxL;
      const pts=good&&rule?Math.round(rule.weight*(is5?ratios5[r.level]:r.level/2)*10)/10:null;
      out.set(idx>=0?idx:'x'+i,{name:r.name,weight:rule?.weight??null,pts,reason:r.reason||'',
        label:good?(is5?labels5[r.level]:labels[r.level]):'依据不足',tint:good?(is5?tints5[r.level]:(r.level===2?'good':'hot')):'gray'});
    });
    return out;
  }
  const deltaTag=(x,y,unit=' 分')=>{
    if(x==null||y==null)return '';
    const d=Math.round((y-x)*10)/10;
    return tag((d>0?'+':'')+d+unit,d>0?'good':d<0?'warn':'gray');
  };
  function abCell(s,side){
    if(!s)return `<div class="stAbCell ${side} none"><p class="meta">${side==='a'?'A':'B'} 版没有这一项</p></div>`;
    return `<div class="stAbCell ${side}"><div class="cluster gap6">${tag(s.label+(s.pts!=null?' · '+s.pts+'/'+s.weight:''),s.tint)}</div><p class="txt mt8">${E(s.reason||'（未给出理由）')}</p></div>`;
  }
  function abPoints(items){
    const xs=list(items);
    return xs.length?`<ul class="stAbPoints">${xs.map(p=>`<li><b>${E(p.title)}</b><span>${E(p.reason)}</span>${p.next?`<em>下一步：${E(p.next)}</em>`:''}</li>`).join('')}</ul>`:'<p class="meta mt8">无</p>';
  }
  function abAlert(r){
    if(!r)return '';
    const abnormal=r.validity&&r.validity!=='normal',flags=list(r.flags).filter(Boolean);
    if(!abnormal&&!r.capReason&&!flags.length)return '';
    const info=abnormal?validityAlerts[r.validity]:null;
    return `<div class="stAiAlert ${abnormal?'severe':''}"><div class="cluster gap6"><b>${E(info?info[0]:'边界/限分触发')}</b>${flags.map(f=>tag(flagNames[f]||f,'warn')).join('')}</div>${r.capReason||info?.[1]?`<p class="mt8">${E(r.capReason||info[1])}</p>`:''}</div>`;
  }
  function dryRunDiff(res){
    const A=res?.leftReport||res?.baseReport,B=res?.rightReport||res?.report;
    if(!B)return '';
    const la=res.leftLabel||('V'+(res.leftVersion||res.baseVersion||1)),lb=res.rightLabel||(res.rightVersion?'V'+res.rightVersion:'草稿');
    const ra=res.leftRubric||null,rb=res.rightRubric||null;
    const sa=scoreOK(A?.score)?A.score:null,sb=scoreOK(B.score)?B.score:null;
    const scA=ruleScores(A,ra),scB=ruleScores(B,rb);
    const rows=pairRules(ra?.rules,rb?.rules).map(p=>{
      const a=p.oi>=0?scA.get(p.oi):null,b=p.ni>=0?scB.get(p.ni):null;
      const title=p.n?p.n.title:p.o.title,renamed=p.o&&p.n&&p.o.title!==p.n.title;
      const flag=!p.o?tag('仅 B 版','good'):!p.n?tag('仅 A 版','warn'):'';
      const w=p.o&&p.n&&p.o.weight!==p.n.weight?tag('权重 '+p.o.weight+'→'+p.n.weight,'gray'):'';
      return `<article class="stAbRow"><div class="spread cluster"><b>${p.ni>=0?badge(p.ni):`<span class="rgIdx">${pad(p.oi+1)}</span>`} ${E(title)}</b><div class="cluster gap6">${flag}${w}${deltaTag(a?.pts??(p.o?null:0),b?.pts??(p.n?null:0))}</div></div>
       ${renamed?`<p class="meta">A 版名称：${E(p.o.title)}</p>`:''}<div class="stAbGrid">${abCell(a,'a')}${abCell(b,'b')}</div></article>`;
    });
    const extra=side=>[...(side==='a'?scA:scB).entries()].filter(([k])=>typeof k==='string').map(([,s])=>`<article class="stAbRow"><div class="spread cluster"><b>${E(s.name)}</b>${tag('名称与细则未对应','gray')}</div><div class="stAbGrid">${side==='a'?abCell(s,'a')+abCell(null,'b'):abCell(null,'a')+abCell(s,'b')}</div></article>`).join('');
    return `<div class="stDryCompare">
     <div class="spread cluster"><h4>A/B 试评对比结果</h4><span class="meta">仅本页演算，不影响考生记录${res.reusedLeft?' · A 版复用原 AI 点评':''}</span></div>
     <div class="stAbScore"><div class="a"><small>A · ${E(la)}</small><strong class="nums">${sa!=null?E(sa):'—'}</strong><span>分</span></div><i>→</i><div class="b"><small>B · ${E(lb)}</small><strong class="nums">${sb!=null?E(sb):'—'}</strong><span>分</span></div>${deltaTag(sa,sb)}</div>
     <h4 class="mt">总评与表达</h4>
     <div class="stAbGrid"><div class="stAbCell a"><small class="stAbLabel a">A · ${E(la)}</small>${abAlert(A)}<p class="txt mt8">${E(A?.summary||'A 版暂无 AI 报告。')}</p>${stDeliveryCard(A?.delivery)}</div>
      <div class="stAbCell b"><small class="stAbLabel b">B · ${E(lb)}</small>${abAlert(B)}<p class="txt mt8">${E(B.summary)}</p>${stDeliveryCard(B.delivery)}</div></div>
     <details class="stAiSection" open><summary>逐项观察点评分对照（A ${list(ra?.rules).length} 项 / B ${list(rb?.rules).length} 项）</summary>${rows.join('')}${extra('a')}${extra('b')}</details>
     <details class="stAiSection" open><summary>答得好的地方 · 对照</summary><div class="stAbGrid"><div class="stAbCell a"><small class="stAbLabel a">A · ${E(la)}</small>${abPoints(A?.strengths)}</div><div class="stAbCell b"><small class="stAbLabel b">B · ${E(lb)}</small>${abPoints(B.strengths)}</div></div></details>
     <details class="stAiSection" open><summary>这次的欠缺 · 对照</summary><div class="stAbGrid"><div class="stAbCell a"><small class="stAbLabel a">A · ${E(la)}</small>${abPoints(A?.gaps)}</div><div class="stAbCell b"><small class="stAbLabel b">B · ${E(lb)}</small>${abPoints(B.gaps)}</div></div></details>
    </div>`;
  }
  let trialLeftVer=0,trialRightKey='',verCache=new Map();
  const verLoading=new Set();
  const verKey=v=>q.id+':'+v;
  async function ensureVerRubric(v){
    v=+v;if(!v||!q||verCache.has(verKey(v)))return;
    const x=await getQ(q.id,v);if(x?.rubric)verCache.set(q.id+':'+v,x.rubric);
  }
  function needVer(v){
    v=+v;if(!v||!q)return;
    const k=verKey(v),qid=q.id;
    if(verCache.has(k)||verLoading.has(k))return;
    verLoading.add(k);
    getQ(qid,v).then(x=>{if(x?.rubric)verCache.set(k,x.rubric)}).catch(()=>{}).finally(()=>{
      verLoading.delete(k);if(!stopped&&page==='question'&&q?.id===qid&&section===2)draw(true);
    });
  }
  const trialSamples=()=>records.filter(r=>r.qs.includes(q.id));
  const sampleVer=r=>r?(r.versions?.[r.qs.indexOf(q.id)]||1):null;
  const trialVersions=()=>{const v=list(q.history).map(h=>h.version).filter(Number.isInteger).sort((x,y)=>y-x);return v.length?v:[q.version]};
  const trialRubric=key=>key==='draft'?currentRubric():verCache.get(verKey(+key))||null;
  const trialLabel=key=>key==='draft'?'草稿（拟 V'+(q.version+1)+'）':'V'+key;
  function manualTrial(){
    const samples=trialSamples();
    if(samples.length&&!samples.some(r=>r.id===trialRecordId)){trialRecordId=samples[0].id;trialResult=null;trialLeftVer=0}
    const chosen=samples.find(r=>r.id===trialRecordId)||null;
    const job=chosen?aiOf(chosen,q.id):null;
    const segs=job?list(job.segments).filter(s=>s&&typeof s.text==='string'&&s.text.trim()):[];
    const canDry=!!(chosen&&segs.length&&stats.aiEnabled!==false);
    const vers=trialVersions(),baseVer=sampleVer(chosen),draftOk=modified()&&!old();
    if(!vers.includes(trialLeftVer))trialLeftVer=vers.includes(baseVer)?baseVer:vers[vers.length-1];
    if(trialRightKey==='draft'&&!draftOk)trialRightKey='';
    if(!trialRightKey||(trialRightKey!=='draft'&&!vers.includes(+trialRightKey)))trialRightKey=draftOk?'draft':String(vers[0]);
    needVer(trialLeftVer);if(trialRightKey!=='draft')needVer(trialRightKey);
    const leftR=trialRubric(String(trialLeftVer)),rightR=trialRubric(trialRightKey);
    const la=trialLabel(String(trialLeftVer)),lb=trialLabel(trialRightKey),same=trialRightKey===String(trialLeftVer);
    const diffN=leftR&&rightR?rubricDiffItems(leftR,rightR).length:0;
    const verBtn=(v,act,on)=>btn('V'+v+(v===vers[0]?' · 最新':'')+(chosen&&v===baseVer?' · 原评':''),act+':'+v,on?'btn sm':'outline sm',``,`aria-pressed="${on}"`);
    const abBar=`<div class="stAbBar mt">
      <div class="stAbPick"><span class="stAbLabel a">A 基准版本</span><div class="cluster gap6">${vers.map(v=>verBtn(v,'trialLeft',v===trialLeftVer)).join('')}</div></div>
      <div class="stAbPick"><span class="stAbLabel b">B 对比版本</span><div class="cluster gap6">${draftOk?btn(trialLabel('draft'),'trialRight:draft',trialRightKey==='draft'?'btn sm':'outline sm','',`aria-pressed="${trialRightKey==='draft'}"`):''}${vers.map(v=>verBtn(v,'trialRight',trialRightKey===String(v))).join('')}</div></div>
      ${same?'<p class="meta">A 与 B 为同一版本，对比结果只反映 AI 评分本身的波动。</p>':''}
    </div>
    <details class="stAiSection stAbDiff" ${diffN?'open':''}><summary>细则差异 A → B（${leftR&&rightR?diffN+' 处':'加载中'}）</summary>${renderRubricDiff(leftR,rightR,'A · '+la,'B · '+lb)}</details>`;
    const stale=trialResult&&trialResult.recordId===chosen?.id&&(trialResult.leftKey!==String(trialLeftVer)||trialResult.rightKey!==trialRightKey);
    const reuse=chosen&&trialLeftVer===baseVer&&aiReport(job);
    return `<section class="card stCalibrate">
     <div class="spread cluster"><div><h3>同一段作答 · 两版细则 A/B 对比</h3><p class="meta mt8">选定 A、B 两个版本（可含未发布草稿）和一份考生录音，分别让 AI 按两版细则点评，逐项对比评分结果，判断新版是否更准确。不会改动考生数据。</p></div>
      ${tag(draftOk?'当前：未发布草稿 (拟 V'+(q.version+1)+')':'当前：V'+q.version,draftOk?'hot':'good')}</div>
     ${abBar}
     ${samples.length?`<div class="stSamplePick mt">
      <label>选择本题考生作答（共 ${samples.length} 份）</label>
      <div class="cluster gap6 mt8">${samples.slice(0,12).map(r=>{
        const sc=aiReport(aiOf(r,q.id))?.score;
        return btn(r.name+' · '+date(r.createdAt)+' · V'+sampleVer(r)+(scoreOK(sc)?' · '+sc+'分':''),'pickSample:'+r.id,r.id===trialRecordId?'btn sm':'outline sm');
      }).join('')}</div></div>
     ${chosen?`<div class="stSampleBox mt">
      <div class="spread cluster"><b>${E(chosen.name)} 的作答</b><span class="meta">${E(audioStamp(chosen))} · 原按 V${E(baseVer)} 点评</span></div>
      <audio class="full mt8" controls controlsList="nodownload" preload="metadata" src="./api/audio/${idUrl(chosen.id)}?studio=1"></audio>
      ${segs.length?`<details class="stAiSection"><summary>查看转写原话（${segs.length} 句）</summary><p class="txt mt8">${segs.map(s=>E(s.text)).join('\n')}</p></details>`:'<p class="meta mt8">该条作答暂无语音转写，请先选择其他有转写的作答。</p>'}
      <div class="cluster mt">${canDry?btn(trialRunning?'正在按 A / B 两版试评…':'开始 A/B 试评对比','runDryTrial','btn','sparkles',trialRunning||!leftR||!rightR?'disabled':''):''}${btn('去质检页查看详情','audit:'+chosen.id+':'+chosen.qs.indexOf(q.id),'outline','headphones')}</div>
      ${canDry?`<p class="meta mt8">${reuse?'A 版即该作答的原评版本，直接复用原 AI 点评，只需再跑一次 B 版。':'A、B 两版将各调用一次 AI 点评，约需 20–60 秒。'}</p>`:''}
      ${stale?'<p class="info mt">版本选择已变更，下方是上一次的对比结果，请重新开始 A/B 试评。</p>':''}
      ${trialResult&&trialResult.recordId===chosen.id?dryRunDiff(trialResult):''}
     </div>`:''}`:empty('本题还没有收到考生作答，收到作答后可在这里选择录音做 A/B 试评。','headphones')}
    </section>`;
  }

 const admin=ctx.role==='admin';
 let phase=0,watchTimer,watching=false,channel=null,closingId=null,readyToEnd=false,inviteCycle=null,pending=false;
 const forgotten=()=>Object.assign(Error('试用批次已切换，请重新操作'),{expired:true});
 async function api(path,data){
   const stamp=phase,response=await window.api(path,data);
   if(stamp!==phase||stopped)throw forgotten();
   return response;
 }
 let questions=[],records=[],feedback=[],events=[],traces=[],receipts=[],stats={},page='home',q=null,historical=null,record=null,current=0,section=0,cat=0,state=0,qKind=0,bankSort=0,tuneScope=0,tuneSort=0,query='',check=0,kind=0,origin='',draft=null,reviewScores=[],issued=[],issuedRole='student',reviewDraft={},refreshed=0,trialRecordId='',trialResult=null,trialRunning=false;
 const isRealQ=x=>!!(x&&(x.isReal||x.kind==='真题'));
 const kindLabel=x=>isRealQ(x)?'真题':'变式题';
 const kindTag=x=>tag(kindLabel(x),isRealQ(x)?'hot':'');
 const kindMeta=x=>[kindLabel(x),x?.examMeta||x?.subcat||''].filter(Boolean).join(' · ');
 let members=[],inviteLinks=[],memberScope=0,memberSort=0,memberQuery='',memberPage=0,approval=null,historyScope=0;
 const memberRoles={student:'考生',teacher:'教研老师',admin:'管理员',pending:'待审核老师'};
 const accountName=m=>m.username||m.name;
 const pendingTeachers=()=>admin&&Number.isInteger(stats.pendingTeachers)?stats.pendingTeachers:0;
 const accountLabel=()=>pendingTeachers()?'有 '+pendingTeachers()+' 位老师待审核':admin?'审核老师 · 查看最近登录':'复制注册链接 · 管理个人账号';
 const tabsList=[['home','工作概览','dashboard'],['bank','线上题库','books'],['tune','细则打磨','pen'],['qa','点评质检','headphones'],['feedback','考生反馈','message'],['cycle','试用批次','calendar'],['invite','成员管理','users'],...(admin?[['consents','同意记录','shield']]:[]),['events','操作记录','history']];
 const types=['全部题型','综合分析','组织管理','人际沟通','应急应变'];
 const hasReview=(r,id)=>r.reviews.find(x=>x.qid===id),missing=r=>r.qs.filter(id=>!hasReview(r,id));
 const findQ=id=>questions.find(o=>o.id===id),findR=id=>records.find(o=>o.id===id);
 const counts=()=>records.reduce((n,r)=>n+missing(r).length,0);
 const feedbackFor=r=>feedback.filter(x=>x.recordId===r.id);
 const recordLabel=r=>r.mode==='mock'?'模考':'单题';
 const firstOpen=r=>Math.max(0,r.qs.findIndex(id=>!hasReview(r,id)));
 const qTitle=id=>findQ(id)?.topic||id;
 const online=q=>tag(q.live?'已上线':'已下线',q.live?'good':'gray');
 const audioStamp=r=>recordLabel(r)+' · '+fmt(r.duration)+' · '+date(r.createdAt);
 const reviewedTag=r=>missing(r).length?tag(r.mode==='mock'?'老师待评 '+missing(r).length+' 题':'待老师评','hot'):tag('老师已评','good');
 const sectionNav=()=>page==='question'?origin==='tune'?'tune':'bank':page==='audit'?'qa':page;
 const teacherLabel=admin?'管理员':'教研老师';
 const active=()=>!!stats.active&&!!stats.cycleId&&!pending;
 const stateLabel=()=>pending?'正在核验批次':active()?'试用中':stats.ended?'本轮已结束':'尚未开启试用';
 const retentionText=()=>stats.endAt?'旧批次按原说明于 '+date(stats.endAt,true)+'（北京时间）到期清理。':'9 天仅为统计范围。测试目的完成时请结束试用并核验清理，最迟在正式上线前完成。';
 const dateRange=()=>stats.startAt?'开始于 '+date(stats.startAt,true)+(stats.ended&&stats.endedAt?'，结束于 '+date(stats.endedAt,true):'')+'（北京时间）':'';
 let verification=null;
 const scopes=[['students','考生账号'],['sessions','考生会话'],['consents','同意记录'],['records','作答记录'],['audio','录音文件'],['reviews','点评'],['feedback','反馈'],['events','操作日志']];
 const aiScopes=[['aiChoices','AI 授权选择'],['aiTasks','转写与 AI 点评']];
 const present=([key])=>Object.hasOwn(verification?.remaining||{},key)||Object.hasOwn(verification?.removed||{},key);
 const cleanupScopes=()=>[...scopes,...(aiScopes.some(present)?aiScopes:[]),...[['accountCredentials','考生登录资料'],['pendingAudio','录音待清理项']].filter(present)];
 const verified=()=>verification?.verified===true&&cleanupScopes().every(([key])=>verification.remaining?.[key]===0);
 const endedLabel=()=>verified()?'考生数据清理已核验':'本轮已结束，请核验清理结果';
 function cleanupReport(){
   if(!stats.ended||!admin)return '';
   const ok=verified(),removed=verification?.removed;
   return `<section class="card"><div class="spread cluster"><h3>清理核验</h3>${tag(ok?'已核验 · 均无残留':'待核验',ok?'good':'warn')}</div>
     <p class="meta mt8">${ok?'服务端已核验本轮应用数据库中的 '+cleanupScopes().length+' 类考生数据。':'核验尚未通过，请刷新并排查后再正式上线。'}</p>
     ${verification?.remaining?`<table class="stVerify"><thead><tr><th>类别</th>${removed?'<th>已删除</th>':''}<th>剩余</th></tr></thead><tbody>
     ${cleanupScopes().map(([k,name])=>`<tr><td>${name}</td>${removed?`<td>${E(removed[k]??'—')}</td>`:''}<td class="${verification.remaining[k]===0?'green':'bad'}">${E(verification.remaining[k]??'—')}</td></tr>`).join('')}</tbody></table>`:''}
     <p class="meta mt8">如另有服务器快照、备份或人工保存的副本，请单独清理并检查。</p>${btn('重新核验','refresh','link mt8','refresh')}</section>`;
 }
 const launchButton=()=>admin&&!pending?btn(stats.ended?'开启新一轮试用':'开启试用','startCycle','btn','calendar'):'';
 function dormant(title){
   return lead(title)+`<section class="card stIdle"><span class="stamp">${I('calendar',23)}</span><h2>${stateLabel()}</h2>
    <p>${pending?'已隐藏上轮考生信息，正在向服务器确认批次状态。':stats.ended?'本轮已停止收集考生数据。线上题库和历史细则可以继续使用。':'开启批次后，考生可以自行注册并参加练习。'}</p>
    <div class="cluster">${btn('查看试用批次','cycle','outline','calendar')}${btn('查看题库','bank','minor','books')}</div></section>`;
 }
 function cycle(){
   const on=active();
   return lead('试用批次',tag(stateLabel(),on?'good':'gray'),'工作台和题库长期可用。每轮试用由考生自行注册并确认试用说明。')+
    `<div class="dCols"><div class="col"><section class="card casePick stCycle"><div class="row blue">${I('calendar',20)}<b>${on?'当前批次':pending?'同步中':stats.ended?'上轮试用':'首次试用'}</b></div>
    <h2>${pending?'请稍候':on?'试用正在进行':stats.ended?(admin?endedLabel():'本轮试用已结束'):'准备好后开放注册'}</h2>
    ${dateRange()?`<p class="stRange">${E(dateRange())}</p>`:''}
    <p>${pending?'暂时隐藏考生数据，待同步后再操作。':on?retentionText():'开启后可持续收集数据。正式上线前由管理员结束试用，清理考生数据并核验结果。'}</p>
    <div class="cluster mt">${pending?btn('重新同步','refresh','outline'):on?btn('生成考生邀请链接','newInviteLink','btn','plus')+btn('查看作答','qa','outline','headphones'):admin?launchButton():tag('请管理员开启试用','gray')}</div>
    </section>
    ${on&&admin?`<section class="card"><h3>正式上线前清理</h3><p class="txt mt8">停用本轮所有考生账号，清理本轮数据。此操作无法撤销，完成后需核验结果。</p>${btn('结束试用并清理本轮数据','endCycle','danger mt','trash')}</section>`:cleanupReport()}</div>
    <aside class="col"><section class="card"><h3>结束时清理</h3><p class="txt mt8">本轮考生账号、登录资料、同意记录、AI 授权选择、录音、作答、转写、AI 与老师点评、反馈和本轮操作日志。</p><div class="rule"></div><h3>继续保留</h3><p class="txt mt8">团队账号、题库、历次细则、修订说明和题目上下线状态。</p></section>
    ${stats.operator?`<section class="card"><h3>本轮负责人</h3><p class="txt mt8">${E(stats.operator)} · ${E(stats.contact)}</p></section>`:''}</aside></div>`;
 }
 function startPanel(){
   if(!admin||active()||pending)return;
   sheet(stats.ended?'开启新一轮试用':'开启试用',
    `<p class="txt">确认后开始收集本轮试用数据。考生可自行设置用户名和密码，在首次进入时同意试用说明。</p>
    <p class="info mt">看板展示近 9 天的录音。试用持续到管理员手动结束，正式上线前请清理考生数据并核验结果。题库、细则和教研账号保留。</p>`,
    btn('取消','close','outline')+btn('确认开启','startNow','btn'));
 }
 async function endPanel(){
   if(!admin||!active())return;
   const id=stats.cycleId;
   await sync();
   if(!active()||stats.cycleId!==id){draw();return notify('批次已变化，请重新确认',true)}
   closingId=id;readyToEnd=false;
   confirm('结束本轮试用并清理数据？',`<p class="meta">${E(dateRange())}</p>
     <p class="txt mt8">本轮已有 ${stats.consents} 位考生同意试用，收到 ${records.length} 条录音、${feedback.length} 条反馈。结束时会停用本轮全部考生登录方式，并永久清理考生账号、录音、作答、转写、AI 与老师点评、反馈、同意记录、AI 授权选择和本轮操作日志。</p>
     <label class="stPurgeConfirm"><input id="stEndOk" type="checkbox">我已核对本轮信息，了解数据无法恢复</label><label for="stEndText">输入“结束试用”继续</label><input autocomplete="off" id="stEndText">`,
     'endCheck','继续确认',true);
 }
 function idleHome(){
   const live=questions.filter(x=>x.live).length;
   return lead('工作概览',tag(stateLabel(),'gray'),'新疆结构化面试 · '+live+' 道已上线 · 共 '+questions.length+' 道')+`<div class="dCols overviewGrid">
    <div class="col"><section class="card casePick stCycle"><div class="row blue">${I('calendar',20)}<b>试用批次</b></div>
    <h2>${pending?'正在同步最新批次':stats.ended?'试用已结束，可以继续打磨题库':'先备好题库，再开放考生注册'}</h2>
    <p>${pending?'已隐藏考生信息，请稍后重试。':stats.ended?'请在试用批次中查看清理结果。新的试用批次会沿用现有题库和最新评分细则。':'试用持续到管理员手动结束。正式上线前须清理考生数据并核验结果，教研工作台可继续使用。'}</p>
    <div class="cluster mt">${launchButton()}${btn('查看批次说明','cycle','outline')}</div></section>
    <section class="card slim">${listItem('线上题库',live+' 道已上线 · '+(questions.length-live)+' 道已下线','bank',I('books'))}${listItem('细则打磨','修订评分依据，发布新版','tune',I('pen'))}${listItem('成员管理',accountLabel(),'invite',I('users'))}</section></div>
    <aside class="col"><section class="card"><h3>细则打磨与试评</h3><p class="txt mt8">随时修订各题的观察点、分值与红线</p><p class="meta mt8">发布新版后自动保留历史版本；开启试用收到录音后，可直接对同一作答做 A/B 试评对比。</p>${btn('进入细则打磨','tune','minor mt full','pen')}</section></aside></div>`;
 }
 function nav(){
   const cur=sectionNav(),n=counts();
   return tabsList.map(([key,title,icon])=>`${key==='qa'?'<div class="railLabel">练习与反馈</div>':key==='cycle'?'<div class="railLine"></div>':''}<button type="button" class="railItem ${key===cur?'active':''}" data-st="${key}" ${key===cur?'aria-current="page"':''}>${I(icon,19)}<span>${title}</span>${key==='qa'&&n?`<small>${n}</small>`:key==='invite'&&pendingTeachers()?`<small class="stPendingBadge" aria-label="${pendingTeachers()} 位老师待审核">${pendingTeachers()}</small>`:''}</button>`).join('');
 }
 function shell(view){
   const cur=sectionNav(),label=tabsList.find(x=>x[0]===cur)?.[1]||'工作概览';
   return `<div class="studio"><aside class="rail"><div class="railLogo">${brand()}<span>题目工作台</span></div><nav aria-label="工作台">${nav()}</nav><div class="bottomRail"><button type="button" data-st="profile" title="当前登录 · ${E(accountName(ctx))}" class="roleSwitch row"><span class="pfp">${E([...accountName(ctx)][0])}</span><span class="grow"><span class="clip">${E(accountName(ctx))}</span><small class="meta">${teacherLabel} · ${ctx.username?'当前登录':'设置账号'}</small></span>${I('next',14)}</button></div></aside>
    <div class="panel"><header class="deskBar spread"><div class="row"><div class="miniBrand">${brand()}</div>${btn(label,cur,'bread')}${page===cur?'':I('next',15)+`<span class="meta">${page==='audit'?'复核作答':E(q.id)}</span>`}</div><div class="row gap16"><button type="button" data-st="profile" class="stMobileIdentity" title="当前登录 · ${E(accountName(ctx))}">${I('user',15)}<span class="clip">${E(accountName(ctx))}</span></button><button class="meta stDest" data-st="cycle">${I('calendar',15)} ${stateLabel()}</button>${btn('刷新','refresh','quiet','refresh')}${btn('退出','logout','quiet','exit')}</div></header><main class="workBody">${view}</main></div></div>`;
 }
 function draw(keep=false){
   if(stopped)return;
   const y=window.scrollY;
   const view=({home,bank,tune:bank,question:detail,qa,audit,feedback:feedbackView,cycle,invite,consents,events:eventsView})[page];
   clearExcerpt();retake=null;
   const previous=root.querySelector('#studAudio');
   if(previous){previous.pause();previous.removeAttribute('src');previous.load()}
   root.innerHTML=shell(view());
   const trend=root.querySelector('.stTrend');if(trend)trend.scrollLeft=trend.scrollWidth;
   matchRows();
   const rail=root.querySelector('.railItem.active');
   if(rail&&window.innerWidth<=945)rail.parentNode.scrollLeft=rail.offsetLeft-innerWidth/2+rail.offsetWidth/2;
   window.scrollTo(0,keep?y:0);
 }
 function pendingRow(r){
   const i=firstOpen(r),id=r.qs[i];
   return listItem(qTitle(id),[r.name,audioStamp(r)].join(' · '),'audit:'+r.id+':'+i,reviewedTag(r));
 }
 function runtimePanel(){
   const r=stats.runtime;
   if(!admin||pending||!r)return '';
   const {system,workers}=r;
   const cpu=system.cpuPercent==null?'采样中':system.cpuPercent+'%';
   const mib=n=>Math.round(n/1048576);
   const rows=[['注册与登录',r.auth],['录音上传',r.upload]];
   if(r.upload.writes)rows.push(['录音保存',r.upload.writes]);
   if(r.audioRead)rows.push(['录音读取',r.audioRead]);
   if(r.aiEnabled)rows.push(['语音转写',r.asr],['AI 点评',r.deepseek]);
   const status=!r.aiEnabled?'AI 未启用':workers?'转写进程就绪 '+workers.ready+' / '+workers.workers:'AI 已启用';
   return `<section class="card stRuntime">
     <div class="spread"><h3>服务运行状态</h3>${tag(status,'gray')}</div>
     <p class="meta mt8">CPU ${E(cpu)} · 可用内存 ${mib(system.freeMemoryBytes)} / ${mib(system.totalMemoryBytes)} MiB</p>
     <table aria-label="各环节并发与排队"><thead><tr><th>环节</th><th>处理中 / 上限</th><th>排队</th><th>平均耗时</th></tr></thead>
     <tbody>${rows.map(([label,s])=>`<tr><th scope="row">${E(label)}</th><td>${E(s.running)} / ${E(s.limit)}</td><td>${E(s.queued)}</td><td>${s.completed?(s.averageMs/1000).toFixed(1)+' 秒':'—'}</td></tr>`).join('')}</tbody></table>
     ${r.upload.reserved==null?'':`<p class="meta mt8">上传名额中，${E(r.upload.active)} 份正在上传，${E(r.upload.reserved)} 份已获准待上传。另有 ${E(r.upload.queued)} / ${E(r.upload.queueMax)} 份排队。</p>`}
     <p class="meta mt8">点击顶部「刷新」更新数据。平均耗时统计本次服务启动后完成的转写和点评，不含排队时间。</p>
   </section>`
 }
 function home(){
   if(!active())return idleHome()+runtimePanel();
   const live=questions.filter(x=>x.live).length,realN=questions.filter(isRealQ).length,varN=questions.length-realN,wait=counts(),audits=records.filter(r=>missing(r).length),prompt=feedback.find(f=>f.recordId&&findR(f.recordId)),n=records.reduce((n,r)=>n+r.qs.length,0);
   const cards=[['已上线题目',live,'bank',realN&&varN?'真题 '+realN+' · 变式题 '+varN:'共 '+questions.length+' 道题','books'],['已同意考生',stats.consents,admin?'consents':'invite','已作答 '+new Set(records.map(r=>r.studentId)).size+' 人','users'],['已收录音',records.length,'qa','累计 '+stats.minutes+' 分钟 · '+n+' 题次','waveform'],['待老师评题次',wait,'openQueue','已点评 '+(n-wait)+' 题次','headphones']];
   const days=stats.days.slice(-9),maximum=Math.max(1,...days.map(d=>d.records));
   const bars=days.map(d=>`<div class="stBar" aria-label="${E(d.day+'，'+d.records+' 条录音，'+d.students+' 人，'+d.minutes+' 分钟')}"><b class="nums">${E(d.records)}</b><div class="stTrack"><div style="height:${Math.round(d.records*100/maximum)}%"></div></div><small>${E(d.day.slice(5).replace('-','/'))}</small></div>`).join('');
   return lead('工作概览',btn('生成考生邀请链接','newInviteLink','btn','plus'),'新疆结构化面试 · '+date(refreshed)+' 同步')+
    `<div class="stat4 flowCards">${cards.map(([name,num,k,desc,ic])=>`<button type="button" class="card" data-st="${k}"><div class="spread"><span>${E(name)}</span>${I(ic,19)}</div><strong class="nums">${E(num)}</strong><small>${E(desc)}</small></button>`).join('')}</div>
    <div class="dCols overviewGrid"><div class="col"><section class="card"><div class="spread"><h3>近 9 天收回的录音</h3>${tag('共 '+days.reduce((a,d)=>a+d.records,0)+' 条','gray')}</div>
    <div class="stTrend"><div class="stChart" style="--bars:${Math.max(1,days.length)}">${bars}</div></div><p class="meta">按北京时间统计。模考一次记一条录音。累计数据覆盖本轮全部时间。</p></section>
    <section class="card"><div class="spread"><h3>待老师点评</h3>${btn('全部作答','qa','link','next')}</div>${audits.slice(0,5).map(pendingRow).join('')||empty(records.length?'所有作答均已点评':'考生提交后，录音会出现在这里','headphones')}</section></div>
    <aside class="col"><section class="card casePick"><div class="row blue">${I(prompt?'message':'pen',19)}<b>${prompt?'点评反馈':'细则打磨'}</b></div>
    ${prompt?`<h2>${E(prompt.name)} 的反馈</h2><p class="stClamp">${E(prompt.text)}</p>${btn('对照原音和点评','audit:'+prompt.recordId,'btn mt full','headphones')}`:
    `<h2>用真实作答校准细则</h2><p>挑选已收作答的题目，修订观察点或红线后，对同一段录音做新旧版本 A/B 试评对比。</p>${btn('进入细则打磨','tune','btn mt full','pen')}`}</section>
    <section class="card slim">${listItem('考生反馈',feedback.length+' 条 · 含点评与功能建议','feedback',I('message'))}${listItem('成员管理',accountLabel(),'invite',I('users'))}${admin?listItem('同意记录',stats.consents+' 份 · 核对版本及原文','consents',I('shield')):''}</section>
    <section class="card stNotice"><h4>本轮试用中</h4><p class="mt8">${E(dateRange())}</p><p class="meta mt8">${E(retentionText())}</p>${btn('查看试用批次','cycle','link mt8','calendar')}</section>
    </aside></div>`+runtimePanel();
 }
 function bank(){
   const tuning=page==='tune';
   const stat=new Map();for(const r of records)for(const id of r.qs)stat.set(id,(stat.get(id)||0)+1);
   const answeredN=questions.filter(x=>(stat.get(x.id)||0)>0).length;
   const revisedN=questions.filter(x=>x.version>1).length;
   const rows=questions.filter(x=>(!cat||x.cat===types[cat])&&(!state||state===(x.live?1:2))&&(!qKind||(qKind===1?isRealQ(x):!isRealQ(x)))&&(!tuning||!tuneScope||(tuneScope===1?(stat.get(x.id)||0)>0:x.version>1)));
   const realN=questions.filter(isRealQ).length,varN=questions.length-realN;
   if(tuning){
     if(tuneSort===0)rows.sort((a,b)=>(stat.get(b.id)||0)-(stat.get(a.id)||0)||b.updatedAt-a.updatedAt);
     else if(tuneSort===1)rows.sort((a,b)=>(b.version>1)-(a.version>1)||b.updatedAt-a.updatedAt||(stat.get(b.id)||0)-(stat.get(a.id)||0));
   }else if(bankSort===1){
     rows.sort((a,b)=>(stat.get(b.id)||0)-(stat.get(a.id)||0)||b.updatedAt-a.updatedAt);
   }
   const tuneActions=choice(['全部题目','有作答 ('+answeredN+')','已修订 ('+revisedN+')'],tuneScope,'tuneScope')+choice(['按作答量','按最近修订','按题号'],tuneSort,'tuneSort');
   return lead(tuning?'细则打磨':'线上题库',tuning?tuneActions:btn(bankSort===1?'恢复默认排序':'按作答量排序','bankSort',bankSort===1?'minor':'outline','chart'),tuning?'优先看练习多或正在迭代的题。修订后保留旧版，已收录音仍按原版点评。':'考生与老师共用同一题库 · 真题 '+realN+' 道 · 变式题 '+varN+' 道')+
   `<section class="card dList"><div class="spread tools">${searchBox('搜题号、真题/变式题、题干、来源或题型',query)}<div class="cluster gap6">${realN&&varN?choice(['全部来源','真题','变式题'],qKind,'qKind'):''}${choice(['全部','已上线','已下线'],state,'status')}</div></div>
    <div class="spread stTabs">${tabs(types,cat,'filter')}<span class="meta" id="stFound"></span></div>
    <div class="gridLine libRow gridHead"><span>题目</span><span class="lowKey">题型</span><span class="lowKey">状态</span><span>细则</span><span>作答</span><span></span></div>
    ${rows.map(x=>`<button type="button" class="gridLine libRow" data-st="q:${E(x.id)}" data-find="${E([x.id,x.title,x.body,x.cat,kindLabel(x),x.examMeta,x.subcat,x.source,x.refTitle].join(' '))}"><span><b class="stTopicLine">${kindTag(x)}${E(x.topic)}</b><small>${E(x.id)}${x.examMeta?' · '+E(x.examMeta):x.subcat?' · '+E(x.subcat):''} · ${E(x.challenge)}<span class="stMini"> · ${E(x.cat)}${x.live?'':' · 已下线'}</span></small></span><span class="lowKey">${E(x.cat)}</span><span class="lowKey">${online(x)}</span><span>V${E(x.version)}</span><span class="nums">${stat.get(x.id)||0}</span>${I('next',16)}</button>`).join('')}${rows.length?noRows():empty(tuning&&tuneScope===1?'暂时还没有收到作答的题目':tuning&&tuneScope===2?'暂时还没有发布过 V2 及以上修订的题目':'当前筛选下没有题目','books')}</section>`;
 }
 const currentRubric=()=>draft||q.rubric;
 const isPrototype=()=>q.version===1&&q.id==='RG-028'&&Array.isArray(q.rubric.trial);
 const latest=()=>findQ(q.id).version;
 const old=()=>q.version!==latest();
 const modified=()=>draft&&JSON.stringify(draft)!==JSON.stringify(q.rubric);
 function ruleRows(a){
   return `<section class="card rgRubric"><div class="spread cluster"><h3>${a.rules.length} 项观察点</h3>${old()?tag('练习估分 · 100 分制','gray'):`<div class="cluster gap6">${a.rules.length<8?btn('新增观察点','addRule','link','plus'):''}${btn('调整分值','weights','link','scale')}</div>`}</div>
     <p class="meta mt8">展开看各档依据。AI 点评按 5 档（未体现 / 偏浅 / 基本到位 / 扎实具体 / 出彩）循证赋分。</p>
     ${a.rules.map((r,i)=>`<details class="rgRule" id="stRule${i}" ${i===selected?'open':''}><summary>
     ${badge(i)}<div class="grow"><h4>${E(r.title)}</h4><p>${E(r.brief)}</p></div><b>${r.weight} 分</b>${I('down',16)}
     </summary><div class="rgBands">${bands(r)}
     <div class="spread cluster">${btn('查看试评','focus:'+i,'link','book')}${old()?'':`<div class="cluster gap6">${a.rules.length>3?btn('删除本项','delRule:'+i,'quiet'):''}${btn('修订本项','edit:'+i,'quiet','pen')}</div>`}</div></div></details>`).join('')}</section>`;
 }
 function sourceCard(x){
   let url='';try{const ref=new URL(x.sourceUrl);if(ref.protocol==='https:')url=ref.href}catch{}
   const src=x.source||kindLabel(x),meta=x.examMeta||'';
   const dup=meta&&src.replace(/\s|·/g,'').includes(meta.replace(/\s|·/g,''));
   return `<section class="card"><div class="spread"><h3>题目来源</h3>${kindTag(x)}</div><p class="mt8">${E(dup?src:[src,meta].filter(Boolean).join(' · '))}</p>${x.subcat?`<p class="meta">细分题型 · ${E(x.subcat)}</p>`:''}${x.refTitle&&x.refTitle!==x.examMeta?`<p class="meta">参考备注 · ${E(x.refTitle)}</p>`:''}${url?`<a href="${E(url)}" class="link" target="_blank" rel="noopener noreferrer">查看参考来源 ${I('link',14)}</a>`:''}</section>`;
 }
 function redlineCard(a){
   if(!Array.isArray(a.redlines)||!a.redlines.length)return '';
   return `<section class="card stRedlines"><h3>本题红线 / 踩雷提醒</h3><ul>${a.redlines.map(v=>`<li>${E(v)}</li>`).join('')}</ul></section>`;
 }
 function rulesView(a){
   const n=records.filter(r=>r.qs.includes(q.id)).length;
   return `<div class="dCols"><div class="col"><section class="card rgIdea"><div class="row">${I('target',19)}<h3>这道题要看什么</h3></div><p>${E(a.focus)}</p><details><summary>哪些答法也可以</summary><p>${E(a.boundary)}</p></details></section>${redlineCard(a)}${ruleRows(a)}</div>
    <aside class="col rgSide"><section class="card"><div class="spread"><h3>判分口径</h3>${old()?'':btn('修订口径','edit:all','link','pen')}</div>
    <p>${E(a.scoring)}</p><p>${E(a.decision)}</p></section>
    ${isPrototype()?`<section class="card"><h3>请老师确认</h3><ol>${a.review.map(v=>'<li>'+E(v)+'</li>').join('')}</ol>${btn('对照 72 分和 94 分','section:2','link','compare')}</section>`:''}
    ${sourceCard(q)}
    <section class="card"><div class="spread"><h3>考生作答</h3>${tag(n+' 次','gray')}</div>${n?btn('核对原音与点评','forQ','link mt8','headphones'):'<p class="meta">本题还没有收到录音</p>'}</section>
    ${old()?'':`<section class="card"><div class="spread"><h3>题目状态</h3>${online(q)}</div><p class="meta">${q.live?'下线后暂停新练习，已有作答仍可回听。':'重新上线后，考生可继续练习。'}</p>${btn(q.live?'下线这道题':'上线这道题','flip',q.live?'quiet':'link')}</section>`}</aside></div>`;
 }
 function historyView(){
   return `<section class="card"><h3>已发布的细则</h3><p class="meta mt8">每次作答保留当时采用的版本。点击查看原文。</p>${q.history.slice().sort((a,b)=>b.version-a.version).map(h=>listItem('V'+h.version+'　'+h.note,[h.by,date(h.at,true)].join(' · '),'version:'+h.version,h.version===latest()?tag('最新版','good'):tag('历史版','gray'),h.version===q.version?tag('正在查看'):I('next',17))).join('')}</section>`;
 }
 function detail(){
   const proto=isPrototype(),a=currentRubric(),dirty=modified();
   return `<div class="rgPage">${back(origin==='audit'?'返回质检':origin==='tune'?'细则打磨':'线上题库','qback')}
   ${lead(q.topic,kindTag(q)+online(findQ(q.id))+btn('弹窗看题','stem','outline sm','book')+btn('导出细则','export','outline sm','download'),[q.id,q.cat,q.examMeta||q.subcat,q.challenge,(old()?'历史版 ':'')+'V'+q.version].filter(Boolean).join('　·　'))}
   <section class="card stStemCard mb"><div class="spread cluster"><h3>${I('book',17)} 题干原文</h3><span class="meta">${E(q.id)} · ${E(q.cat)}</span></div><p class="stStemText">${E(q.body)}</p></section>
   ${dirty?`<div class="info spread cluster mb stDraft"><b>修订尚未发布 · 拟发布 V${q.version+1}</b><div class="actions">${btn('放弃修改','revert','quiet')}${btn('确认发版','publish','btn sm','upload')}</div></div>`:''}
   ${old()?`<div class="info spread cluster mb">正在查看历史版本，内容只读。${btn('查看最新 V'+latest(),'version:'+latest(),'link')}</div>`:''}
   <div class="rgNav">${tabs(['评分细则',proto?'打磨过程':'判分边界',proto?'模拟试评':'试评', '版本记录'],section,'section')}<span class="meta">${q.version===1?'考官初版 · V1':'教研修订 · V'+q.version}</span></div>
   ${section===3?historyView():section===2?(proto&&!dirty?trial(q.rubric):manualTrial(a)):section===1?(proto?processView(q.rubric):`<section class="card"><h3>哪些地方容易判错</h3><p class="meta mt8">不同说法也可能得分。先看考生做了什么，再对照示例。</p>${a.rules.map((r,i)=>`<article class="rgChange"><h4>${badge(i)}${E(r.title)}</h4><p>${E(r.allow)}</p>${quote('可接受的表达',r.example)}${btn('查看分档','rule:'+i,'link','book')}</article>`).join('')}</section>`):rulesView(a)}</div>`;
 }
 const mainFields=[['focus','这道题要看什么'],['boundary','哪些答法也可以'],['scoring','判分口径'],['decision','证据与边界']];
 function weights(){
   if(old())return;
   const a=currentRubric();
   sheet('调整各项分值',`<p class="info">保持总分 100 分。每项为正整数，当前共 ${a.rules.length} 项。</p>${a.rules.map((r,i)=>`<label class="stWeight"><span class="grow">${E(r.title)}</span><input id="sw${i}" type="number" min="1" max="98" step="1" value="${r.weight}"></label>`).join('')}<p id="swTotal" role="status" class="right mt8 blue">合计 100 分</p>`,btn('取消','close','outline')+btn('保存到当前草稿','saveWeights','btn'));
   dialog.querySelectorAll('.stWeight input').forEach(el=>el.oninput=()=>{
     const sum=a.rules.reduce((n,_,i)=>n+Number($('sw'+i).value),0);
     $('swTotal').textContent='合计 '+sum+' 分';$('swTotal').classList.toggle('bad',sum!==100);
   });
 }
 function saveWeights(){
   if(old())return;
   const next=structuredClone(currentRubric());
   next.rules.forEach((r,i)=>r.weight=Number($('sw'+i).value));
   if(next.rules.some(r=>!Number.isInteger(r.weight)||r.weight<=0))return notify('每项分值请用正整数',true);
   if(next.rules.reduce((sum,r)=>sum+r.weight,0)!==100)return notify('总分应为 100 分',true);
   draft=next;trialScores=[];close();draw(true);if(modified())notify('分值已暂存，请确认发版。');
 }
 function editFields(which){
   if(old())return;
   const a=currentRubric(),all=which==='all',adding=which==='new',r=adding?{title:'',brief:'',met:'',half:'',zero:'',allow:'',example:''}:all?a:a.rules[+which];
   const redlineField=all?textField('stEditredlines','本题红线（每行一条，可选，最多 6 条）',(a.redlines||[]).join('\n'),1200,3,'例如：推诿甩锅、情绪化顶撞、违背原则底线'):'';
   sheet(all?'修订判分口径':adding?'新增观察点':'修订第 '+(+which+1)+' 项',
    `<p class="meta">编辑会暂存于本页，确认发版后全员生效。请勿引用可识别考生的原话或信息。</p>${(all?mainFields:fields).map(([key,title])=>textField('stEdit'+key,title,r[key],key==='title'?80:1000,key==='title'?1:2)).join('')}${redlineField}`,
    btn('取消','close','outline')+btn('保存到当前草稿','save:'+which,'btn'),true);
 }
 function rebalanceWeights(rules){
   const n=rules.length;if(!n)return;
   const sum=rules.reduce((s,r)=>s+(Number.isInteger(r.weight)&&r.weight>0?r.weight:1),0);
   let rem=100;
   rules.forEach((r,i)=>{
     if(i===n-1){r.weight=Math.max(1,rem)}
     else{
       const w=Math.max(1,Math.min(rem-(n-1-i),Math.round((r.weight||10)*100/sum)));
       r.weight=w;rem-=w;
     }
   });
   const diff=100-rules.reduce((s,r)=>s+r.weight,0);
   if(diff)rules[0].weight+=diff;
 }
 function saveFields(which){
   if(old())return;
   const next=structuredClone(currentRubric()),all=which==='all',adding=which==='new';
   if(adding&&next.rules.length>=8)return notify('最多设置 8 项观察点',true);
   const r=adding?{weight:10}:all?next:next.rules[+which];
   for(const [k,t] of all?mainFields:fields){
     const el=$('stEdit'+k),v=el.value.trim();
     if(!v){el.focus();return notify('请补充'+t,true)}
     r[k]=v;
   }
   if(all&&$('stEditredlines')){
     const lines=$('stEditredlines').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
     if(lines.length>6)return notify('本题红线最多 6 条',true);
     next.redlines=lines;
   }
   if(adding){
     next.rules.push(r);
     rebalanceWeights(next.rules);
   }
   draft=next;selected=all?0:adding?next.rules.length-1:+which;trialScores=[];close();draw(true);
   if(modified())notify(adding?'已新增观察点并重算权重，请检查分值后发版。':'修改暂存于本页，请在顶部确认发版。');
 }
 function removeRule(idx){
   if(old())return;
   const next=structuredClone(currentRubric());
   if(next.rules.length<=3)return notify('至少保留 3 项观察点',true);
   if(!window.confirm('删除第 '+(idx+1)+' 项观察点「'+next.rules[idx].title+'」？剩余各项权重将自动折算为 100 分。'))return;
   next.rules.splice(idx,1);
   rebalanceWeights(next.rules);
   draft=next;selected=Math.min(selected,next.rules.length-1);trialScores=[];draw(true);
   notify('已删除并折算权重，请检查分值后发版。');
 }
 function exportRubric(){
  const a=currentRubric(),v=modified()?'V'+(q.version+1)+'-草稿':'V'+q.version;
  const text=[q.id+'　'+q.title,q.cat+' · '+kindMeta(q)+' · '+v,q.body,q.source||'','',a.focus,a.boundary,a.scoring,a.decision,...(a.redlines?.length?['','本题红线：',...a.redlines.map((s,i)=>(i+1)+'. '+s)]:[]),...a.rules.flatMap((r,i)=>['',pad(i+1)+'　'+r.title+'（'+r.weight+' 分）',r.brief,...entries(r).map(([k,s])=>k+'　'+s)])].join('\n');
  asFile(q.id+'-'+v+'.txt',text);
 }


 let qaQuery='',qaById='',qaMember='';
 const abilities=['内容架构','阐述深度','原因拆解','审题聚焦','对策落地'];
 const anchors=['层次清楚、转折有序','给出依据，再说明影响和条件','从现象找到原因和作用机制','紧扣角色、限制和任务','做法明确到人、节点和检查'];
 function parseReview(input=''){
   const text=String(input),match=text.match(/\n【能力观察】([^\n]+)$/),levels={};
   if(!match)return {text,levels};
   for(const item of match[1].split('、')){
     const result=item.match(/^(.+) ([1-4])\/4$/);
     if(!result||!abilities.includes(result[1]))return {text,levels:{}};
     levels[result[1]]=Number(result[2]);
   }
   return {text:text.slice(0,match.index),levels};
 }
 function reviewText(){
   const raw=$('stComment').value.trim(),marks=abilities.flatMap((name,i)=>{const v=$('stLevel'+i)?.value;return v?[name+' '+v+'/4']:[]});
   return raw+(marks.length?'\n【能力观察】'+marks.join('、'):'');
 }
 function abilityPanel(levels){
   return `<details class="stAbilities" ${Object.keys(levels).length?'open':''}><summary>能力观察 · 可选</summary>
   <p class="meta mt8">只评能从这次作答判断的能力。勾选的等级会出现在考生的成长记录里，不计入本题分数。</p>
   ${abilities.map((name,i)=>`<label class="spread"><span class="grow"><b>${name}</b><small class="meta">${anchors[i]}</small></span><select aria-label="${name}等级" id="stLevel${i}">${['不评','1 需加强','2 初步做到','3 稳定做到','4 表现突出'].map((v,j)=>`<option value="${j||''}" ${levels[name]===j?'selected':''}>${v}</option>`).join('')}</select></label>`).join('')}</details>`;
 }
 const list=xs=>Array.isArray(xs)?xs:[];
 const aiOf=(r,id)=>list(r?.ai).find(x=>x?.qid===id);
 const runningAI=o=>['queued','transcribing','reviewing'].includes(o?.status);
 const cancelledAI=o=>o?.problem==='CANCELLED';
 const failedAI=o=>o?.status==='failed'&&!cancelledAI(o);
 const canRetryAI=o=>failedAI(o)&&stats.aiEnabled!==false&&o.canRetry!==false&&!(o.attempts>=4);
 const aiReport=o=>o?.status==='ready'&&o.report?o.report:null;
 const scoreOK=x=>Number.isFinite(x)&&x>=0&&x<=100;
 const aiStates=new Map([['queued','等待处理'],['transcribing','转写中'],['reviewing','点评中'],['ready','已点评'],['failed','处理失败'],['empty','未识别到有效作答']]);
 const compareGap=(r,id)=>{
   const teacher=hasReview(r,id)?.score,model=aiReport(aiOf(r,id))?.score;
   return scoreOK(teacher)&&scoreOK(model)?Math.round(Math.abs(teacher-model)*100)/100:null;
 };
 function aiBrief(r){
   const values=r.qs.map(id=>aiOf(r,id)).filter(Boolean);
   if(!values.length)return '仅老师点评';
   const done=values.filter(aiReport).length,failed=values.filter(failedAI).length,cancelled=values.filter(cancelledAI).length;
   const running=values.filter(runningAI).length,noAnswer=values.filter(x=>x.status==='empty').length;
   const gaps=r.qs.map(id=>compareGap(r,id)).filter(x=>x!=null);
   const gap=gaps.length?(r.mode==='mock'?'最大分差 ':'分差 ')+Math.max(...gaps)+' 分':'';
   return [done&&('AI 已评 '+done+' 题'),running&&('AI 处理中 '+running+' 题'),failed&&('AI 失败 '+failed+' 题'),cancelled&&('已停止 '+cancelled+' 题'),noAnswer&&('未识别到作答 '+noAnswer+' 题'),gap].filter(Boolean).join(' · ');
 }
 let excerpt=null,retake=null,refreshingAI=false;
 function segmentById(job,id){
   if(!Number.isSafeInteger(id)||id<=0)return null;
   return list(job?.segments).find(s=>s?.id===id&&typeof s.text==='string'&&s.text.trim())||null;
 }
 const possible=s=>s&&Number.isFinite(s.start)&&s.start>=0&&Number.isFinite(s.end)&&s.end>s.start&&s.start<record.duration;
 function lineClip(s){
   if(!possible(s))return `<p class="meta">${E(s.text)}（没有时间标记）</p>`;
   return `<button type="button" data-st="aiPlay:${s.id}" class="stAiQuote" aria-pressed="false"><small>${I('play',14)} ${fmt(s.start)} – ${fmt(s.end)}</small><span>${E(s.text)}</span></button>`;
 }
 function evidence(job,ids){
   const clips=[...new Set(list(ids))].map(id=>segmentById(job,id)).filter(Boolean);
   return clips.length?clips.map(lineClip).join(''):'<p class="meta mt8">此项没有可定位的原句，请结合完整作答判断。</p>';
 }
 function clearExcerpt(clip,stop=false){
   if(!excerpt||clip&&excerpt.clip!==clip)return;
   const prev=excerpt;excerpt=null;
   if(stop)prev.clip.pause();
   root.querySelectorAll('.stAiQuote[aria-pressed="true"]').forEach(b=>b.setAttribute('aria-pressed','false'));
 }
 async function playExcerpt(id){
   const clip=$('studAudio'),job=aiOf(record,historical.id),s=segmentById(job,id);
   if(!clip||!possible(s))return notify('原句时间标记不可用，请听完整录音。',true);
   const pausedHere=excerpt?.id===id&&excerpt.clip===clip&&!clip.paused;
   clearExcerpt(clip);
   if(pausedHere){clip.pause();return}
   excerpt={id,clip,start:s.start,end:s.end};
   root.querySelectorAll('[data-st="aiPlay:'+id+'"]').forEach(b=>b.setAttribute('aria-pressed','true'));
   try{clip.currentTime=s.start;await clip.play()}catch{
     clearExcerpt(clip);
     if(clip.isConnected)notify('播放没有成功，请在上方播放器重试。',true);
   }
 }
 function bindExcerpt(clip){
   clip.addEventListener('timeupdate',()=>{
     if(excerpt?.clip===clip&&!clip.seeking&&clip.currentTime>=excerpt.end)clearExcerpt(clip,true);
   });
   clip.addEventListener('seeking',()=>{
     if(excerpt?.clip===clip&&(clip.currentTime<excerpt.start-.1||clip.currentTime>=excerpt.end))clearExcerpt(clip);
   });
   for(const ev of ['pause','ended'])clip.addEventListener(ev,()=>clearExcerpt(clip));
 }
 function aiComments(job,title,items,icon){
   return list(items).length?`<div class="stAiItems"><h4>${I(icon,17)} ${E(title)}</h4>
    ${items.map(point=>`<article><strong>${E(point.title)}</strong><p class="txt">${E(point.reason)}</p>
    ${evidence(job,point.evidence)}
    ${point.next?`<p class="stNext"><b>下一步</b> ${E(point.next)}</p>`:''}</article>`).join('')}</div>`:'';
 }
 const changes={keep:'保留',delete:'删除',add:'新增'};
 function aiRewrite(job,report){
   const edits=list(report.edits);
   const rows=edits.map((edit,i)=>{
     const seg=segmentById(job,edit.id);
     if(!seg)return '';
     const mark=list(edit.parts).map((part,j)=>{
       if(!Object.hasOwn(changes,part.kind))return '';
       const t=part.kind==='delete'?'del':part.kind==='add'?'ins':'span';
       return `<button type="button" class="stPart p-${part.kind}" data-st="aiWhy:${i}:${j}" aria-label="${changes[part.kind]}，${E(part.text)}，查看理由"><${t}>${E(part.text)}</${t}></button>`;
     }).join('');
     return `<p class="stEdited">${possible(seg)?btn(fmt(seg.start),'aiPlay:'+seg.id,'link','play'):''}${mark}</p>`;
   }).join('');
   if(!rows)return '';
   const clean=edits.filter(e=>segmentById(job,e.id)).map(e=>list(e.parts).filter(p=>p.kind==='keep'||p.kind==='add').map(p=>p.text).join('')).filter(Boolean);
   return `<details class="stAiSection"><summary>改写与理由</summary>
     <div class="cluster mt8">${tag('保留','good')}${tag('删除','warn')}${tag('新增')}<small class="meta">点文字看理由</small></div>
     ${rows}${clean.length?`<details class="stFinal"><summary>读改写稿</summary>${clean.map(s=>`<p class="txt mt8">${E(s)}</p>`).join('')}</details>`:''}</details>`;
 }
 function showReason(i,j){
   const job=aiOf(record,historical.id),edit=list(aiReport(job)?.edits)[i],seg=segmentById(job,edit?.id),part=list(edit?.parts)[j];
   if(!seg||!part||!Object.hasOwn(changes,part.kind))return;
   sheet(changes[part.kind]+'理由',`<p class="info txt">${E(part.text)}</p><p class="txt mt8">${E(part.reason||'本次未给出修改理由。')}</p>
     <h4 class="mt">对应原句</h4><p class="txt mt8">${E(seg.text)}</p>`,btn('关闭','close','outline')+(possible(seg)?btn('回听原句','aiReplay:'+seg.id,'btn','play'):''));
 }
 function ruleEvidence(job,report){
   const criteria=list(report.rules);
   const is5=report.levelScale===5||criteria.some(r=>Number.isInteger(r.level)&&r.level>=3);
   return !criteria.length?'':`<details class="stAiSection"><summary>逐项核对细则（${criteria.length} 项） · V${E(historical.version)}</summary>
    ${criteria.map(r=>{
      const matched=historical.rubric.rules.findIndex(x=>x.title===r.name),rule=historical.rubric.rules[matched];
      const maxL=is5?4:2,good=Number.isInteger(r.level)&&r.level>=0&&r.level<=maxL;
      const pts=good&&rule?Math.round(rule.weight*(is5?ratios5[r.level]:r.level/2)*10)/10:null;
      const score=pts!=null?' · '+pts+'/'+rule.weight:'';
      const label=good?(is5?labels5[r.level]:labels[r.level]):'依据不足';
      const tint=good?(is5?tints5[r.level]:(r.level===2?'good':'hot')):'gray';
      return `<article class="stAiCriterion"><div class="spread cluster"><b>${E(r.name)}</b>${tag(label+score,tint)}</div>
      <p class="txt mt8">${E(r.reason)}</p>${evidence(job,r.evidence)}
      ${rule?`<div class="spread cluster">${btn('查看当时分档','aiRubric:'+matched,'link','book')}${btn('修订对应细则','aiTune:'+matched,'quiet','pen')}</div>`:'<p class="meta mt8">名称与本版细则未完全对应，请人工核对。</p>'}</article>`;
    }).join('')}</details>`;
 }
 function aiPanel(){
   const id=historical.id,job=aiOf(record,id),report=aiReport(job),teacher=hasReview(record,id);
   if(!job)return '';
   const status=cancelledAI(job)?'已停止':aiStates.get(job.status)||'状态待核对',gap=compareGap(record,id);
   const message=cancelledAI(job)?'已停止自动处理，仍可提交老师点评。':
     failedAI(job)&&!canRetryAI(job)?(stats.aiEnabled===false?'当前未启用 AI，仍可提交老师点评。':'本题暂时无法重试，仍可提交老师点评。'):
     job.message||(job.status==='empty'?'本题没有可用于点评的转写。请回听录音，独立判断。':failedAI(job)?'处理失败，仍可由老师点评。':'处理中，老师可以先回听和点评。');
   const modelScore=scoreOK(report?.score)?report.score+' 分':'依据不足，未估分';
   const teacherScore=teacher?scoreOK(teacher.score)?teacher.score+' 分':'仅文字':'待点评';
   const modelInfo=[job.asrModel?'转写 '+job.asrModel:'',job.reviewModel?'点评 '+job.reviewModel:'',job.at?date(job.at):'',job.attempts?'已尝试 '+job.attempts+' 次':''].filter(Boolean).join(' · ');
   const segs=list(job.segments).filter(s=>segmentById(job,s?.id)===s);
   const transcript=segs.length?`<details class="stAiSection"><summary>逐句回听 · ${segs.length} 句</summary><p class="meta">自动转写可能有误，请以原音为准。时间按整段录音计算。</p>${segs.map(lineClip).join('')}</details>`:'';
   const title=report?'AI 与老师点评':'AI 点评';
   const tools=report?(gap!=null?tag('相差 '+gap+' 分',gap?'hot':'good'):tag('独立点评','gray')):tag(status,failedAI(job)?'warn':'gray');
   const teacherBody=teacher?parseReview(teacher.text):null;
   const dims=list(report?.dimensions).filter(d=>Number.isInteger(d.level)&&d.level>=1&&d.level<=5);
   const teacherDims=Object.entries(teacherBody?.levels||{});
   const abnormal=report&&report.validity&&report.validity!=='normal';
   const flags=list(report?.flags).filter(Boolean);
   const alertInfo=abnormal?validityAlerts[report.validity]:null;
   const aiAlert=report&&(abnormal||report.capReason||flags.length)?`<div class="stAiAlert ${abnormal?'severe':''}">
     <div class="spread cluster"><b>${E(alertInfo?alertInfo[0]:'边界/限分触发')}</b>${flags.length?`<div class="cluster gap6">${flags.map(f=>tag(flagNames[f]||f,'warn')).join('')}</div>`:''}</div>
     ${report.capReason||alertInfo?.[1]?`<p class="mt8">${E(report.capReason||alertInfo[1])}</p>`:''}</div>`:'';
   const compare=report?`${aiAlert}${stDeliveryCard(report.delivery)}<div class="stAiCompare">
      <div><div class="spread"><b>AI</b><strong>${E(modelScore)}</strong></div><p class="txt">${E(report.summary)}</p>
      ${dims.length?`<div class="cluster">${dims.map(d=>tag(d.name+' '+d.level+'/5')).join('')}</div>`:''}</div>
      <div><div class="spread"><b>老师</b><strong>${E(teacherScore)}</strong></div>
      ${teacher?`<p class="txt">${E(teacherBody.text)}</p>${teacherDims.length?`<div class="cluster">${teacherDims.map(([k,v])=>tag(k+' '+v+'/4','good')).join('')}</div>`:''}`:'<p class="meta">请独立判断，老师提交后会在这里对照。</p>'}
      ${btn(teacher?'修订老师点评':'写老师点评','jumpReview','link','pen')}</div>
      </div>${dims.length&&teacherDims.length?'<p class="meta mt8">AI 能力观察分 5 档，老师分 4 档。分差仅比较本题的百分制估分。</p>':''}`:
      `<p class="txt mt8">${E(message)}</p>
      <div class="cluster">${canRetryAI(job)?btn('重试本题','aiRetry','minor sm','refresh'):''}
      ${runningAI(job)||failedAI(job)?btn('更新进度','aiStatus','quiet','refresh'):''}</div>`;
   return `<section class="card stAI"><div class="spread cluster"><h3>${title}</h3>${tools}</div>
   ${modelInfo?`<p class="meta mt8">${E(modelInfo)}</p>`:''}${compare}${transcript}
   ${report?`<details class="stAiSection" open><summary>点评依据与建议</summary>
     ${aiComments(job,'答得好的地方',report.strengths,'check')}${aiComments(job,'这次的欠缺',report.gaps,'target')}
     </details>${ruleEvidence(job,report)}${aiRewrite(job,report)}`:''}</section>`;
 }
 async function reloadAI(){
   if(!active()||page!=='audit'||!record||refreshingAI)return;
   const previous=record,id=historical.id;
   refreshingAI=true;
   try{
     const fresh=await api('/records/'+idUrl(previous.id)).catch(e=>{
       if(e.message==='无此作答')return null;
       throw e;
     });
     if(page!=='audit'||previous!==record||!active()||historical.id!==id)return;
     if(!fresh){
       records=records.filter(x=>x.id!==previous.id);feedback=feedback.filter(f=>f.recordId!==previous.id);
       record=null;historical=null;reviewDraft={};page='qa';close();draw();notify('该作答已撤回，无法继续查看。',true);return;
     }
     // Preserve local review fields and the original optimistic-lock timestamp.
     if(JSON.stringify(fresh.ai)!==JSON.stringify(record.ai)){
       record.ai=fresh.ai;
       const block=$('stAI');
       if(block)block.innerHTML=aiPanel();
       else if(!changedReview())draw(true);
     }
   }finally{refreshingAI=false}
 }
 async function openRuleForEdit(index){
   const title=historical.rubric.rules[index]?.title;
   if(!title)return;
   await goQ(historical.id,'audit');
   if(page!=='question')return;
   const target=q.rubric.rules.findIndex(r=>r.title===title);
   if(target<0)return notify('新版观察点已修改，请先核对对应条目。');
   locateRule(target);editFields(String(target));
 }
 function aiIssue(r,id,mode){
   const job=aiOf(r,id);
   if(mode===4)return !!aiReport(job);
   if(mode===5)return failedAI(job);
   return compareGap(r,id)>0;
 }
 function qaScoreBadge(r){
   const tScores=r.qs.map(id=>hasReview(r,id)?.score).filter(scoreOK);
   const aScores=r.qs.map(id=>aiReport(aiOf(r,id))?.score).filter(scoreOK);
   const primary=tScores.length?tScores:aScores;
   if(!primary.length)return '';
   const avg=Number((primary.reduce((a,b)=>a+b,0)/primary.length).toFixed(1));
   const tone=avg>=75?'good':avg>=60?'':avg>=45?'hot':'warn';
   return `<span class="stQaScore ${tone} nums"><b>${avg}</b><small>分</small></span>`;
 }
 function qa(){
   if(!active())return dormant('点评质检');
   const filtered=records.filter(r=>(!qaMember||r.studentId===qaMember)&&(!qaById||r.qs.includes(qaById))&&(!check||(check===1?missing(r).length:check===2?!missing(r).length:check===3?feedbackFor(r).length:r.qs.some(id=>(!qaById||qaById===id)&&aiIssue(r,id,check)))));
   const jobs=records.flatMap(r=>list(r.ai));
   const flags=jobs.length?['AI 已评','AI 失败','有分差']:[];
   const label=jobs.length?'AI 已评 '+jobs.filter(aiReport).length+' 题 · 处理中 '+jobs.filter(runningAI).length+' 题 · 失败 '+jobs.filter(failedAI).length+' 题':stats.aiEnabled?'AI 点评已开启':'老师独立点评';
   return lead('点评质检',btn('刷新录音','refresh','outline','refresh'),label+'。模考按题核对。')+
    `<section class="card dList">${qaById?`<div class="info spread cluster mb"><b>${E(qaById)} · ${E(qTitle(qaById))}</b>${btn('全部题目','qa','link')}</div>`:''}
    ${qaMember?`<div class="info spread cluster mb"><b>${E(records.find(r=>r.studentId===qaMember)?.name||'已选考生')} 的作答</b>${btn('全部考生','qa','link')}</div>`:''}
    <div class="spread tools stQaTools">${tabs(['全部','待老师评','老师已评','收到反馈',...flags],check,'check')}${searchBox('考生用户名、题号或题目',qaQuery)}</div>
    ${filtered.map(r=>{
      const n=feedbackFor(r).length,i=qaById?r.qs.indexOf(qaById):check>=4?r.qs.findIndex(id=>aiIssue(r,id,check)):firstOpen(r);
      return `<div data-find="${E([r.name,r.studentId,...r.qs,...r.qs.map(qTitle)].join(' '))}">${listItem(r.name+'　'+r.qs.map(qTitle).join(' / '),audioStamp(r)+(n?' · '+n+' 条反馈':'')+' · '+aiBrief(r),'audit:'+r.id+':'+i,reviewedTag(r),qaScoreBadge(r)+I('next',17))}</div>`;
    }).join('')}${filtered.length?noRows():empty(records.length?'当前筛选下没有作答':'还没有收到考生录音','headphones')}</section>`;
 }
 function audit(){
   const x=historical,r=record,v=hasReview(r,x.id),msgs=feedbackFor(r),a=x.rubric;
   return `<div class="rgPage stAudit">${back('点评质检','backQa')}
   ${lead(r.name+' 的'+recordLabel(r)+'作答',reviewedTag(r),[date(r.createdAt,true),'录音 '+fmt(r.duration),r.studentId].join(' · '))}
   ${r.mode==='mock'?`<div class="stRecordTabs">${tabs(r.qs.map((id,i)=>'第 '+(i+1)+' 题'+(hasReview(r,id)?' · 已评':'')),current,'part')}</div>`:''}
   <div class="dCols"><div class="col">
   <section class="card stAudio"><div class="spread cluster"><div class="row gap6">${kindTag(x)}<h3>${E(x.topic)}</h3></div>${btn('弹窗看题','originalStem','link','book')}</div><p class="meta mt8">${E(x.id)} · ${E(x.cat)} · V${E(x.version)} · ${E(x.challenge)}</p>
    <audio id="studAudio" controls controlsList="nodownload" preload="metadata" src="./api/audio/${idUrl(r.id)}?studio=1"></audio><p class="meta bad" id="stAudioError" hidden>无法播放这条录音，可能已撤回或设备不支持此格式。</p>
    <div class="spread cluster">${r.mode==='mock'?r.marks.length===r.qs.length?btn('约 '+fmt(r.marks[current])+' 起听本题','locate','link','play'):'<span class="meta">整场录音 · 无分段标记</span>':'<span class="meta">原始录音</span>'}${btn('在点评里标记时间','stamp','quiet','pin')}</div></section>
    <details class="card stStemCard" open><summary><span class="row gap6">${I('book',16)} 题干原文</span></summary><p class="stStemText">${E(x.body)}</p></details>
    ${msgs.length?`<section class="card casePick"><h3>考生反馈</h3>${msgs.map(m=>`<p class="txt mt8">${E(m.text)}</p><p class="meta">${E(date(m.at,true))}</p>`).join('')}</section>`:''}
    <div id="stAI">${aiPanel()}</div>
    <section class="card stReview"><div class="spread cluster"><h3>${v?'修订老师点评':'给考生的点评'}</h3>${tag('提交后考生可见','good')}</div>
    ${v?`<p class="meta mt8">上次由 ${E(v.by)} 于 ${E(date(v.at,true))} 提交</p>`:''}
    <p class="meta mt8">指出做得好的原话和原因，再选一处具体不足，给出下一次可以怎么说。</p>
    <textarea maxlength="4700" rows="8" id="stComment" aria-label="老师点评" placeholder="在录音的哪一句，你听到了什么？有什么地方可以再具体一点？">${E(parseReview(v?.text).text)}</textarea>
    ${abilityPanel(parseReview(v?.text).levels)}
    <div class="spread cluster"><label class="row" for="stMark">练习估分 <input id="stMark" type="number" min="0" max="100" step="1" placeholder="可选" value="${E(v?.score??'')}"> / 100</label>${btn('提交点评','review','btn','send')}</div>
    <p class="meta mt8">可直接提交文字，也可在评分表勾选各项后填入估分。</p></section>
    <section class="card"><h3>这道题的细则需要修订？</h3><p class="meta mt8">本次按 V${E(x.version)} 点评。修订从最新的 V${E(findQ(x.id).version)} 开始，不改变本次记录。只带入题目细则，请勿将考生原话或 AI 评语写入长期版本。</p>${btn('从这次质检进入打磨','tuneFromRecord','link mt8','pen')}</section>
   </div><aside class="col rgSide"><section class="card rgIdea"><h3>按作答时的 V${E(x.version)} 判断</h3><p>${E(a.focus)}</p><details><summary>查看判分边界</summary><p>${E(a.boundary)}</p><p>${E(a.scoring)}</p><p>${E(a.decision)}</p></details></section>
   <section class="card"><div id="stScoring">${scoreCard(a,reviewScores,'grade')}</div>${btn('填入点评估分','useScore','minor mt full','check')}</section></aside></div></div>`;
 }
 function feedbackView(){
   if(!active())return dormant('考生反馈');
   const rows=feedback.filter(x=>!kind||x.kind===(kind===1?'review':'feature'));
   return lead('考生反馈','','点评意见可直接回到对应录音核对。')+
    `<section class="card"><div class="spread tools">${tabs(['全部','点评意见','功能建议'],kind,'kind')}${searchBox('搜考生或反馈内容')}</div>
    ${rows.map(f=>`<article class="stMessage" data-find="${E([f.name,f.studentId,f.text].join(' '))}"><div class="spread cluster"><div class="row">${tag(f.kind==='review'?'点评意见':'功能建议',f.kind==='review'?'hot':'purple')}<b>${E(f.name)}</b><small class="meta">${E(date(f.at,true))}</small></div>${f.recordId&&findR(f.recordId)?btn('查看录音和点评','audit:'+f.recordId,'link','headphones'):''}</div><p class="txt mt8">${E(f.text)}</p></article>`).join('')}${rows.length?noRows():empty('暂时没有收到相关反馈','message')}</section>`;
 }
 const registerPath=role=>location.origin+(window.kklBase||'')+(role==='teacher'?'/studio':'/')+'#register';
 const inviteLinkUrl=code=>location.origin+(window.kklBase||'')+'/?invite='+encodeURIComponent(code);
 async function copyTextOrSheet(url,title,okMsg){
   try{await navigator.clipboard.writeText(url);notify(okMsg)}
   catch{
     sheet(title,`<p class="meta">按住下方链接或选中复制。</p><p class="stHash mt8">${E(url)}</p>`,btn('关闭','close','outline'));
   }
 }
 async function copyRegistration(role){
   if(!['teacher','student'].includes(role)||pending)return;
   if(role==='student'&&!active())return notify('当前尚未开放考生注册。',true);
   const url=registerPath(role),label=role==='student'?'考生':'老师';
   return copyTextOrSheet(url,label+'注册链接','已复制'+label+'注册链接');
 }
 function registrationCard(role){
   const teacher=role==='teacher',open=!pending&&(teacher||active()),name=teacher?'教研老师':'考生';
   if(!teacher){
     const liveCount=inviteLinks.filter(x=>x.active).length;
     return `<section class="card stRegistration">
      <div class="row"><span class="stamp">${I('phone',20)}</span><div class="grow"><h3>考生邀请链接</h3>
        <p class="meta">${open?'每条链接默认限 100 人注册，满员自动失效，未持有效链接无法注册。':'开启试用后可生成考生邀请链接。'}</p></div></div>
      ${open?`<div class="spread cluster mt8"><span class="meta">当前有效链接 ${liveCount} 条</span>${btn('生成邀请链接','newInviteLink','btn sm','plus')}</div>`:btn('查看试用批次','cycle','link mt8','calendar')}
     </section>`;
   }
   const teacherOn=stats.teacherSignupEnabled!==false;
   return `<section class="card stRegistration">
    <div class="spread cluster"><div class="row"><span class="stamp">${I('users',20)}</span><div class="grow"><h3>${name}注册 ${tag(teacherOn?'开放中':'已停用',teacherOn?'good':'warn')}</h3>
      <p class="meta">${teacherOn?'老师自行申请，管理员核实身份后开通。':'已关闭教研自主注册链接，外部人员无法提交申请。'}</p></div></div>
      ${admin?btn(teacherOn?'停用链接':'重新开放','toggleTeacherSignup',teacherOn?'quiet sm':'minor sm'):''}</div>
    ${teacherOn?`<div class="row stEntry"><span class="grow">${E(registerPath(role))}</span>${btn('复制链接','registerLink:'+role,'minor sm','copy',`aria-label="复制${name}注册链接"`)}</div>`:'<p class="meta mt8">如链接曾暴露，停用即可阻断新申请；需要邀请新老师时可随时重新开放或使用旧版登录码。</p>'}
   </section>`
 }
 async function loadInviteLinks(){
   if(!active()||pending){inviteLinks=[];return}
   const rows=await api('/invite-links').catch(()=>[]);
   if(Array.isArray(rows))inviteLinks=rows;
 }
 function inviteLinksPanel(){
   if(!active()||pending)return '';
   return `<section class="card stInviteLinks">
    <div class="spread cluster"><div><h3>考生邀请链接管理</h3><p class="meta mt8">每条链接按上限计数，满员后自动失效；如发现外传可立即停用。</p></div>${btn('生成邀请链接','newInviteLink','btn sm','plus')}</div>
    ${inviteLinks.length?`<div class="stLinkList">${inviteLinks.map(x=>{
      const url=inviteLinkUrl(x.code),pct=Math.min(100,Math.round(x.usedCount*100/Math.max(1,x.maxUses)));
      const badge=x.revokedAt!=null?tag('已停用','warn'):x.remaining<=0?tag('已满员','gray'):tag('有效中','good');
      return `<article class="stLinkRow">
       <div class="spread cluster"><div class="row gap6">${badge}<strong>${E(x.label||'考生邀请链接')}</strong><span class="meta nums">已注册 ${E(x.usedCount)} / ${E(x.maxUses)} 人</span></div>
        <div class="actions">${x.active?btn('复制链接','copyInviteLink:'+x.id,'minor sm','copy')+btn('停用','revokeInviteLink:'+x.id,'quiet sm'):'<span class="meta">'+(x.revokedAt!=null?'已于 '+E(date(x.revokedAt))+' 停用':'名额已用完')+'</span>'}</div></div>
       <div class="stLinkBar" aria-hidden="true"><i style="width:${pct}%"></i></div>
       <div class="row stEntry"><span class="grow">${E(url)}</span></div>
       <p class="meta mt8">由 ${E(x.createdBy)} 创建于 ${E(date(x.createdAt,true))}</p>
      </article>`;
    }).join('')}</div>`:empty('还没有生成考生邀请链接，点右上角「生成邀请链接」创建 100 人限额链接。','link')}
   </section>`;
 }
 function newInviteLinkModal(){
   if(!active()||pending)return notify('请管理员先开启试用批次',true);
   sheet('生成考生邀请链接',
    `<p class="info">考生必须通过有效邀请链接才能注册。达到人数上限后链接自动失效，也可随时在工作台手动停用。</p>
     <label for="stLinkLabel">备注名称（可选）</label><input id="stLinkLabel" maxlength="40" placeholder="例如：2026春季一班 / 微信群1">
     <label for="stLinkMax">可注册人数上限</label><input id="stLinkMax" type="number" min="1" max="1000" step="1" value="100" inputmode="numeric">
     <p class="meta mt8">默认 100 人，范围 1 至 1000 人。</p>`,
    btn('取消','close','outline')+btn('确认生成','createInviteLink','btn','plus'));
 }
 async function createInviteLinkAction(){
   if(!active()||pending)return;
   const maxUses=Number($('stLinkMax')?.value);
   if(!Number.isInteger(maxUses)||maxUses<1||maxUses>1000)return notify('人数上限请填写 1 至 1000 的整数',true);
   const label=($('stLinkLabel')?.value||'').trim();
   const created=await api('/invite-links',{maxUses,label});
   inviteLinks=[created,...inviteLinks.filter(x=>x.id!==created.id)];
   const url=inviteLinkUrl(created.code);
   draw(true);
   sheet('邀请链接已生成',
    `<p class="info">限 <b>${E(created.maxUses)}</b> 人注册，满员自动失效${created.label?' · '+E(created.label):''}。</p>
     <p class="stHash mt8">${E(url)}</p>
     <p class="meta mt8">可将此链接发给班级学员；后续可在「成员管理」查看已注册人数或随时停用。</p>`,
    btn('关闭','close','outline')+btn('复制邀请链接','copyInviteLink:'+created.id,'btn','copy'));
 }
 function revokeInviteLinkConfirm(linkId){
   const item=inviteLinks.find(x=>x.id===linkId);
   if(!item||!item.active)return;
   confirm('停用这条邀请链接？',
    `<p class="txt"><b>${E(item.label||'考生邀请链接')}</b> · 已注册 ${E(item.usedCount)} / ${E(item.maxUses)} 人</p>
     <p class="info mt8">停用后该链接立即失效，未注册的人无法再使用它注册。已注册的考生账号不受影响。</p>`,
    'doRevokeInviteLink:'+linkId,'确认停用',true);
 }
 async function doRevokeInviteLink(linkId){
   await api('/invite-links/revoke',{id:linkId});
   inviteLinks=inviteLinks.map(x=>x.id===linkId?{...x,active:false,revokedAt:Date.now()}:x);
   close();draw(true);notify('已停用该邀请链接');
 }
 async function loadMembers(){
   if(!admin||pending)return;
   const result=await api('/accounts');
   if(!Array.isArray(result))throw Error('成员列表暂不可用，请刷新后重试。');
   members=result.filter(m=>Object.hasOwn(memberRoles,m.role)&&(m.role!=='student'||active()));
   stats.pendingTeachers=members.filter(m=>m.role==='pending').length;
 }
 function teacherRequests(){
   const waiting=members.filter(m=>m.role==='pending');
   if(!waiting.length)return '';
   return `<section class="card stRequests">
    <div class="row"><h3>老师申请</h3>${tag(waiting.length+' 人待审核','hot')}</div>
    <p class="meta mt8">用户名由申请人填写，请先向老师本人核实。通过后可听取考生录音、查看反馈和发布细则。</p>
    ${waiting.map(m=>`<article class="stRequest spread cluster">
     <div class="grow"><strong>${E(accountName(m))}</strong><p class="meta">申请时间　${E(date(m.createdAt,true))}</p></div>
     <div class="actions">${btn('拒绝','memberDecision:reject:'+m.id,'quiet sm')}${btn('通过','memberDecision:approve:'+m.id,'btn sm','check')}</div></article>`).join('')}
   </section>`
 }
 function decideTeacher(action,id){
   if(!admin||pending||page!=='invite'||!['approve','reject'].includes(action))return;
   const applicant=members.find(m=>m.id===id&&m.role==='pending');if(!applicant)return;
   const name=accountName(applicant),allow=action==='approve';
   confirm(allow?'确认是本次教研老师？':'拒绝这份申请？',
    `<p class="txt">申请账号　<b>${E(name)}</b></p><p class="meta mt8">申请于 ${E(date(applicant.createdAt,true))}</p>
     <p class="info mt">${allow?'请先联系老师本人核对用户名。通过后，该账号可以登录工作台、回听考生录音、查看反馈和发布细则。':'这个账号将无法进入工作台，请核对申请人后再拒绝。'}</p>`,
     'applyDecision',allow?'已核实，允许加入':'确认拒绝',!allow);
   approval={id,action,name};
 }
 async function applyDecision(){
   if(!admin||pending||page!=='invite'||!approval||!dialog.open)return;
   const {id,action,name}=approval;
   if(!members.some(m=>m.id===id&&accountName(m)===name&&m.role==='pending'))return;
   // Do not resubmit on close, on double click, or if this application is no longer pending.
   approval=null;
   try{
    await api('/accounts/'+action,{id});
   }catch(error){
    if(error.expired)throw error;
    close();
    await loadMembers();draw(true);
    throw error
   }
   close();
   if(action==='approve')members=members.map(m=>m.id===id?{...m,role:'teacher'}:m);
   else members=members.filter(m=>m.id!==id);
   stats.pendingTeachers=members.filter(m=>m.role==='pending').length;
   draw(true);
   notify(action==='approve'?name+' 已通过审核，可登录工作台。':'已拒绝 '+name+' 的申请。');
 }
 const memberPageSize=30;
 function memberQuotaCell(m){
   if(m.role!=='student')return '<span class="meta">—</span>';
   const q=m.quota;
   if(!q||!Number.isFinite(q.limit)||q.limit<=0)return '<span class="meta">0 / 120</span>';
   const used=Math.max(0,Math.floor(q.used||0)),limit=Math.floor(q.limit);
   const rem=Math.max(0,limit-used),pct=Math.min(100,Math.round(used*100/limit));
   const cls=rem<=0?'full':pct>=75?'near':used>0?'':'idle';
   const status=rem<=0?tag('已用完','warn'):pct>=75?tag('余 '+rem,'hot'):'';
   return `<div class="stMemberQuota ${cls}" title="今日已用 ${used} / ${limit} 题次，剩余 ${rem} 题次，次日 00:00 重置">
    <div class="stMemberQuotaTop nums"><b>${used}</b><span>/ ${limit}</span>${status}</div>
    <div class="stMemberQuotaBar" aria-hidden="true"><i style="width:${pct}%"></i></div></div>`;
 }
 function accountRows(){
   const key=memberQuery.normalize('NFKC').trim().toLowerCase();
   const qUsed=m=>m.role==='student'&&m.quota?Number(m.quota.used||0):0;
   const qRatio=m=>m.role==='student'&&m.quota&&m.quota.limit?qUsed(m)/m.quota.limit:0;
   const byQuota=memberSort===0&&memberScope!==2;
   const filtered=members.filter(m=>m.role!=='pending'&&
     (!memberScope||(memberScope===1?m.role==='student':m.role==='teacher'||m.role==='admin'))&&
     (!key||[accountName(m),m.name,m.id,memberRoles[m.role]].join(' ').normalize('NFKC').toLowerCase().includes(key)))
    .sort((a,b)=>{
      if(byQuota){
        const diff=qRatio(b)-qRatio(a)||qUsed(b)-qUsed(a);
        if(diff)return diff;
      }
      return (b.lastLoginAt||0)-(a.lastLoginAt||0)||(b.createdAt||0)-(a.createdAt||0);
    });
   if(!filtered.length)return empty(key?'没有匹配的成员':'暂时没有这类成员','users');
   const pages=Math.ceil(filtered.length/memberPageSize);
   memberPage=Math.min(memberPage,pages-1);
   const from=memberPage*memberPageSize;
   const byUser=new Map();
   records.forEach(r=>byUser.set(r.studentId,(byUser.get(r.studentId)||0)+1));
   return `<div class="stMemberHead" aria-hidden="true"><span>用户名</span><span>身份</span><span>今日额度${byQuota?' ↓':''}</span><span>最近登录${byQuota?'':' ↓'}</span><span>注册时间</span><span>作答</span><span>操作</span></div>
    ${filtered.slice(from,from+memberPageSize).map(m=>{
      const n=byUser.get(m.id)||0;
      const canRemove=admin&&m.role!=='admin'&&m.id!==ctx.id;
      return `<article class="stMemberRow">
       <div class="stMemberName"><strong>${E(accountName(m))}</strong>${m.id===ctx.id?tag('我','good'):''}${m.username?'':tag('旧码','gray')}</div>
       <div>${tag(memberRoles[m.role],m.role==='admin'?'purple':m.role==='teacher'?'':'gray')}</div>
       <div>${memberQuotaCell(m)}</div>
       <time class="meta"><span>最近登录　</span>${E(m.lastLoginAt?date(m.lastLoginAt,true):'暂无记录')}</time>
       <time class="meta"><span>注册时间　</span>${E(date(m.createdAt,true))}</time>
       <div>${m.role==='student'?(n?btn(n+' 次','byMember:'+m.id,'link','headphones',`aria-label="查看 ${E(accountName(m))} 的 ${n} 次作答"`):'<span class="meta">未作答</span>'):'<span class="meta">—</span>'}</div>
       <div>${canRemove?btn('下线','removeMember:'+m.id,'quiet sm stDangerLink'):'<span class="meta">—</span>'}</div>
      </article>`
    }).join('')}
    <div class="stPagination spread cluster"><span class="meta">共 ${filtered.length} 人 · 北京时间 · 额度次日 00:00 重置</span>${pages>1?`<div class="row">${btn('上一页','memberPage:'+(memberPage-1),'quiet','',memberPage?'':'disabled')}<span class="meta">${memberPage+1} / ${pages}</span>${btn('下一页','memberPage:'+(memberPage+1),'link','',memberPage<pages-1?'':'disabled')}</div>`:''}</div>`
 }
 function membersPanel(){
   return `<section class="card stDirectory">
    <div class="spread tools">${tabs(['全部成员','考生','教研团队'],memberScope,'memberRole')}<div class="cluster gap6">${memberScope!==2?choice(['按今日额度 ↓','按最近登录 ↓'],memberSort,'memberSort'):''}${searchBox('搜用户名或编号',memberQuery)}</div></div>
    <div id="stMembers">${accountRows()}</div>
   </section>`
 }
 function invite(){
   if(pending)return dormant('成员管理');
   return lead('成员管理',admin?btn('刷新成员','refresh','outline','refresh'):'','当前登录 · '+accountName(ctx)+' · '+teacherLabel)+
   `<div class="col">
    ${admin?teacherRequests():''}
    ${!ctx.username?`<section class="card stBind spread cluster"><div class="grow"><h3>设置自己的登录账号</h3><p class="meta">今后使用用户名和密码登录，保留已有工作记录。</p></div>${btn('设置用户名和密码','bindAccount','minor sm','user')}</section>`:''}
    <div class="diffGrid stInvite">${registrationCard('student')}${registrationCard('teacher')}</div>
    ${inviteLinksPanel()}
    ${admin?membersPanel():''}
    ${admin||active()?`<details class="stLegacy"><summary>旧版登录码</summary><p class="meta mt8">仅供仍使用旧版的成员。登录后可以设置用户名和密码。</p>
      <div class="cluster mt8">${active()?btn('生成考生登录码','issue:student','outline sm','plus'):''}${admin?btn('生成老师登录码','issue:teacher','outline sm','plus'):''}</div></details>`:''}
   </div>`;
 }
 function showInvite(role){
   if(role==='teacher'&&!admin)return;
   if(role==='student'&&!active())return notify('请管理员先开启试用批次',true);
   issuedRole=role;issued=[];inviteCycle=stats.cycleId;
   const target=role==='teacher'?'老师':'考生';
   sheet('生成旧版'+target+'登录码',
    `<p class="info">${role==='teacher'?'此码可直接访问考生录音、反馈和发布权限，仅限已核实身份的教研成员使用。':'每个登录码对应一位考生。考生设置用户名和密码后，原登录码失效。'}</p>
     <label for="stCount">人数</label><input type="number" id="stCount" min="1" max="100" step="1" value="1" inputmode="numeric"><p class="meta mt8">每次最多 100 人，仅在生成后显示一次。</p>`,
    btn('取消','close','outline')+btn('生成'+target+'登录码','create','btn'));
 }
 function issuedPanel(){
   const teacher=issuedRole==='teacher',name=teacher?'老师':'考生';
   const url=location.origin+(window.kklBase||'')+(teacher?'/studio':'/');
   sheet('已生成 '+issued.length+' 个'+name+'登录码',
    `<p class="info">每个登录码仅限本人使用，关闭后无法再次查看。</p><p class="meta mt8">${teacher?'工作台':'考生'}入口 · ${E(url)}</p>
    ${issued.map((code,i)=>`<div class="stCode spread"><span class="meta">${pad(i+1)}</span><code class="grow">${E(code)}</code>${btn('复制登录信息','copy:'+i,'link','copy')}</div>`).join('')}`,btn('关闭','close','outline'));
 }
 function consents(){
   if(!admin)return empty('仅管理员可查看');
   if(!active())return dormant('同意记录');
   return lead('同意记录',tag(receipts.length+' 份','good'),'仅展示当前有效授权。考生撤回或测试结束后，关联记录将清理。')+
   `<section class="card"><div class="spread tools"><h3>按考生回溯</h3>${searchBox('搜考生用户名或说明版本')}</div>
   ${receipts.map((c,i)=>`<div data-find="${E([c.name,c.studentId,c.version].join(' '))}">${listItem(c.name+' · '+c.studentId,date(c.at,true)+' 同意　·　'+c.version,'receipt:'+i,tag('已同意','good'))}</div>`).join('')}${receipts.length?noRows():empty('还没有生效的同意记录','shield')}</section>`;
 }
 function showReceipt(i){
   if(!admin)return;
   const c=receipts[i];
   const aiChoice=c.aiAccepted===true?'已同意 AI 处理':c.aiAccepted===false?'未同意 AI 处理':'无 AI 授权记录';
   const aiInfo=`<div class="rule"></div><div class="spread cluster"><h3>AI 授权选择</h3>${tag(aiChoice,c.aiAccepted===true?'good':'gray')}</div>
   ${c.aiAt?`<p class="meta mt8">选择时间 · ${E(date(c.aiAt,true))}（北京时间）</p>`:''}
   ${c.aiVersion?`<p class="meta mt8">说明版本 · ${E(c.aiVersion)}</p>`:''}
   ${c.aiDocument?`<p class="info txt mt8">${E(c.aiDocument)}</p>`:''}
   ${c.aiHash?`<p class="meta mt">AI 说明校验值</p><code class="stHash">${E(c.aiHash)}</code>`:''}`;
   sheet('同意时的说明原文',
    `<dl class="metaGrid">${[['考生',c.name],['考生编号',c.studentId],['同意时间（北京时间）',date(c.at,true)],['保留期限',c.endAt?'原说明截止 '+date(c.endAt,true)+'（北京时间）':'测试目的完成或测试结束时清理，最迟在正式上线前。考生可提前撤回。'],['说明版本',c.version],['状态','已同意']].map(([k,v])=>`<div><dt>${E(k)}</dt><dd>${E(v)}</dd></div>`).join('')}</dl>
    <div class="info txt">${E(c.document)}</div><p class="meta mt">说明校验值</p><code class="stHash">${E(c.hash)}</code>${aiInfo}`,btn('终止该考生测试','revoke:'+i,'danger')+btn('关闭','close','outline'),true);
 }
 const fmtMs=ms=>Number.isFinite(ms)?(ms>=1000?(ms/1000).toFixed(1)+'s':ms+'ms'):'—';
 const fmtSize=n=>!Number.isFinite(n)?'—':n>=1048576?(n/1048576).toFixed(1)+'MB':Math.round(n/1024)+'KB';
 function traceCards(){
   if(!traces.length)return empty('还没有练习全链路 Trace 记录','history');
   return traces.map(r=>{
     const findText=[r.studentName,r.recordId,...r.qs,...r.tasks.map(t=>[t.status,t.problem||'',t.asrModel||'',t.reviewModel||''].join(' '))].join(' ');
     const recExists=!!findR(r.recordId);
     return `<article class="stTraceCard" data-find="${E(findText)}">
      <div class="spread cluster">
       <div class="row gap6"><b>${E(r.studentName)}</b>${tag(r.mode==='mock'?'模考':'单题','gray')}<span class="meta nums">${E(date(r.createdAt,true))} · 录音 ${fmt(r.duration)} · ${fmtSize(r.size)}</span></div>
       <div class="row gap6"><code class="meta">${E(r.recordId.slice(0,10))}</code>${recExists?btn('查看质检','audit:'+r.recordId+':0','link','headphones'):''}</div>
      </div>
      <div class="stTraceTasks">${r.tasks.map(t=>{
        const tr=t.trace||{},st=t.status==='none'?'未启用AI':aiStates.get(t.status)||t.status;
        const tone=t.status==='ready'?'good':t.status==='failed'?'warn':t.status==='none'?'gray':'hot';
        const steps=[
          `提交`,
          tr.asrQueueMs!=null?`转写排队 ${fmtMs(tr.asrQueueMs)}`:'',
          tr.asrMs!=null?`语音转写 ${fmtMs(tr.asrMs)}${t.segmentCount?' ('+t.segmentCount+'句)':''}`:(t.segmentCount?`已转写 ${t.segmentCount}句`:''),
          tr.reviewQueueMs!=null?`点评排队 ${fmtMs(tr.reviewQueueMs)}`:'',
          tr.reviewMs!=null?`AI点评 ${fmtMs(tr.reviewMs)}`:'',
          tr.totalMs!=null?`总耗时 ${fmtMs(tr.totalMs)}`:''
        ].filter(Boolean);
        return `<div class="stTraceRow">
         <div class="spread cluster"><div class="row gap6"><strong>${E(t.qid)}</strong><span class="meta">V${E(t.version||1)}</span>${tag(st,tone)}${scoreOK(t.score)?tag(t.score+' 分',''):''}${t.problem?tag(t.problem,'warn'):''}${t.retries?tag('自动重试 '+t.retries+' 次','gray'):''}</div>
          <span class="meta">${E([t.asrModel,t.reviewModel].filter(Boolean).join(' · '))}</span></div>
         ${steps.length>1?`<div class="stTraceFlow nums">${steps.map(s=>`<span>${E(s)}</span>`).join('<i>→</i>')}</div>`:'<p class="meta mt8">历史记录暂无细分毫秒耗时（新提交录音将完整记录各阶段耗时）。</p>'}
         ${t.flags?.length||t.validity&&t.validity!=='normal'?`<div class="cluster gap6 mt8">${t.validity&&t.validity!=='normal'?tag('异常:'+t.validity,'warn'):''}${t.flags.map(f=>tag(flagNames[f]||f,'hot')).join('')}</div>`:''}
        </div>`;
      }).join('')}</div>
     </article>`;
   }).join('')+noRows();
 }
 function eventsView(){
   const isTrace=historyScope===2;
   const rows=historyScope===1?events.filter(ev=>/登录|注册|账号|绑定|设置用户名|教研申请|下线|邀请链接/.test(ev.action)):events;
   return lead('操作记录',btn('刷新','refresh','outline','refresh'),isTrace?'最近 100 次练习提交的全链路 Trace（转写/点评各阶段耗时与异常排查）':'最近 200 条操作与登录审计 · 北京时间')+
   `<section class="card"><div class="spread tools">${tabs(['全部操作','登录与账号','练习全链路 Trace'],historyScope,'historyScope')}${searchBox(isTrace?'搜考生、题号、录音编号、状态或错误码':'搜用户名、操作或对象')}</div>
   ${isTrace?traceCards():(rows.map(ev=>`<article class="spread cluster stEvent" data-find="${E([ev.by,ev.action,ev.target].join(' '))}"><div class="grow"><div class="cluster"><b>${E(ev.by)}</b> ${tag(ev.action,'gray')}</div>${ev.target?`<p class="meta mt8">${E(ev.target)}</p>`:''}</div><time class="meta">${E(date(ev.at,true))}</time></article>`).join('')+(rows.length?noRows():empty('暂无操作记录','history')))}</section>`;
 }
 function changedReview(){
   if(page!=='audit'||!record||!historical||!$('stComment'))return false;
   const v=hasReview(record,historical.id);
   return reviewText()!==(v?.text||'')||$('stMark').value!==String(v?.score??'');
 }
 function confirmLeave(){
   return (!modified()&&!changedReview())||window.confirm('有尚未提交的修改，离开后将丢失。确定离开吗？');
 }
 const identity=r=>[r.cycleId||'',+!!r.active,+!!r.ended].join(':');
 function clearSampleData(){
   // Invalidate any in-flight response belonging to an earlier cohort.
   phase++;close();retake=null;clearExcerpt();
   const el=root.querySelector('#studAudio');if(el){el.pause();el.removeAttribute('src');el.load()}
   if(page==='audit')page='qa';
   if(origin==='audit')origin='tune';
   closingId=null;readyToEnd=false;inviteCycle=null;
   members=[];inviteLinks=[];memberQuery='';memberScope=0;memberSort=0;memberPage=0;historyScope=0;
   records=[];receipts=[];feedback=[];events=[];traces=[];record=null;historical=null;issued=[];reviewScores=[];reviewDraft={};trialRecordId='';trialResult=null;trialRunning=false;trialLeftVer=0;trialRightKey='';
    qaQuery='';qaById='';qaMember='';kind=0;check=0;
   clearTimeout(toastTimer);flash.className='';flash.textContent='';
 }
 function applyCycle(result,force=false){
   const changed=force||pending||(stats.active!==undefined&&identity(result)!==identity(stats));
   if(changed){
     clearSampleData();verification=null;
     stats={days:[],records:0,feedback:0,minutes:0,consents:0,students:0,reviewed:0,operator:stats.operator,contact:stats.contact};
   }
   pending=false;
   if(result.ended&&result.remaining){
     verification={removed:result.removed||verification?.removed,remaining:result.remaining,verified:result.verified};
   }
   stats={...stats,...result};
   if(changed)draw(true);
 }
 async function sync(){
   const summary=await api('/summary');
   applyCycle(summary);
   const [list,recs,msgs,links]=await Promise.all([api('/questions'),active()?api('/records'):[],active()?api('/feedback'):[],active()?api('/invite-links').catch(()=>[]):[]]);
   questions=list;records=recs;feedback=msgs;inviteLinks=Array.isArray(links)?links:[];refreshed=Date.now();
 }
 async function watch(){
   if(stopped||watching)return;
   watching=true;
   try{
     const result=await api('/me');
     if(!result||!Object.hasOwn(result,'user')||(result.user!==null&&(!result.user?.id||!result.user?.role)))throw Error('工作台连接中断');
     if(result.user?.id!==ctx.id||result.user?.role!==ctx.role){window.stopStudio();location.reload();return}
     if(pending||identity(result)!==identity(stats)){
       const {active:open,ended,cycleId,startAt,endAt,endedAt}=result;
       applyCycle({active:open,ended,cycleId,startAt,endAt,endedAt});
       await sync();
       if(page==='invite'&&admin)await loadMembers();
       draw(true);
       notify(active()?'当前试用已同步':'已清空本页考生信息。');
     }else if(active()&&!busy&&!dialog.open&&page==='audit'&&runningAI(aiOf(record,historical?.id))){
       try{await reloadAI()}catch(e){if(!e.expired)notify('未能更新 AI 进度，可稍后重试。',true)}
     }
   }catch(error){
     if(stopped||error.expired)return;
     // If the server cannot confirm that this cohort is still open, hide cached student data.
     if(active()){
       clearSampleData();pending=true;stats={...stats,days:[],records:0,feedback:0,minutes:0,consents:0,students:0,reviewed:0};
       draw(true);notify('暂时无法确认试用状态，已清空本页考生信息。',true);
     }
   }finally{watching=false}
 }
 function monitor(){
   if(stopped)return;
   clearTimeout(watchTimer);watchTimer=setTimeout(async()=>{await watch();monitor()},15000);
 }
 function monitorOnFocus(){if(!stopped&&!document.hidden)watch()}
 async function getQ(id,version){
   return await api('/questions/'+idUrl(id)+(version?'?version='+idUrl(version):''));
 }
 async function goQ(id,from='bank',version=0,tab=0){
   if(!confirmLeave())return;
   const updated=await getQ(id,version);
   if(!version){
     const x=findQ(id);if(x){x.version=updated.version;x.live=updated.live}
   }
   origin=from;section=tab;q=updated;page='question';selected=1;probe=0;better=false;draft=null;trialScores=[];trialResult=null;trialRunning=false;
    trialLeftVer=0;trialRightKey='';verCache=new Map([[updated.id+':'+updated.version,updated.rubric]]);
    close();draw();
 }
 async function goR(id,index,keep=false){
   if(!keep&&!confirmLeave())return;
   const r=findR(id);
   if(!r||!active())throw Error('这条录音已撤回或不再可用，请刷新列表。');
   const i=index==null?firstOpen(r):+index;
   const x=await getQ(r.qs[i],r.versions[i]);
   record=r;current=i;historical=x;reviewScores=[];draft=null;page='audit';
   close();draw();
   const clip=$('studAudio');bindExcerpt(clip);
   clip.addEventListener('error',()=>{if(clip.isConnected)$('stAudioError').hidden=false});
   if(r.marks?.[i]>0)clip.addEventListener('loadedmetadata',()=>{if(!excerpt&&clip.paused)clip.currentTime=r.marks[i]},{once:true});
 }
 async function go(sectionName,preserve=false){
   if(!confirmLeave())return;
   if(sectionName==='consents'&&!admin)return;
   if(Date.now()-refreshed>12000&&['home','bank','tune','qa','feedback','cycle','consents','invite'].includes(sectionName))await sync();
   if(sectionName==='events'){const [evs,trs]=await Promise.all([api('/events'),api('/traces').catch(()=>[])]);events=evs;traces=Array.isArray(trs)?trs:[]}else{events=[];traces=[]}
   if(sectionName==='invite'&&!pending){await loadInviteLinks();if(admin)await loadMembers()}else members=[];
   if(sectionName==='consents'&&active())receipts=await api('/consents');else receipts=[];
   if(!preserve){
    if(sectionName==='qa'){qaQuery='';qaById='';qaMember='';check=0}
    if(sectionName==='bank'||sectionName==='tune'){query='';cat=0;state=0;qKind=0;bankSort=0;tuneScope=0;tuneSort=0}
    if(sectionName==='feedback')kind=0;
    if(sectionName==='events')historyScope=0;
    memberQuery='';memberScope=0;memberSort=0;memberPage=0;
   }
   draft=null;record=null;historical=null;q=null;issued=[];reviewDraft={};page=sectionName;close();draw();
 }
 async function refresh(){
   if(!confirmLeave())return;
   const before=page,ix=current,id=record?.id;
   await sync();
   draft=null;
   if(before==='audit'&&findR(id))await goR(id,ix,true);
   else if(before==='question'){
    if(origin==='audit'&&!findR(id))origin='bank';
    await goQ(q.id,origin,0,section);
   }else if(before==='audit'){page='qa';await go('qa')}
   else await go(before,true);
   notify('已同步最新数据');
 }
 function locateRule(i){
   selected=i;section=0;draw();
   $('stRule'+i)?.scrollIntoView({block:'start'});
 }
 function updateScore(i,grade,real){
   const target=real?reviewScores:trialScores;
   target[i]=target[i]===grade?undefined:grade;
    const block=real?$('stScoring'):root.querySelector('.stManualTrial .card');
    if(!block)return;
   const open=[...block.querySelectorAll('details')].map(d=>d.open);
   block.innerHTML=scoreCard(real?historical.rubric:currentRubric(),target,real?'grade':'testScore');
   block.querySelectorAll('details').forEach((d,n)=>d.open=open[n]);
 }


 async function handle(action){
   const [k,b,c]=action.split(':');
   if(tabsList.some(([name])=>k===name))return go(k);
   switch(k){
   case 'startCycle':return startPanel();
   case 'startNow':{
     if(!admin||active()||pending||!dialog.open)return;
     const result=await api('/cycle/start',{});
     page='cycle';applyCycle(result,true);channel?.postMessage('changed');
     await sync();draw();notify('试用已开启，考生可以自行注册了。');return;
   }
   case 'endCycle':return endPanel();
   case 'endCheck':{
     if(!admin||!active()||closingId!==stats.cycleId)return;
     if(!$('stEndOk').checked||$('stEndText').value.trim()!=='结束试用')return notify('请勾选核对项，并输入“结束试用”',true);
     readyToEnd=true;
     return confirm('最后确认，永久清理本轮数据',`<p class="txt">${E(dateRange())}</p>
     <p class="info mt8">这将立即停止考生访问，永久删除本轮所有考生数据，包含刚提交的作答和录音。工作台、老师账号和细则版本会保留。清理后无法恢复。</p>`,
     'endNow','结束并永久删除',true);
   }
   case 'endNow':{
     if(!admin||!active()||!readyToEnd||!dialog.open||closingId!==stats.cycleId)return;
     readyToEnd=false;
     const result=await api('/cycle/end',{cycleId:closingId,confirm:true});
     page='cycle';applyCycle(result,true);channel?.postMessage('changed');
     draw();notify(verified()?'清理完成，'+cleanupScopes().length+' 类考生数据均无残留。':'请核验本轮清理结果。',!verified());return;
   }
   case 'close':retake=null;issued=[];reviewDraft={};closingId=null;readyToEnd=false;close();return;
   case 'refresh':return refresh();
   case 'logout':if(confirmLeave()){draft=null;page='home';await window.logout()}return;
   case 'byMember':{
     if(!admin||page!=='invite'||!active()||!members.some(m=>m.id===b&&m.role==='student'))return;
     qaQuery='';qaById='';check=0;qaMember=b;return go('qa',true);
   }
   case 'profile':{
     const who=E(accountName(ctx));
     return sheet('当前账号',`<div class="spread cluster"><h3>${who}</h3>${tag(teacherLabel)}</div>
     <p class="meta mt8">${ctx.username?'发布细则和提交点评时会显示你的用户名。':'你正在用旧登录码登录。设置用户名和密码后，原有工作记录仍保留。'}</p>`,
       (!ctx.username?btn('设置用户名和密码','bindAccount','btn','user'):'')+btn('关闭','close','outline'));
   }
   case 'bindAccount':
     if(ctx.username||!confirmLeave())return;
     close();
     if(typeof window.bindAccount==='function')return window.bindAccount();
     return notify('请刷新页面后再设置账号。',true);
   case 'registerLink':return copyRegistration(b);
   case 'newInviteLink':return newInviteLinkModal();
   case 'createInviteLink':return createInviteLinkAction();
   case 'copyInviteLink':{
     const item=inviteLinks.find(x=>x.id===b);
     if(!item)return;
     return copyTextOrSheet(inviteLinkUrl(item.code),'考生邀请链接','已复制考生邀请链接（剩余 '+item.remaining+' / '+item.maxUses+' 名额）');
   }
   case 'revokeInviteLink':return revokeInviteLinkConfirm(b);
   case 'doRevokeInviteLink':return doRevokeInviteLink(b);
   case 'memberRole':
     if(!admin||page!=='invite')return;
     memberScope=+b;memberPage=0;return draw(true);
   case 'memberSort':
     if(!admin||page!=='invite')return;
     memberSort=+b;memberPage=0;return draw(true);
   case 'memberPage':
     if(!admin||page!=='invite')return;
     memberPage=Math.max(0,+b);return draw(true);
   case 'memberDecision':return decideTeacher(b,c);
   case 'applyDecision':return applyDecision();
   case 'toggleTeacherSignup':{
     if(!admin)return;
     const next=stats.teacherSignupEnabled===false;
     return confirm(next?'重新开放教研注册链接？':'停用教研注册链接？',
      `<p class="info">${next?'开放后，持有教研注册链接的人可提交申请（仍需管理员审核通过）。':'停用后，即使注册链接暴露，外部人员也无法再提交教研注册申请。已通过的老师不受影响。'}</p>`,
      'doToggleTeacherSignup:'+(next?1:0),next?'确认开放':'确认停用',!next);
   }
   case 'doToggleTeacherSignup':{
     if(!admin)return;
     const enabled=b==='1';
     await api('/teacher-signup',{enabled});
     stats.teacherSignupEnabled=enabled;close();draw(true);
     notify(enabled?'已重新开放教研注册链接':'已停用教研注册链接');return;
   }
   case 'removeMember':{
     if(!admin)return;
     const m=members.find(x=>x.id===b&&x.role!=='admin'&&x.id!==ctx.id);
     if(!m)return;
     const isStu=m.role==='student';
     return confirm('下线并移除'+memberRoles[m.role]+'？',
      `<p class="txt">账号：<b>${E(accountName(m))}</b>（${E(memberRoles[m.role])}）</p>
       <p class="info mt8">${isStu?'将立即踢出登录、停用账号，并彻底清除该考生的录音、作答、点评、反馈与同意记录，无法恢复。':'将立即踢出登录并移出教研团队，该账号无法再登录工作台（已发布的细则版本与点评记录保留）。'}</p>`,
      'doRemoveMember:'+m.id,'确认下线并移除',true);
   }
   case 'doRemoveMember':{
     if(!admin)return;
     await api('/accounts/remove',{id:b,confirm:true});
     members=members.filter(x=>x.id!==b);
     records=records.filter(x=>x.studentId!==b);
     receipts=receipts.filter(x=>x.studentId!==b);
     feedback=feedback.filter(x=>x.studentId!==b);
     close();draw(true);await sync();if(page==='invite'&&admin)await loadMembers();draw(true);
     notify('已下线并移除该成员');return;
   }
   case 'bankSort':bankSort=bankSort===1?0:1;break;
   case 'tuneScope':tuneScope=+b;break;
   case 'tuneSort':tuneSort=+b;break;
    case 'pickSample':{
      trialRecordId=b;trialResult=null;
      const r=findR(b);if(r&&q){trialLeftVer=sampleVer(r);await ensureVerRubric(trialLeftVer).catch(()=>{})}
      return draw(true);
    }
    case 'trialLeft':{
      if(!q||!Number.isInteger(+b))return;
      await ensureVerRubric(+b);trialLeftVer=+b;return draw(true);
    }
    case 'trialRight':{
      if(!q)return;
      if(b==='draft'){if(!modified())return;trialRightKey='draft';return draw(true)}
      if(!Number.isInteger(+b))return;
      await ensureVerRubric(+b);trialRightKey=String(+b);return draw(true);
    }
    case 'runDryTrial':{
      if(!trialRecordId||trialRunning||!q)return;
      const leftKey=String(trialLeftVer),rightKey=trialRightKey,rid=trialRecordId,qid=q.id;
      const body={recordId:rid,leftVersion:trialLeftVer};
      if(rightKey==='draft')body.rubric=currentRubric();else body.rightVersion=+rightKey;
      const chosen=findR(rid),reusedLeft=!!(chosen&&sampleVer(chosen)===trialLeftVer&&aiReport(aiOf(chosen,qid)));
      trialRunning=true;draw(true);
      try{
        const res=await api('/questions/'+idUrl(qid)+'/dry-run',body);
        if(q?.id!==qid)return;
        trialResult={...res,recordId:rid,leftKey,rightKey,leftLabel:trialLabel(leftKey),rightLabel:trialLabel(rightKey),reusedLeft,
          leftRubric:res.leftRubric||trialRubric(leftKey),rightRubric:res.rightRubric||trialRubric(rightKey)};
        notify('已完成 A/B 试评对比');
      }finally{trialRunning=false;if(page==='question')draw(true)}
      return;
    }
   case 'historyScope':historyScope=+b;return draw(true);
   case 'openQueue':check=1;qaQuery='';qaById='';qaMember='';return go('qa',true);
   case 'backQa':return go('qa',true);
   case 'q':return goQ(b,page);
   case 'example':return goQ('RG-028','tune',1,2);
   case 'qback':return origin==='audit'?goR(record.id,current):go(origin==='tune'?'tune':'bank',true);
   case 'stem':case 'originalStem':{
     const x=k==='stem'?q:historical;
     sheet(x.topic,`<p class="meta">${E(x.id)} · ${E(x.cat)} · ${E(kindMeta(x))} · ${E(x.challenge)}</p><p class="txt mt8">${E(x.body)}</p><p class="meta mt">${E(x.source||kindLabel(x))}</p>`,btn('关闭','close','outline'),true);return;
   }
   case 'export':return exportRubric();
   case 'filter':cat=+b;break;
   case 'status':state=+b;break;
   case 'qKind':qKind=+b;break;
   case 'section':section=+b;break;
   case 'version':return goQ(q.id,origin,+b);
   case 'probe':probe=+b;return draw(true);
   case 'select':selected=+b;draw(true);if(innerWidth<800)root.querySelector('.rgEvidence')?.scrollIntoView({block:'center'});return;
   case 'rule':return locateRule(+b);
    case 'focus':selected=+b;section=2;draw();return;
   case 'better':better=!!+b;return draw(true);
   case 'testScore':return updateScore(+b,+c,false);
   case 'resetTrial':trialScores=[];return draw(true);
   case 'edit':return editFields(b);
   case 'addRule':return editFields('new');
   case 'delRule':return removeRule(+b);
   case 'weights':return weights();
   case 'saveWeights':return saveWeights();
   case 'save':return saveFields(b);
   case 'revert':if(window.confirm('确定放弃当前草稿，回到已发布的版本吗？'))draft=null;return draw(true);
   case 'publish':{
     if(!modified()||old())return;
      const next='V'+(q.version+1),n=rubricDiffItems(q.rubric,draft).length;
      return sheet('发布 '+next+' 细则',
      `<p class="info">${E(q.id)} · ${E(q.topic)}<br>相对 V${E(q.version)} 共 ${n} 处改动。${q.live?'后续作答将按新版点评。':'题目仍保持下线，重新上线后使用新版。'}历史录音保留原版本。</p>${textField('stNote','这次改了什么（已按改动自动生成，可修改）',rubricDiffSummary(q.rubric,draft)||'修订细则',500,3)}<p class="meta mt8">修订记录会长期保留，请勿写入考生个人信息。</p>
      <h4 class="mt">改动明细</h4>${renderRubricDiff(q.rubric,draft,'V'+q.version,next+'（草稿）')}`,
      btn('取消','close','outline')+btn('发布 '+next,'doPublish','btn'),true);
   }
   case 'doPublish':{
     if(!modified()||old())return;
     const note=$('stNote').value.trim();if(!note)return notify('请填写修订说明',true);
     const body={version:q.version,rubric:draft,note};
     if(origin==='audit'&&record)body.recordId=record.id;
     const resp=await api('/questions/'+idUrl(q.id),body);
     q.rubric=draft;q.version=resp.version;draft=null;findQ(q.id).version=resp.version;
     close();await goQ(q.id,origin);notify('已发布 V'+resp.version+'，历史作答保留原版');return;
   }
   case 'flip':{
     if(modified())return notify('请先发版或放弃草稿',true);
     return confirm(q.live?'下线这道题？':'重新上线这道题？',`<p class="txt">${E(q.id)} · ${E(q.topic)}</p><p class="meta mt8">${q.live?'暂停新练习，不影响已有作答。':'重新开放给本轮所有考生，使用当前版本。'}</p>`,'doFlip',q.live?'确认下线':'确认上线',q.live);
   }
   case 'doFlip':{
     await api('/questions/'+idUrl(q.id)+'/live',{version:q.version,live:!q.live});
     q.live=!q.live;findQ(q.id).live=q.live;close();draw();notify(q.live?'题目已上线':'题目已下线');return;
   }
   case 'audit':return goR(b,c);
   case 'part':if(+b!==current)await goR(record.id,+b);return;
   case 'forQ':qaMember='';qaById=q.id;qaQuery='';check=0;return go('qa',true);
   case 'check':check=+b;break;
   case 'kind':kind=+b;break;
   case 'locate':{
     clearExcerpt();const clip=$('studAudio');clip.currentTime=record.marks[current];await clip.play().catch(()=>notify('当前录音无法播放，请刷新后重试',true));return;
   }
   case 'stamp':{
     const box=$('stComment'),t=fmt($('studAudio').currentTime);
     if(box.value.length>4690)return notify('点评字数过长',true);
     box.setRangeText('【'+t+'】',box.selectionStart,box.selectionEnd,'end');box.focus();return;
   }
   case 'grade':return updateScore(+b,+c,true);
   case 'useScore':{
     if(reviewScores.includes(3))return notify('部分依据不足，建议只提交文字点评',true);
     if(historical.rubric.rules.some((_,i)=>reviewScores[i]==null))return notify('请先完成全部 '+historical.rubric.rules.length+' 项判断',true);
     $('stMark').value=Math.round(historical.rubric.rules.reduce((s,r,i)=>s+r.weight*reviewScores[i]/2,0));
     $('stMark').scrollIntoView({block:'center'});notify('已填入估分，核对后提交');return;
   }
   case 'review':{
     const box=$('stComment'),point=$('stMark');
     if(!box.value.trim()){box.focus();return notify('请填写给考生的点评',true)}
     if(/^【能力观察】/m.test(box.value)){box.focus();return notify('请用下方“能力观察”选择等级，文字区只写具体点评',true)}
     if(!point.checkValidity()){point.focus();return notify('估分须为 0 至 100 的整数',true)}
     const v=hasReview(record,historical.id);
     reviewDraft={qid:historical.id,text:reviewText(),score:point.value===''?null:+point.value,expectedAt:v?.at??null};
     return confirm('发送点评给'+record.name+'？',`<p class="meta">${E(historical.topic)} · V${historical.version} · ${reviewDraft.score==null?'仅文字':reviewDraft.score+' 分'}${v?' · 将替换原点评':''}</p><p class="txt mt8">${E(reviewDraft.text)}</p>`,'sendReview','确认提交');
   }
   case 'sendReview':{
     const id=record.id;
     await api('/records/'+idUrl(id)+'/review',reviewDraft);reviewDraft={};close();
     await sync();
     if(!findR(id)){page='qa';draw();return}
     await goR(id,current,true);notify('已提交，考生可在记录中查看');return;
   }
   case 'tuneFromRecord':return goQ(historical.id,'audit');
   case 'jumpReview':$('stComment').scrollIntoView({block:'center'});$('stComment').focus();return;
   case 'aiPlay':return playExcerpt(+b);
   case 'aiReplay':close();return playExcerpt(+b);
   case 'aiWhy':return showReason(+b,+c);
   case 'aiTune':return openRuleForEdit(+b);
   case 'aiRubric':{
     const r=historical.rubric.rules[+b];
     if(!r)return;
     return sheet('V'+historical.version+' · '+r.title,'<div class="rgPage">'+bands(r)+'</div>',btn('关闭','close','outline'),true);
   }
   case 'aiStatus':return reloadAI();
   case 'aiRetry':{
     if(!active()||!canRetryAI(aiOf(record,historical?.id)))return;
     retake={recordId:record.id,qid:historical.id};
     return confirm('重新处理这道题？',`<p class="txt">${E(historical.id)} · ${E(historical.topic)}</p><p class="meta mt8">仅重试当前失败的 AI 任务，保留老师的点评和估分。</p>`,'aiConfirm','重试本题');
   }
   case 'aiConfirm':{
     if(!active()||!retake||!dialog.open||record?.id!==retake.recordId||historical?.id!==retake.qid||!canRetryAI(aiOf(record,historical.id)))return;
     const id=retake.recordId,qid=retake.qid;
     await api('/records/'+idUrl(id)+'/ai-retry',{qid});retake=null;close();
     await reloadAI();notify('已提交重试，老师点评保持不变。');return;
   }
   case 'issue':return showInvite(b);
   case 'create':{
     const count=Number($('stCount').value);
     if(!Number.isInteger(count)||count<1||count>100)return notify('请输入 1 到 100 的整数',true);
     if(issuedRole==='teacher'&&!admin)return;
     if(issuedRole==='student'&&(!active()||stats.cycleId!==inviteCycle))return notify('试用批次已变更，请刷新页面。',true);
     const created=await api('/invite',{role:issuedRole,count,...(issuedRole==='student'?{cycleId:inviteCycle}:{})});issued=created.codes;return issuedPanel();
   }
   case 'copy':{
     const teacher=issuedRole==='teacher',url=location.origin+(window.kklBase||'')+(teacher?'/studio':'/');
     try{await navigator.clipboard.writeText(`开口练 · ${teacher?'题目工作台':'考生试用'}\n${url}\n个人登录码　${issued[+b]}\n请保留个人登录码，不要转发给其他人。${teacher?'':'本码仅限本轮，使用 App 时请选择在线练习。'}`);
      notify('已复制登录信息，仅限本人使用。');
     }catch{notify('浏览器不允许复制，请手动选择该登录码',true)}
     return;
   }
   case 'receipt':return showReceipt(+b);
   case 'revoke':{
     if(!admin)return;
     const member=receipts[+b];
     return confirm('终止该考生测试？',`<p class="txt">${E(member.name)} · ${E(member.studentId)}</p>
     <p class="info mt8">该考生的账号将停用。其录音、转写、AI 与老师点评、反馈、同意记录和 AI 授权选择会同时删除，无法恢复。</p>
     <label class="stPurgeConfirm"><input type="checkbox" id="stPurgeOk">我已核实考生身份和删除请求</label>
     <label for="stPurgeName">输入“${E(member.name)}”继续</label><input autocomplete="off" id="stPurgeName">`,'revokeCheck:'+b,'继续确认',true);
   }
   case 'revokeCheck':{
     if(!admin)return;
     const member=receipts[+b];
     if(!$('stPurgeOk').checked||$('stPurgeName').value.trim()!==member.name)return notify('请勾选核实项并准确输入该考生名称',true);
     return confirm('最后确认删除',`<p class="txt">永久删除 ${E(member.name)} 在本轮的测试数据并停用该账号？其他考生不受影响。</p>`,'revokeDo:'+b,'永久删除此考生数据',true);
   }
   case 'revokeDo':{
     if(!admin)return;
     const studentId=receipts[+b].studentId;
     await api('/revoke',{studentId,confirm:true});
     receipts=receipts.filter(x=>x.studentId!==studentId);records=records.filter(x=>x.studentId!==studentId);feedback=feedback.filter(x=>x.studentId!==studentId);events=[];
     close();draw();await sync();draw();notify('已清理该考生的测试数据');return;
   }
   default:return;
   }
   draw();
 }
 const act=async e=>{
   const el=e.target.closest('[data-st]');if(!el||busy)return;
   busy=true;el.setAttribute('aria-busy','true');
   try{await handle(el.dataset.st)}catch(error){
     if(!error.expired){notify(error.message||'操作未完成，请稍后重试',true);if(active()||el.dataset.st==='startNow')void watch()}
   }
   finally{busy=false;el.removeAttribute('aria-busy')}
 };
 root.addEventListener('click',act);dialog.addEventListener('click',act);
 root.addEventListener('input',e=>{if(e.target.id==='studSearch'){if(page==='qa')qaQuery=e.target.value;
   if(page==='invite'&&admin){
     memberQuery=e.target.value;memberPage=0;
     if($('stMembers'))$('stMembers').innerHTML=accountRows();
   }else matchRows()}});
 window.addEventListener('beforeunload',e=>{if(modified()||changedReview()){e.preventDefault();e.returnValue=true}});
 window.stopStudio=()=>{
   phase++;clearExcerpt();retake=null;clearTimeout(watchTimer);channel?.close();
   document.removeEventListener?.('visibilitychange',monitorOnFocus);window.removeEventListener?.('online',monitorOnFocus);
   stopped=true;page='home';draft=null;issued=[];reviewDraft={};close();
   members=[];memberQuery='';questions=[];records=[];feedback=[];receipts=[];events=[];q=null;historical=null;record=null;
   root.querySelector('audio')?.pause();root.replaceChildren();clearTimeout(toastTimer);
   flash.remove();dialog.remove();
 };
 document.body.classList.add('work');
 document.title='开口练 · 题目工作台';
 root.innerHTML=empty('正在同步题库和近期作答…','loader');
 try{
   await sync();
   monitor();document.addEventListener?.('visibilitychange',monitorOnFocus);window.addEventListener?.('online',monitorOnFocus);
   if(typeof BroadcastChannel==='function'){try{channel=new BroadcastChannel('kkl-batch-state');channel.onmessage=monitorOnFocus}catch{}}
   const m=location.hash.match(/^#studio\/review\/((?:ZH|ZZ|RG|YJ)-\d{3})(?:\/(trial|process))?$/);
   if(m&&findQ(m[1]))await goQ(m[1],'tune',m[2]?1:0,m[2]==='trial'?2:m[2]==='process'?1:0);else draw();
 }catch(error){
   if(stopped)return;
   root.innerHTML=`<section class="card stFailed"><h3>暂时无法同步工作台</h3><p class="txt mt8">${E(error.message)}</p>${btn('重新加载','reload','btn mt','refresh')} ${btn('退出','logout','outline mt')}</section>`;
   root.querySelector('[data-st="reload"]').addEventListener('click',()=>location.reload());
 }
};

