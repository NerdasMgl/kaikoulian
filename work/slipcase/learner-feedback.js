(() => {
  'use strict';
  const tabs = [['strength','答得好的地方'],['gap','欠缺之处'],['next','下次怎么答']];
  let serial = 0;
  const chars = text => Array.from(text);
  const stamp = ms => {
    const seconds = Math.max(0,Math.floor(ms/1000));
    return [Math.floor(seconds/60),seconds%60].map(i=>String(i).padStart(2,'0')).join(':');
  };

  function matches(letters,ref) {
    return ref && Number.isInteger(ref.left) && Number.isInteger(ref.right) &&
      ref.left >= 0 && ref.right > ref.left && ref.right <= letters.length &&
      letters.slice(ref.left,ref.right).join('') === ref.quote;
  }

  function validFindings(report,text) {
    const letters = chars(text);
    if (!Array.isArray(report.findings) || !Array.isArray(report.checks)) return false;
    return report.findings.every(row => tabs.some(([kind])=>kind===row.kind) && row.title?.trim() && row.text?.trim() &&
      Array.isArray(row.refs) && row.refs.every(ref=>matches(letters,ref)) &&
      (row.kind!=='next' || Array.isArray(row.edits) && row.edits.every(edit =>
        ['replace','after'].includes(edit.mode) && edit.text?.trim() && matches(letters,edit.source))));
  }

  // Ranges are Unicode character offsets from the server. Sound is available
  // only for words located in the saved recognizer's timed segments.
  function timedSegments(attempt) {
    const evidence=attempt.evidence;
    if (!attempt.audio?.size || attempt.input==='text' || evidence?.transcriptTimeBasis!=='audio-segment-start') return [];
    const original=attempt.transcript;
    let cursor=0, offset=0;
    const rows=[];
    for (const event of evidence.events || []) {
      if (event.kind!=='transcript' || !event.text?.trim()) continue;
      const text=event.text.trim(), at=original.indexOf(text,cursor);
      if (at<0) continue;
      const left=offset+chars(original.slice(cursor,at)).length, right=left+chars(text).length;
      const start=event.startMs ?? event.atMs, end=event.endMs;
      if (Number.isFinite(start) && start>=0 && Number.isFinite(end) && end>start) rows.push({left,right,start,end});
      cursor=at+text.length; offset=right;
    }
    return rows;
  }

  function clipFor(ref,segments,letters) {
    const rows=segments.filter(row=>row.right>ref.left && row.left<ref.right);
    if (!rows.length) return null;
    let cursor=ref.left;
    // Ignore punctuation between ASR segments. Unmatched spoken words have no reliable audio position.
    for (const row of rows) {
      if (row.left>cursor && /[\p{L}\p{N}]/u.test(letters.slice(cursor,row.left).join(''))) return null;
      cursor=Math.max(cursor,row.right);
    }
    if (cursor<ref.right && /[\p{L}\p{N}]/u.test(letters.slice(cursor,ref.right).join(''))) return null;
    return {start:rows[0].start,end:rows.at(-1).end};
  }

  function drawTranscript(original,edits,ref,make) {
    const letters=chars(original), article=make('article','lf-transcript');
    const add=(tag,text,target=false)=>{
      if (!text) return;
      const node=tag ? make(tag,'',text) : document.createTextNode(text);
      if (target && tag) node.dataset.anchor='true';
      article.append(node);
    };
    if (!edits.length && matches(letters,ref)) {
      add(null,letters.slice(0,ref.left).join('')); add('mark',ref.quote,true);
      add(null,letters.slice(ref.right).join('')); return article;
    }
    let cursor=0;
    for (const edit of [...edits].sort((a,b)=>a.source.left-b.source.left)) {
      const pos=edit.source;
      if (!matches(letters,pos) || pos.left<cursor) continue;
      add(null,letters.slice(cursor,pos.left).join(''));
      const selected=ref && pos.left===ref.left && pos.right===ref.right;
      add(edit.mode==='replace' ? 'del' : null,pos.quote);
      add('ins',edit.text,selected);
      cursor=pos.right;
    }
    add(null,letters.slice(cursor).join(''));
    return article;
  }

  function archived(report,criteria,original) {
    const rows=[];
    const add=(kind,text,title='',quote='')=>{
      if (!text?.trim()) return;
      const refs=[];
      if (quote && original.indexOf(quote)>=0 && original.indexOf(quote)===original.lastIndexOf(quote)) {
        const left=chars(original.slice(0,original.indexOf(quote))).length;
        refs.push({left,right:left+chars(quote).length,quote});
      }
      rows.push({kind,text,title,refs});
    };
    const fields=[['strength','strengths'],['gap','weaknesses'],['next','actions']];
    for (const [kind,field] of fields) {
      if (report[field]?.length) {
        for (const text of new Set(report[field])) add(kind,text);
      } else if (kind==='next') {
        add(kind,report.nextPracticeGoal);
      } else {
        for (const row of report.criteria || []) {
          if (!Number.isInteger(row.level) || (row.level>=2)!==(kind==='strength')) continue;
          add(kind,row.reason,criteria.find(item=>item.id===row.id)?.label,row.quote);
        }
      }
    }
    return rows;
  }

  function render({state,report,rubric,attempt,make,button,showEvidence}) {
    const prior=state.querySelector('.lf-panel:not([hidden])')?.dataset.kind;
    const focusTab=state.querySelector('.lf-tab[aria-selected=true]')===document.activeElement;
    const id='lf-'+(++serial), original=attempt.transcript, letters=chars(original);
    const findings=report.feedbackFormat===2 ? report.findings : archived(report,rubric.criteria,original);
    const groups=Object.fromEntries(tabs.map(([kind])=>[kind,findings.filter(f=>f.kind===kind)]));
    const edits=groups.next.flatMap(f=>f.edits || []);
    const pane={}, controls={};
    const shell=make('div','lf-review'), header=make('header','lf-header');
    const heading=make('div','lf-heading');
    heading.append(make('h2','','本次点评'),make('span','lf-by','DeepSeek'));
    header.append(heading);
    if (Number.isInteger(report.score)) {
      const score=make('p','lf-score');
      score.append(make('strong','',report.score),make('span','','练习估分'));
      header.append(score);
    }
    const summary=make('details','lf-basis');
    summary.append(make('summary','','查看估分依据'),make('p','',report.rationale || report.summary));
    for (const check of report.checks || []) {
      const item=make('div','lf-check');
      item.append(make('strong','','细则 '+check.clause+' · '+check.verdict),make('p','',check.reason));
      summary.append(item);
    }
    const nav=make('div','lf-tabs');
    nav.setAttribute('role','tablist'); nav.setAttribute('aria-label','本次点评');
    shell.append(header,summary,nav);
    function select(kind) {
      shell.dispatchEvent(new Event('learner-feedback-tab',{bubbles:true}));
      for (const [key] of tabs) {
        const active=kind===key;
        controls[key].setAttribute('aria-selected',String(active)); controls[key].tabIndex=active ? 0 : -1;
        pane[key].hidden=!active;
      }
    }
    function show(caller,ref,wantEdits,play) {
      const clip=ref && clipFor(ref,timedSegments(attempt),letters);
      const safeEdits=wantEdits ? edits : [];
      showEvidence({caller,title:wantEdits ? '原话与改写' : '我的原话',clip:play ? clip : null,
        draw(body) {
          function paint(rewrite) {
            const bar=make('div','lf-proof-tools');
            if (wantEdits) {
              const legend=make('span','lf-legend');
              const toggle=button(rewrite ? '只看原话' : '查看改写','lf-switch',()=>{
                paint(!rewrite);
                body.querySelector('.lf-switch')?.focus({preventScroll:true});
              });
              if (rewrite) legend.append(make('del','','原话'),make('ins','','建议说法'));
              else legend.append('原始作答');
              bar.append(legend,toggle);
            } else if (clip) {
              bar.append(make('span','lf-label','对应录音 '+stamp(clip.start)+' – '+stamp(clip.end)));
            }
            const article=drawTranscript(original,rewrite ? safeEdits : [],ref,make);
            body.replaceChildren(bar,article);
            requestAnimationFrame(()=>{
              if (!body.isConnected) return;
              article.querySelector('[data-anchor]')?.scrollIntoView({block:'center',inline:'nearest'});
            });
          }
          paint(wantEdits);
        }});
    }
    function evidence(row,box) {
      if (!row.refs?.length) return;
      box.append(make('p','lf-label',row.context ? '相关原话 · 这里还没说清' : (row.kind==='next' ? '改写位置' : '对应原话')));
      const list=make('div','lf-refs'), segments=timedSegments(attempt), isNext=row.kind==='next';
      for (const ref of row.refs) {
        if (!matches(letters,ref)) continue;
        const clip=clipFor(ref,segments,letters);
        const excerpt=ref.quote.trim();
        const b=button('','lf-ref',()=>show(b,ref,isNext,!isNext));
        const lead=isNext ? '看改写' : clip ? '▶ '+stamp(clip.start) : '看原话';
        b.setAttribute('aria-label',lead+'，'+excerpt);
        if (!matchMedia('(min-width:900px) and (min-height:450px)').matches) b.setAttribute('aria-haspopup','dialog');
        b.append(make('b','',lead),make('span','',excerpt));
        list.append(b);
        if (isNext && clip) {
          const audioButton=button('▶ '+stamp(clip.start)+' 听原句','lf-ref lf-listen',()=>show(audioButton,ref,false,true));
          audioButton.setAttribute('aria-label','听原句，'+excerpt);
          list.append(audioButton);
        }
      }
      box.append(list);
    }
    for (const [kind,label] of tabs) {
      const tab=button(label,'lf-tab',()=>select(kind));
      tab.id=id+'-tab-'+kind;
      tab.setAttribute('role','tab'); tab.setAttribute('aria-controls',id+'-'+kind);
      tab.addEventListener('keydown',event=>{
        const index=tabs.findIndex(([k])=>k===kind), key=event.key;
        const next=key==='ArrowRight' ? (index+1)%3 : key==='ArrowLeft' ? (index+2)%3 : key==='Home' ? 0 : key==='End' ? 2 : -1;
        if (next<0) return;
        event.preventDefault(); select(tabs[next][0]); controls[tabs[next][0]].focus();
      });
      controls[kind]=tab; nav.append(tab);
      const section=make('section','lf-panel'); section.dataset.kind=kind; section.id=id+'-'+kind;
      section.setAttribute('role','tabpanel'); section.setAttribute('aria-labelledby',tab.id); section.tabIndex=0;
      const toolbar=make('div','lf-panel-head');
      toolbar.append(make('span','lf-count',groups[kind].length+(kind==='next' ? ' 条建议' : ' 条点评')));
      const allEdits=kind==='next' && edits.length>0;
      const all=button(allEdits ? '查看全部改写' : '查看作答原文','lf-text-button',()=>show(all,null,allEdits,false));
      if (!matchMedia('(min-width:900px) and (min-height:450px)').matches) all.setAttribute('aria-haspopup','dialog');
      toolbar.append(all); section.append(toolbar);
      for (const row of groups[kind]) {
        const item=make('article','lf-finding');
        if (row.title) item.append(make('h3','',row.title));
        item.append(make('p','lf-detail',row.text));
        if (kind==='next') {
          for (const [names,from,caption] of [[row.keep,'strength','保留'],[row.fix,'gap','补足']]) {
            for (const n of names || []) {
              const related=groups[from][n-1]; if (!related) continue;
              const relation=make('p','lf-relation'); relation.append(make('strong','',caption),related.title); item.append(relation);
            }
          }
        }
        evidence(row,item); section.append(item);
      }
      if (!groups[kind].length) section.append(make('p','lf-empty',{
        strength:'这份点评还没有确认可保留的具体做法。',gap:'这份点评没有指出具体欠缺。',next:report.partial?'改写正在核对。你可以先看这次答得好的地方和欠缺之处。':'这份点评没有给出下一步建议。'}[kind]));
      pane[kind]=section; shell.append(section);
    }
    const selected=tabs.some(([kind])=>kind===prior) ? prior : 'strength';
    select(selected); state.replaceChildren(shell);
    if(focusTab) controls[selected].focus({preventScroll:true});
    if (attempt.cloudScope && attempt.cloudScope===window.practiceCloud?.scope && rubric.releaseVersion) {
      window.mountDirectReview?.({state,shell,report,attempt,make,button,openQuote:(caller,ref)=>show(caller,ref,false,true)});
    }
    const rated=report.criteria.filter(row=>Number.isInteger(row.level) && row.level<3).sort((a,b)=>a.level-b.level);
    const focus=rated.find(row=>row.id===report.nextPracticeCriterionId) || rated[0];
    return {strength:pane.strength,improve:pane.gap,focus:focus && {...rubric.criteria.find(c=>c.id===focus.id),...focus}};
  }
  window.learnerFeedback={render,validFindings};
})();
