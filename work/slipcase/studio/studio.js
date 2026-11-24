(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const levels = ['未体现','部分做到','充分做到','无法判断'];
  const teachers = {a:'老师 A',b:'老师 B'};
  const demoQuestions=[
    {id:'unused-vouchers',title:'抢到的消费券去哪了',prompt:'当地投放的消费券上线就被抢光，但实际使用的比例很低，很多券一直闲置。领导请你查明原因，并提出整改办法。你会怎么做？',topic:'组织管理 · 调查研究',
      rules:[
        {label:'区分闲置的原因',partial:'提出合理猜测，或笼统表示会调查。',full:'说清要核实哪个疑点，以及哪一种材料能帮助区分原因。'},
        {label:'根据查证结果调整措施',partial:'提出了整改措施，还需要交代适用情形。',full:'针对查到的具体原因给出相应处理办法。'},
        {label:'检验整改效果',partial:'提到回访或观察数据。',full:'说明比较什么数据、听谁的反馈，以及结果如何用于再调整。'}],
      segments:[
        '我会先把领券和用券两个环节分开看。券一下子抢光了，只能说明大家愿意领，不能说明他们都知道怎么用。',
        '我会回访领了券却没用的人，再请几家商户调出核销失败记录。这样能分清是没去消费，还是到了门店却没用成。',
        '如果是规则没看懂，就把门槛和使用时间放到领券页；如果是系统核销失败，就让平台和商户一起查出错环节。下一轮我再回访。'],
      reference:[2,2,1]},
    {id:'enforcement-video',title:'执法视频引发争议',prompt:'一次执法过程中，现场发生了推搡，有人把拍到的视频传上网。围绕这件事的议论越来越多，单位的公信力也受到质疑。作为单位负责人，你会如何处理？',topic:'应急应变 · 舆情应对',
      rules:[
        {label:'查清推搡前后的经过',partial:'提到核实或调查情况。',full:'说明需要核实的疑点，并给出与这些疑点相对应的信息来源。'},
        {label:'在事实边界内回应',partial:'提出及时回应，所能确认的内容还不明确。',full:'区分已核实和待核实的事实，交代回应方式与后续跟进。'}],
      segments:['我会先安排同事确认现场人员是否受伤，如有需要及时送医，然后尽快向分管领导报告。',
        '网上的视频可能只有一段。我会调取完整执法记录，分别听取当事人和在场人员的陈述，把推搡前后的经过按时间核对清楚。',
        '我会尽快通过单位渠道回应群众关注。等工作结束后，再总结这次舆情处置的经验。'],reference:[2,1]}
  ];
  function makeState(){
    const questions={},samples=[];
    for(const [i,q] of demoQuestions.entries()){
      questions[q.id]={title:q.title,versions:[{rules:q.rules,reason:'教学示范初稿',at:0}]};
      samples.push({id:'S-00'+(i+1),qid:q.id,title:q.title,prompt:q.prompt,topic:q.topic,kind:'教学示范',
        transcript:q.segments.join('\n'),segments:q.segments.map(text=>({text})),reference:q.reference,pinned:0,
        drafts:{},reviews:{},hasAudio:false});
    }
    return {questions,samples,next:3};
  }
  let db, data, active='S-001', role='a',tab='review', point=0, modalAction=null;
  let selectedText='', objectURL='', audioSequence=0, noticeTimer=0;
  let channel;
  const sample=(state=data)=>state.samples.find(s=>s.id===active);
  const versionNo=(s,state=data)=>s.pinned || state.questions[s.qid].versions.length;
  const version=(s,state=data)=>state.questions[s.qid].versions[versionNo(s,state)-1];
  const rows=(s,who=role)=>s.reviews[who]?.rows || s.drafts[who] || [];
  const both=s=>Boolean(s.reviews.a && s.reviews.b);
  const blank=()=>({level:null,quote:'',alt:false,note:''});
  function notify(message){
    $('notice').textContent=message;clearTimeout(noticeTimer);
    noticeTimer=setTimeout(()=>$('notice').textContent='',3400);
  }
  function database(){
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open('kaikoulian-teaching-studio-v1',1);
      request.onupgradeneeded=()=>{request.result.createObjectStore('state');request.result.createObjectStore('audio');};
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
  }
  function change(update,broadcast=true){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('state','readwrite'),store=tx.objectStore('state'),request=store.get('studio');let next,reason;
      request.onsuccess=()=>{try {
        next=request.result || makeState();update(next);store.put(next,'studio');
      }catch(e){reason=e;tx.abort();}};
      tx.oncomplete=()=>{data=next;if(broadcast)channel?.postMessage('update');resolve();};
      tx.onabort=()=>reject(reason || tx.error || Error('保存未完成'));
      tx.onerror=()=>{};
    });
  }
  function readAudio(id){
    return new Promise((resolve,reject)=>{
      const request=db.transaction('audio').objectStore('audio').get(id);
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
  }
  function setAudio(id,file){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['audio','state'],'readwrite'),store=tx.objectStore('state'),request=store.get('studio');
      let next;request.onsuccess=()=>{
        next=request.result;const s=next.samples.find(item=>item.id===id);
        s.hasAudio=true;s.audioVersion=(s.audioVersion || 0)+1;s.listeningMarks={};
        tx.objectStore('audio').put(file,id);store.put(next,'studio');
      };
      tx.oncomplete=()=>{data=next;channel?.postMessage('update');resolve();};
      tx.onabort=()=>reject(tx.error || Error('录音未能保存'));
    });
  }
  function updateDraft(values){
    const id=active,who=role,index=point,expected=versionNo(sample());
    return change(state=>{
      const s=state.samples.find(s=>s.id===id);
      if(s.reviews[who])throw Error('这份评阅已提交。');
      if(versionNo(s,state)!==expected)throw Error('当前标准已更新，请重新打开样本。');
      s.pinned=expected;
      const draft=s.drafts[who] ||= [];
      draft[index]={...blank(),...draft[index],...values};
    });
  }
  function renderQueue(){
    $('queue-items').innerHTML=data.samples.map(s=>{
      const status=s.reviews[role]?'已提交':s.drafts[role]?'继续评阅':'待评阅';
      return '<button type="button" class="sample" data-sample="'+esc(s.id)+'" aria-current="'+(s.id===active)+'"><span class="sample-top"><span>'+esc(s.id)+'</span><span>'+status+'</span></span><strong>'+esc(s.title)+'</strong></button>';
    }).join('');
  }
  function dropAudio(){
    audioSequence++;
    const previous=$('recording');
    if(previous){previous.pause();previous.removeAttribute('src');previous.load();}
    if(objectURL){URL.revokeObjectURL(objectURL);objectURL='';}
  }
  async function loadAudio(s){
    if(!s.hasAudio)return;
    const token=audioSequence,blob=await readAudio(s.id);
    if(token!==audioSequence || !blob || !$('audio-wrap'))return;
    objectURL=URL.createObjectURL(blob);
    const audio=document.createElement('audio');audio.id='recording';audio.controls=true;
    audio.preload='metadata';audio.src=objectURL;$('audio-wrap').append(audio);
  }
  function segmentTime(s,i){
    return s.segments[i].start ?? s.listeningMarks?.[role]?.[i];
  }
  function segmentControls(s,i){
    const start=segmentTime(s,i);
    const stamp=s.hasAudio && Number.isFinite(start)?'<button class="timecode" data-play="'+i+'" aria-label="从 '+time(start)+' 回听第 '+(i+1)+' 段">▶ '+time(start)+'</button>':'<span class="timecode">第 '+(i+1)+' 段</span>';
    const canMark=s.hasAudio && !Number.isFinite(s.segments[i].start);
    const mark=canMark?'<button class="mark-time" data-mark="'+i+'" aria-label="'+(Number.isFinite(start)?'重新标记':'标记')+'第 '+(i+1)+' 段的录音位置">'+(Number.isFinite(start)?'重标时间':'标记此刻')+'</button>':'';
    return stamp+'<div class="seg-tools">'+mark+(!s.reviews[role]?'<button class="cite" data-cite="'+i+'">引用这段</button>':'')+'</div>';
  }
  function render(){
    dropAudio();selectedText='';
    const s=sample();if(!s)return;
    point=Math.min(point,version(s).rules.length-1);
    if(tab==='compare' && !both(s))tab='review';
    $('role').value=role;renderQueue();
    const ref='标准 v'+versionNo(s);
    $('workspace').innerHTML='<div class="context"><span>'+esc(s.id)+'</span><i></i><span class="sample-kind">'+esc(s.kind)+'</span><i></i><span>'+esc(s.topic || '导入的作答')+'</span></div>'+
      '<div class="session-top"><h1>'+esc(s.title)+'</h1><span class="count">'+ref+'</span></div><p class="question">'+esc(s.prompt)+'</p>'+
      '<nav class="tabs" aria-label="评阅视图"><button data-tab="review" aria-pressed="'+(tab==='review')+'">'+teachers[role]+'的评阅</button><button data-tab="compare" '+(both(s)?'':'disabled title="两位老师均提交后开放"')+' aria-pressed="'+(tab==='compare')+'">双评对照</button></nav>'+
      (tab==='review'?'<div class="cols"><section class="paper"><div class="paper-head"><h2>作答原文</h2><span class="metadata">共 '+s.segments.length+' 段</span></div>'+
        '<div class="audio" id="audio-wrap"><div class="audio-row"><span>'+(s.hasAudio?'本机录音':s.kind==='教学示范'?'示范文字 · 未附录音':'未附录音')+'</span><button type="button" class="link" id="attach">'+(s.hasAudio?'更换录音':'附上本机录音')+'</button></div><input type="file" id="audio-file" accept="audio/*" hidden></div>'+
        (s.hasAudio && s.segments.some(p=>!Number.isFinite(p.start))?'<p class="listen-hint">听到一段开头时，点「标记此刻」。时间点保存在当前老师的工作位。</p>':'')+
        '<div class="segments" id="transcript">'+s.segments.map((p,i)=>'<div class="segment"><p data-text="'+i+'">'+esc(p.text)+'</p><div class="seg-meta">'+segmentControls(s,i)+'</div></div>').join('')+'</div>'+
        (!s.reviews[role]?'<p class="hint">可在原文中划选一句，再点「引用这段」作为当前要点的依据。</p>':'')+
        '</section><section class="assessment" id="assessment"></section></div>':'<div id="comparison"></div>');
    if(tab==='review'){renderAssessment();loadAudio(s).catch(()=>notify('录音暂时无法载入。'));}
    else renderComparison();
  }
  function renderAssessment(){
    const s=sample(), rules=version(s).rules,review=s.reviews[role],draft=rows(s);
    const answered=rules.filter((_,i)=>validRow(draft[i],s)).length;
    $('assessment').innerHTML='<div class="rubric-title"><h2>逐项判断</h2><span class="count">'+answered+' / '+rules.length+'</span></div>'+
      rules.map((r,i)=>{
        const v=draft[i] || blank();const isOpen=i===point;
        return '<div class="rule '+(isOpen?'open':'')+'"><button type="button" class="rule-heading" aria-expanded="'+isOpen+'" data-rule="'+i+'"><b>'+esc(r.label)+'</b><span class="level-count">'+(levels[v.level] || '待判断')+' '+(isOpen?'▴':'▾')+'</span></button>'+
        (isOpen?'<div class="rule-main"><p class="rule-desc">'+(r.full||r.description?'充分做到 · '+esc(r.full || r.description):'')+'</p>'+
          (r.partial?'<p class="rule-desc">部分做到 · '+esc(r.partial)+'</p>':'')+
          (review?'':'<div class="levels" role="group" aria-label="判断档位">'+levels.map((name,l)=>'<button type="button" aria-pressed="'+(v.level===l)+'" data-level="'+l+'">'+name+'</button>').join('')+'</div>')+
          '<p class="evidence '+(v.quote?'full':'')+'">'+(v.quote?'「'+esc(v.quote)+'」':v.level===0?'整段作答未体现此要点。':v.level===3?'现有材料不足以判定。':'待引用作答原话')+'</p>'+
          (review?'<p class="small">'+(v.alt?'合理另解　':'')+esc(v.note)+'</p>':
            '<label class="extras"><input id="alt" type="checkbox" '+(v.alt?'checked':'')+'>合理的其他答法</label><textarea id="rationale" aria-label="判断说明" placeholder="判断说明（选填）" rows="1">'+esc(v.note)+'</textarea>')+'</div>':'')+'</div>';
      }).join('')+
      '<div class="review-foot">'+(review?'<span class="done">已提交独立判断</span>'+(both(s)?'<button class="primary" data-tab="compare">查看双评对照</button>':'<span class="metadata">另一位老师提交后可对照</span>'):
        '<span class="metadata">每个达到的要点需引用原话。</span><button type="button" id="submit-review" class="primary">提交评阅</button>')+'</div>';
  }
  function validRow(row,s){
    return row && Number.isInteger(row.level) && row.level>=0 && row.level<levels.length &&
      (row.level===0 || row.level===3 || Boolean(row.quote && s.transcript.includes(row.quote)));
  }
  function renderComparison(){
    const s=sample();if(!both(s))return;
    const rules=version(s).rules,versions=data.questions[s.qid].versions;
    const diffs=rules.filter((_,i)=>rows(s,'a')[i].level!==rows(s,'b')[i].level).length;
    $('comparison').innerHTML='<div class="comparison-head"><span class="sub">两份独立评阅均已提交，共 '+diffs+' 项档位分歧。</span><button class="primary" id="revise">修订本题标准</button></div>'+
      '<section class="compare-card"><div class="compare-head"><h2>判断与依据</h2><span class="count">本次评阅依据 v'+versionNo(s)+'</span></div><div class="compare-list">'+
      rules.map((r,i)=>{
        const disagreement=rows(s,'a')[i].level!==rows(s,'b')[i].level;
        return '<div class="compare-point"><h3>'+esc(r.label)+'<span class="tag '+(disagreement?'diff':'')+'">'+(disagreement?'档位有分歧':'档位一致')+'</span></h3><div class="pair">'+['a','b'].map(w=>{
          const v=rows(s,w)[i];return '<div class="teacher">'+teachers[w]+'<strong>'+levels[v.level]+'</strong>'+(v.quote?'<blockquote>「'+esc(v.quote)+'」</blockquote>':'')+(v.alt?'合理另解　':'')+esc(v.note)+'</div>';
        }).join('')+'</div>'+(Number.isInteger(s.reference?.[i])?'<p class="sub">'+(s.kind==='教学示范'?'示范参考':'导入的参考判断')+'　'+levels[s.reference[i]]+'</p>':'')+'</div>';
      }).join('')+'</div></section><section class="compare-card"><div class="compare-head"><h2>标准版本</h2><span class="count">当前 v'+versions.length+'</span></div>'+
      versions.map((v,i)=>'<div class="version-row"><details class="history"><summary>v'+(i+1)+'　'+esc(v.reason)+'</summary><ol>'+v.rules.map(r=>'<li><b>'+esc(r.label)+'</b>　'+esc(r.full || r.description || '')+(r.partial?'（部分做到：'+esc(r.partial)+'）':'')+'</li>').join('')+'</ol></details><button class="link export-standard" data-export-version="'+(i+1)+'" aria-label="导出 v'+(i+1)+' 标准">导出 JSON</button></div>').reverse().join('')+'</section>';
  }
  function exportVersion(number){
    const s=sample(),q=data.questions[s.qid],v=q.versions[number-1];
    if(!both(s) || !v)return;
    const output={
      kind:'question-rubric',questionId:s.qid,title:q.title,version:number,
      revisionReason:v.reason,
      rubric:v.rules.map(r=>({label:r.label,partial:r.partial || '',full:r.full || r.description || '',...(r.skill?{skill:r.skill}:{})}))
    };
    if(q.source)output.source=q.source;
    if(q.sourceVersion)output.sourceVersion=q.sourceVersion;
    const file=new Blob([JSON.stringify(output,null,2)+'\n'],{type:'application/json'});
    const url=URL.createObjectURL(file),link=document.createElement('a');
    link.href=url;link.download=s.qid.replace(/[^a-zA-Z0-9_\u3400-\u9fff-]+/g,'_')+'-rubric-v'+number+'.json';
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);
  }
  function time(n){return Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');}
  function openModal(title,body,submit,action){
    $('modal-title').textContent=title;$('modal-body').innerHTML=body;$('modal-submit').textContent=submit;
    $('modal').querySelector('.form-error').textContent='';modalAction=action;$('modal').showModal();
  }
  const clean=(str,max)=>{if(typeof str!=='string' || !str.trim() || str.trim().length>max)throw Error('请核对 JSON 中的题号、题名、题干、作答和要点。');return str.trim();};
  function readingSegments(transcript){
    const segments=[];
    for(const paragraph of transcript.match(/[^\r\n]+[\r\n]*|[\r\n]+/gu) || []){
      const sentences=paragraph.match(/[^。！？!?；;\r\n]+[。！？!?；;]*[”’」』）】]*|[。！？!?；;]+|[\r\n]+/gu) || [];
      let group='';
      for(const sentence of sentences){
        const parts=sentence.length>105
          ?sentence.match(/[^，,：:]+[，,：:]*|[，,：:]+/gu)
          :[sentence];
        for(const part of parts){
          if(group.trim().length>=28 && part.trim() && (sentence===part || group.length+part.length>88)){
            segments.push({text:group});group='';
          }
          group+=part;
        }
      }
      if(group)segments.push({text:group});
    }
    return segments;
  }
  function parseImport(v){
    if(!v || Array.isArray(v) || typeof v!=='object')throw Error('请导入单份作答的 JSON 对象。');
    const qid=clean(v.questionId,180), title=clean(v.title,200),prompt=clean(v.prompt,10000),transcript=clean(v.transcript,40000);
    if(['__proto__','constructor','prototype'].includes(qid))throw Error('请更换题号。');
    if(!Array.isArray(v.rubric) || !v.rubric.length || v.rubric.length>24)throw Error('rubric 需含 1–24 个要点。');
    const rules=v.rubric.map(r=>({label:clean(r.label,120),partial:r.partial?clean(r.partial,900):'',full:r.full?clean(r.full,900):r.description?clean(r.description,900):r.advice?clean(r.advice,900):'',...(typeof r.skill==='string' && r.skill.trim()?{skill:clean(r.skill,120)}:{})}));
    let source;
    if(typeof v.source==='string' && v.source.trim())source=clean(v.source,2000);
    else if(v.source && typeof v.source==='object'){
      const fields=['label','url','kind','edition','note','altLabel','altUrl'].filter(k=>typeof v.source[k]==='string' && v.source[k].trim());
      if(fields.length)source=Object.fromEntries(fields.map(k=>[k,clean(v.source[k],3000)]));
    }
    const sourceVersion=typeof v.version==='string' && v.version.trim()?clean(v.version,180):undefined;
    let segments;
    if(v.segments!==undefined){
      if(!Array.isArray(v.segments)||!v.segments.length||v.segments.length>1500)throw Error('分段信息无效。');
      let previous=-1,offset=0;
      segments=v.segments.map(r=>{
        const text=clean(r.text,40000), next=transcript.indexOf(text,offset);
        if(next<0 || transcript.slice(offset,next).trim())throw Error('各段原话需按顺序完整覆盖作答转写。');
        offset=next+text.length;
        if(r.start===undefined)return {text};
        if(typeof r.start!=='number' || !Number.isFinite(r.start) || r.start<0 || r.start<previous)throw Error('时间点需以秒表示并按顺序递增。');
        previous=r.start;return {text,start:r.start};
      });
      if(transcript.slice(offset).trim())throw Error('分段信息缺少作答的结尾。');
    }else segments=readingSegments(transcript);
    const reference=Array.isArray(v.reference) && v.reference.length===rules.length && v.reference.every(k=>Number.isInteger(k)&&k>=0&&k<=3)?v.reference:undefined;
    return {qid,title,prompt,transcript,segments,rules,reference,source,sourceVersion};
  }
  function importModal(){
    openModal('导入作答','<p class="small">每份作答会分配本机编号。已有题目沿用本台当前标准，新题使用文件中的要点。录音可单独附上。</p>'+
      '<label class="formfield">作答文件<input id="json-file" type="file" accept=".json,application/json" required></label>'+
      '<div id="import-extra"></div><details><summary>查看文件格式</summary><pre><code>'+esc(JSON.stringify({questionId:'question-01',title:'题目简称',prompt:'完整题干',transcript:'考生的完整原话',rubric:[{label:'核实情况',partial:'有调查意识',full:'证据和疑点对应'}],segments:[{start:0,text:'考生的完整原话'}]},null,2))+'</code></pre></details>'+
      '<label class="extras"><input id="consent" type="checkbox" required>已获同意将这份作答用于教研，并已处理身份信息</label>','导入',async()=>{
        const f=$('json-file').files[0];if(!f||f.size>1024*1024)throw Error('请选择小于 1 MB 的 JSON 文件。');
        let obj;try{obj=JSON.parse(await f.text());}catch{throw Error('文件不是有效的 JSON。');}
        if($('import-text'))obj.transcript=$('import-text').value.trim();
        if(!obj.transcript && $('import-listen'))throw Error('请听录音后填入作答原话。');
        if($('import-rules'))obj.rubric=$('import-rules').value.split(/\n+/).map(x=>x.trim()).filter(Boolean).map(label=>({label}));
        if(!obj.rubric?.length && typeof obj.questionId==='string' && Object.hasOwn(data.questions,obj.questionId))obj.rubric=data.questions[obj.questionId].versions.at(-1).rules;
        const imported=parseImport(obj);
        let added;
        await change(state=>{
          const {qid,title,prompt,transcript,segments,rules,reference,source,sourceVersion}=imported;
          const existing=Object.hasOwn(state.questions,qid)?state.questions[qid]:null;
          if(existing && existing.title!==title)throw Error('这个题号已经对应其他题名，请核对题号。');
          if(!existing)state.questions[qid]={title,source,sourceVersion,versions:[{rules,reason:'首次导入',at:Date.now()}]};
          else if(!existing.source && source)existing.source=source;
          const id='S-'+String(state.next++).padStart(3,'0');added=id;
          const currentRules=state.questions[qid].versions.at(-1).rules;
          const matches=JSON.stringify(currentRules)===JSON.stringify(rules);
          state.samples.unshift({id,qid,title,prompt,transcript,segments,kind:'教研作答',topic:'',pinned:0,reviews:{},drafts:{},hasAudio:false,reference:matches?reference:undefined});
        });
        const recording=$('import-listen')?.files?.[0];
        if(recording){try{await setAudio(added,recording);}catch{notify('作答已导入，录音可以在评阅页重新附上。');}}
        active=added;point=0;tab='review';render();
      });
  }
  let importPreview='';
  function clearImportAudio(){if(importPreview)URL.revokeObjectURL(importPreview);importPreview='';}
  $('modal').addEventListener('close',clearImportAudio);
  async function importFields(file){
    clearImportAudio();
    const host=$('import-extra');if(!host)return;host.replaceChildren();
    if(!file || file.size>1024*1024)return;
    let obj;
    try{obj=JSON.parse(await file.text());}catch{return;}
    if(!obj || typeof obj!=='object' || !host.isConnected || $('json-file').files[0]!==file)return;
    if(!obj.transcript?.trim?.()){
      host.innerHTML='<label class="formfield">本机录音（可选）<input type="file" id="import-listen" accept="audio/*"></label><audio id="import-player" controls hidden></audio>'+
        '<label class="formfield">补入作答原话<textarea id="import-text" rows="4" required></textarea></label>';
    }
    if(!obj.rubric?.length && !Object.hasOwn(data.questions,obj.questionId))
      host.insertAdjacentHTML('beforeend','<label class="formfield">这道题的评价要点（每行一条）<textarea id="import-rules" rows="3" required></textarea></label>');
  }
  function revisionModal(){
    const s=sample();if(!both(s))return;
    const current=data.questions[s.qid].versions.length, base=data.questions[s.qid].versions.at(-1);
    openModal('修订标准 v'+(current+1),'<p class="small">新版本用于尚未开始评阅的作答。两位老师已提交的判断保留当时版本。</p>'+
      base.rules.map((r,i)=>'<div class="formfield">'+(i+1)+' · '+esc(r.label)+'<label class="formfield">部分做到<textarea data-partial="'+i+'" rows="2">'+esc(r.partial || '')+'</textarea></label><label class="formfield">充分做到<textarea data-full="'+i+'" rows="2" required>'+esc(r.full || r.description || '')+'</textarea></label></div>').join('')+
      '<label class="formfield">修订缘由<input type="text" id="reason" maxlength="180" required></label>','保存新版本',async()=>{
        const reason=clean($('reason').value,180);
        const rules=base.rules.map((r,i)=>({...r,partial:$('modal-body').querySelector('[data-partial="'+i+'"]').value.trim(),full:clean($('modal-body').querySelector('[data-full="'+i+'"]').value,900)}));
        if(rules.every((r,i)=>r.partial===(base.rules[i].partial || '') && r.full===(base.rules[i].full || base.rules[i].description || '')))throw Error('请先修改至少一条判断依据。');
        await change(state=>{
          const versions=state.questions[s.qid].versions;if(versions.length!==current)throw Error('标准已更新，请重新打开修订。');
          versions.push({rules,reason,at:Date.now()});
          for(const item of state.samples)if(item.qid===s.qid && !item.pinned)delete item.reference;
        });render();
      });
  }
  document.addEventListener('selectionchange',()=>{
    const sel=window.getSelection(),transcript=$('transcript');
    if(sel?.rangeCount && transcript?.contains(sel.anchorNode) && transcript.contains(sel.focusNode))selectedText=sel.toString().trim();
  });
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('.cite') && !e.target.closest('#transcript'))selectedText='';
  });
  document.addEventListener('click',async event=>{
    const b=event.target.closest('button');if(!b || b.disabled)return;
    try{
      if(b.id==='addSample')importModal();
      else if(b.matches('.close,.cancel'))$('modal').close();
      else if(b.dataset.sample){active=b.dataset.sample;point=0;tab='review';render();}
      else if(b.dataset.tab){if(b.dataset.tab==='compare'&&!both(sample()))return;tab=b.dataset.tab;render();}
      else if(b.dataset.rule!==undefined){point=Number(b.dataset.rule);selectedText='';renderAssessment();}
      else if(b.dataset.level!==undefined){await updateDraft({level:Number(b.dataset.level)});renderAssessment();renderQueue();}
      else if(b.dataset.cite!==undefined){
        const s=sample();if(s.reviews[role])return;
        const para=s.segments[Number(b.dataset.cite)].text;
        const quote=selectedText && para.includes(selectedText)?selectedText:para;
        await updateDraft({quote});selectedText='';window.getSelection()?.removeAllRanges();
        renderAssessment();renderQueue();notify('已引用到「'+version(s).rules[point].label+'」。');
      }else if(b.id==='submit-review'){
        const id=active,who=role;
        await change(state=>{
          const s=state.samples.find(x=>x.id===id);if(s.reviews[who])throw Error('这份评阅已提交。');
          const draft=s.drafts[who]||[],rules=version(s,state).rules;
          const missing=rules.findIndex((_,i)=>!validRow(draft[i],s));
          if(missing!==-1){point=missing;throw Error('请完成「'+rules[missing].label+'」的判断和依据。');}
          s.reviews[who]={rows:draft,at:Date.now(),version:versionNo(s,state)};delete s.drafts[who];
        });render();notify('独立评阅已提交。');
      }else if(b.dataset.mark!==undefined){
        const s=sample(),id=s.id,index=Number(b.dataset.mark),who=role,audio=$('recording');
        if(!audio || !audio.readyState || audio.seeking || !Number.isFinite(audio.currentTime))throw Error('请先播放录音或将进度拖到这一段的开头。');
        const seconds=audio.currentTime,revision=s.audioVersion;
        await change(state=>{
          const item=state.samples.find(x=>x.id===id);
          if(item.audioVersion!==revision)throw Error('录音已更换，请重新定位。');
          item.listeningMarks ||= {};item.listeningMarks[who] ||= {};
          item.listeningMarks[who][index]=seconds;
        },false);
        if(active===id && role===who && b.isConnected){
          b.closest('.seg-meta').innerHTML=segmentControls(sample(),index);
          notify('第 '+(index+1)+' 段已标在 '+time(seconds)+'。');
        }
      }else if(b.dataset.play!==undefined && $('recording')){
        const audio=$('recording'),start=segmentTime(sample(),Number(b.dataset.play));
        if(Number.isFinite(audio.duration) && start>audio.duration)throw Error('这个时间点超出了当前录音的时长。');
        audio.currentTime=start;await audio.play();
      }else if(b.id==='attach')$('audio-file').click();
      else if(b.dataset.exportVersion!==undefined)exportVersion(Number(b.dataset.exportVersion));
      else if(b.id==='revise')revisionModal();
    }catch(e){notify(e.message||'操作未完成。');if(b.id==='submit-review')renderAssessment();}
  });
  document.addEventListener('change',async e=>{
    try {
      const target=e.target;
      if(target.id==='json-file')await importFields(target.files?.[0]);
      else if(target.id==='import-listen'){
        clearImportAudio();const player=$('import-player'),file=target.files?.[0];player.hidden=true;player.removeAttribute('src');
        if(!file)return;
        if(!file.type.startsWith('audio/') || file.size>50*1024*1024){target.value='';throw Error('请选择 50 MB 以内的音频文件。');}
        importPreview=URL.createObjectURL(file);player.src=importPreview;player.hidden=false;
      }
      else if(target.id==='role'){role=target.value;point=0;tab='review';render();}
      else if(target.id==='alt')await updateDraft({alt:target.checked});
      else if(target.id==='rationale')await updateDraft({note:target.value.trim()});
      else if(target.id==='audio-file'){
        const file=target.files[0];if(!file)return;
        if(!file.type.startsWith('audio/') || file.size>50*1024*1024)throw Error('请选择 50 MB 以内的音频文件。');
        const id=active;await setAudio(id,file);if(id===active)render();
      }
    }catch(e){notify(e.message || '改动未能保存。');}
  });
  $('modal-form').addEventListener('submit',async e=>{
    e.preventDefault();if(!modalAction)return;
    const submit=$('modal-submit');submit.disabled=true;
    try{await modalAction();$('modal').close();}catch(error){$('modal').querySelector('.form-error').textContent=error.message||'保存失败。';}
    finally{submit.disabled=false;}
  });
  window.addEventListener('pagehide',dropAudio);
  (async()=>{
    db=await database();await change(()=>{},false);
    if('BroadcastChannel' in window){channel=new BroadcastChannel('kaikoulian-teaching-update');
      channel.onmessage=async()=>{const editing=document.activeElement?.matches('textarea,input')||$('modal').open;
        // An edit is always applied to the latest version atomically. Avoid losing
        // in-progress text, an evidence selection, or local playback during review.
        if(editing||$('recording') && !$('recording').paused)return;
        const q=db.transaction('state').objectStore('state').get('studio');
        q.onsuccess=()=>{data=q.result;render();};
      };
    }
    render();
  })().catch(()=>{$('workspace').textContent='无法打开本机档案，请允许浏览器保存此站点的数据后刷新。';});
})();
