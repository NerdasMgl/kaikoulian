(() => {
  'use strict';

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, className, action) {
    const node = make('button', className, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }
  function dateText(time) {
    return new Intl.DateTimeFormat('zh-CN', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false}).format(new Date(time));
  }
  const levels = ['待展开','部分体现','已体现'];
  const rated = finding => Number.isInteger(finding.level) && finding.level >= 0 && finding.level <= 2;
  const findingsOf = attempt => Array.isArray(attempt.findings) ? attempt.findings : [];

  function entries(sessions) {
    return sessions.flatMap(session => session.attempts.map((attempt,index) => ({session, attempt, index})));
  }

  function latestReview(attempt) {
    return attempt.coachingReviews?.findLast(entry =>
      entry.attemptId === attempt.id && entry.questionId === attempt.questionId &&
      entry.transcript === attempt.transcript && entry.result?.provider === 'DeepSeek' &&
      entry.result.questionId === attempt.questionId && entry.rubricVersion === entry.result.rubricVersion);
  }

  function reviewedCriteria(attempt,review) {
    const assets = (window.practiceAssetsForAttempt ? window.practiceAssetsForAttempt(attempt) : window.practiceQuestionAssets?.[attempt.questionId]);
    const definitions = assets?.version === review.rubricVersion ? assets.criteria : [];
    return review.result.criteria.map(row => ({...definitions?.find(c=>c.id===row.id),...row}));
  }

  function skillSamples(all,skill) {
    const model = [], legacy = [], modelIds = new Set(), legacyIds = new Set();
    for (const entry of all) {
      const attempt = entry.attempt;
      if (!attempt.transcript?.trim()) continue;
      const review = latestReview(attempt);
      if (review && !modelIds.has(attempt.questionId)) {
        const related = reviewedCriteria(attempt,review).filter(f=>f.skill===skill);
        if (related.length && related.every(f=>Number.isInteger(f.level) && f.level>=0 && f.level<=3 &&
            (f.level===0 ? review.transcriptComplete && f.quote==='' : f.quote && attempt.transcript.includes(f.quote)))) {
          const level = Math.min(...related.map(row=>row.level));
          modelIds.add(attempt.questionId);
          model.push({...entry,level,related,model:true,grade:level+' 档'});
        }
      }
      if (legacyIds.has(attempt.questionId)) continue;
      const related = findingsOf(attempt).filter(f=>f.skill===skill);
      if (related.length && related.every(f=>rated(f) && f.quote && attempt.transcript.includes(f.quote))) {
        const level = Math.min(...related.map(row=>row.level));
        legacyIds.add(attempt.questionId);
        legacy.push({...entry,level,related,model:false,grade:levels[level]});
      }
    }
    return model.length ? model : legacy;
  }

  function barClass(sample) {
    return 'pg-bar '+(sample.model ? 'pg-ai-' : 'pg-bar-')+sample.level;
  }

  window.createPracticeJournal = function createPracticeJournal({host,store,onExit,onRetry,returnLabel = () => '返回题架'}) {
    let saved = [], views = [], loadId = 0;
    let players = [];

    function releaseAudio() {
      for (const {audio,url} of players) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        if (url) URL.revokeObjectURL(url);
      }
      players = [];
    }
    function close() {
      loadId++;
      releaseAudio();
      host.hidden = true;
      host.replaceChildren();
      views = [];
      saved = [];
    }
    function exit() { close(); onExit(); }

    function placePlayer(container,source,label='回听作答录音') {
      const recording = source instanceof Blob;
      if (recording ? !source.size : typeof source !== 'string' || !source) return;
      const audio = make('audio','pj-audio');
      const url = recording ? URL.createObjectURL(source) : null;
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = url || source;
      audio.setAttribute('aria-label',label);
      // Chrome's MediaRecorder omits WebM duration. Seeking past the end of a
      // local blob lets the browser locate the last audio packet for its slider.
      if (recording && /webm/i.test(source.type)) audio.addEventListener('loadedmetadata',() => {
        if (Number.isFinite(audio.duration) || !audio.paused || audio.currentTime) return;
        const probe = 24*60*60;
        const rewind = () => {
          if (audio.paused && audio.hasAttribute('src') &&
              (audio.currentTime>=probe || Math.abs(audio.currentTime-audio.duration)<0.2)) audio.currentTime=0;
        };
        audio.addEventListener('seeked',rewind,{once:true});
        try { audio.currentTime=probe; }
        catch { audio.removeEventListener('seeked',rewind); }
      },{once:true});
      audio.addEventListener('play', () => players.forEach(p => { if (p.audio !== audio) p.audio.pause(); }));
      audio.addEventListener('error', () => {
        if (!audio.hasAttribute('src') || !container.isConnected || container.querySelector('.pj-audio-error')) return;
        container.append(make('p','pj-muted pj-audio-error',recording ? '当前浏览器无法播放这段录音。' : '范例音频暂时无法播放，可以阅读下方全文。'));
      });
      players.push({audio,url});
      container.append(audio);
      return audio;
    }

    const records = v => v.example ? (store.examples || []) : saved;
    function go(view) {
      if (views.length) views[views.length-1].scroll = (host.querySelector('.pr-review-layout') || host.querySelector('.pj-page'))?.scrollTop || 0;
      views.push(view);
      render();
    }
    function back() {
      if (views.length < 2) { exit(); return; }
      views.pop();
      render();
    }
    function clockTime(ms) {
      const seconds = Math.floor(Math.max(0, ms) / 1000);
      return String(Math.floor(seconds / 60)).padStart(2,'0') + ':' + String(seconds % 60).padStart(2,'0');
    }
    function answerPanel(attempt,label) {
      const section = make('details','pr-disclosure');
      section.append(make('summary','',label));
      const body = make('div','pr-fold-body');
      const text = attempt.transcript?.trim();
      if (text) body.append(make('p','pr-prose',text));
      if (!text && !attempt.audio?.size) body.append(pad('这次没有保存作答内容。'));
      section.append(body);
      let player;
      section.addEventListener('toggle',() => {
        if (section.open && !player) player = placePlayer(body,attempt.audio);
        else if (!section.open) player?.pause();
      });
      return section;
    }
    function reviewSheet(page,label,className,onOpen) {
      const layer=make('div','pr-sheet-layer');
      layer.hidden=true;
      const sheet=make('section','pr-sheet');
      sheet.setAttribute('role','dialog');
      sheet.setAttribute('aria-modal','true');
      sheet.setAttribute('aria-label',label);
      const head=make('header','pr-sheet-head'), body=make('div','pr-sheet-body');
      const closeButton=button('关闭','pr-sheet-close',dismiss);
      const title=make('h2','',label);
      head.append(title,closeButton);
      sheet.append(head,body);
      layer.append(sheet);
      page.append(layer);
      let returnTo;
      const trigger=button(label,className,()=>open(trigger));
      function open(caller=trigger,heading=label) {
        returnTo=caller;
        title.textContent=heading;
        sheet.setAttribute('aria-label',heading);
        layer.hidden=false;
        for (const child of page.children) if (child!==layer) child.inert=true;
        closeButton.focus({preventScroll:true});
        body.scrollTop=0;
        onOpen?.(body);
      }
      trigger.setAttribute('aria-haspopup','dialog');
      function dismiss() {
        layer.hidden=true;
        for (const child of page.children) child.inert=false;
        layer.querySelectorAll('audio').forEach(player=>player.pause());
        returnTo?.focus({preventScroll:true});
      }
      layer.addEventListener('click',event=>{ if(event.target===layer) dismiss(); });
      layer.addEventListener('keydown',event=>{
        if (event.key==='Escape') {event.stopPropagation();event.preventDefault();dismiss();return;}
        if (event.key!=='Tab') return;
        const controls=[...sheet.querySelectorAll('button:not(:disabled),summary,a[href],audio[controls],[tabindex="0"]')].filter(node=>node.getClientRects().length);
        const first=controls[0], last=controls.at(-1);
        if ((event.shiftKey && document.activeElement===first)||(!event.shiftKey && document.activeElement===last)) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
      });
      return {trigger,body,open};
    }
    function renderSpokenExample(body,study,assets) {
      const sheet=body.closest('.pr-sheet');
      const player=make('section','pr-example-player');
      player.append(make('h3','','听范例'));
      placePlayer(player,assets.exampleAudio,'播放本题完整口述范例');
      const article=make('article','pr-example-text');
      article.setAttribute('aria-label','范例原文');
      body.replaceChildren();
      if (assets.exampleAudio) body.append(player);
      if (study.annotations?.length) body.append(make('small','pr-example-hint','点划线处可看讲解'));
      body.append(article);
      const note=make('aside','pr-example-note');
      note.hidden=true;
      note.id='pr-example-annotation';
      note.setAttribute('role','dialog');
      note.setAttribute('aria-labelledby','pr-example-annotation-title');
      note.setAttribute('aria-describedby','pr-example-annotation-why');
      const dim=make('h3'), why=make('p');
      dim.id='pr-example-annotation-title'; why.id='pr-example-annotation-why';
      const dismiss=button('×','pr-note-close',()=>hide(true));
      dismiss.setAttribute('aria-label','关闭讲解');
      note.append(dim,dismiss,why);
      // Keep the note inside the phone's sheet and outside its scrolling text.
      sheet.append(note);
      let active, lineNumber=0, openedAtScroll=0;
      const resize=new ResizeObserver(()=>{ if (active) position(); });

      function hide(restoreFocus=false) {
        if (!active) return;
        const control=active;
        active=null;
        resize.disconnect();
        note.hidden=true;
        control.setAttribute('aria-expanded','false');
        if (restoreFocus) control.focus({preventScroll:true});
      }
      function position() {
        const rect=sheet.getBoundingClientRect(), bounds=body.getBoundingClientRect();
        if (!rect.height || !sheet.offsetHeight) {hide();return;}
        const scale=rect.height/sheet.offsetHeight;
        const lines=Array.from(active.parentElement.getClientRects());
        const line=lines[Math.min(lineNumber,lines.length-1)];
        if (!line) return;
        const top=(bounds.top-rect.top)/scale, bottom=(bounds.bottom-rect.top)/scale;
        note.style.maxHeight=(bottom-top)+'px';
        const h=note.offsetHeight;
        const below=(line.bottom-rect.top)/scale+7;
        const above=(line.top-rect.top)/scale-h-7;
        note.style.top=Math.max(top,Math.min(below+h<=bottom ? below : above,bottom-h))+'px';
      }
      function show(event,control,annotation) {
        event.preventDefault();
        if (active===control) {hide(true);return;}
        hide();
        active=control;
        openedAtScroll=body.scrollTop;
        control.setAttribute('aria-expanded','true');
        dim.textContent=annotation.dimension;
        why.textContent=annotation.why;
        const lines=Array.from(control.parentElement.getClientRects());
        const y=event.detail ? event.clientY : Math.max(lines[0].top,body.getBoundingClientRect().top);
        lineNumber=Math.max(0,lines.findIndex(line=>line.bottom>=y));
        note.hidden=false;
        position();
        resize.observe(sheet);
        dismiss.focus({preventScroll:true});
      }
      sheet.parentElement.addEventListener('click',event=>{
        if (active && !note.contains(event.target) && !event.target.closest('.pr-example-phrase')) hide();
      });
      sheet.addEventListener('keydown',event=>{
        if (active && event.key==='Escape') {
          event.preventDefault();event.stopPropagation();hide(true);
        }
      });
      sheet.addEventListener('focusin',event=>{
        if (active && event.target!==active && !note.contains(event.target)) hide();
      });
      body.addEventListener('scroll',()=>{
        if (active && Math.abs(body.scrollTop-openedAtScroll)>1) hide(note.contains(document.activeElement));
      },{passive:true});

      for (const [i,text] of study.exampleParagraphs.entries()) {
        const paragraph=make('p');
        const passages=(study.annotations || []).filter(a=>a.paragraph===i && a.quote)
          .map(a=>({annotation:a,start:text.indexOf(a.quote)})).sort((a,b)=>a.start-b.start);
        let cursor=0;
        for (const {annotation,start} of passages) {
          if (start<cursor) continue;
          // A native button supplies keyboard activation. Its wrapping label lets a
          // multi-line quotation flow with the surrounding Chinese prose.
          const mark=make('label','pr-example-phrase');
          const control=make('button','pr-phrase-control');
          control.type='button';
          control.setAttribute('aria-haspopup','dialog');
          control.setAttribute('aria-expanded','false');
          control.setAttribute('aria-controls',note.id);
          mark.append(control,annotation.quote);
          mark.addEventListener('click',event=>show(event,control,annotation));
          paragraph.append(text.slice(cursor,start),mark);
          cursor=start+annotation.quote.length;
        }
        paragraph.append(text.slice(cursor));
        article.append(paragraph);
      }
    }
    function questionBook(page,title,attempt) {
      const book=make('section','pr-book'), head=make('div','pr-book-head');
      const prompt=attempt.prompt || store.questionPrompt?.(attempt.questionId) || '';
      const assets=(window.practiceAssetsForAttempt ? window.practiceAssetsForAttempt(attempt) : window.practiceQuestionAssets?.[attempt.questionId]) || {};
      const label=assets.study ? '答题范例' : (assets.template ? '题型自评标准' : '答题要点');
      const points=reviewSheet(page,label,'pr-open-rubric',body=>{
        if (body.hasChildNodes()) return;
        if (assets.study) {
          async function load() {
            body.replaceChildren(pad('正在读取答题范例…'));
            try {
              const response=await fetch(assets.study,{cache:'no-cache'});
              if (!response.ok) throw new Error();
              const study=await response.json();
              if (!Array.isArray(study.exampleParagraphs) || !study.exampleParagraphs.length ||
                  (study.questionId && study.questionId!==attempt.questionId)) throw Error();
              if (body.isConnected) renderSpokenExample(body,study,assets);
            } catch {
              body.replaceChildren(pad('暂时读不到这道题的答题范例。'),button('重新读取','pj-text-button',load));
            }
          }
          load();
          return;
        }
        if (assets.template) {
          body.append(make('p','pr-caption','回看自己的作答，找出支持每项判断的原话。展开各项可查看 0 至 3 档的标准。'));
          if (attempt.transcript?.trim() || attempt.audio?.size) {
            body.append(answerPanel(attempt, attempt.audio?.size ? '回听录音与核对逐字稿' : '对照我的作答'));
          }
          for (const criterion of assets.criteria) {
            const item=make('details','pr-standard');
            item.append(make('summary','',criterion.label),make('p','pr-prose',criterion.description));
            const levels=make('dl','pr-standard-levels');
            for (const [level,anchor] of Object.entries(criterion.levels)) {
              levels.append(make('dt','',level+' 档'),make('dd','',anchor));
            }
            item.append(levels);
            body.append(item);
          }
          return;
        }
        const list=make('ol','pr-criteria');
        for (const point of assets.release?.criteria || window.practiceGuide?.rules.get(attempt.questionId) || findingsOf(attempt)) {
          const item=make('li');
          item.append(make('h3','',point.label),make('p','',point.answerGuide || point.description || point.advice));
          list.append(item);
        }
        body.append(make('p','pr-book-full',prompt),list.children.length ? list : pad('这道题的答题要点还在整理中。'));
      });
      book.setAttribute('aria-label','题本');
      head.append(title,points.trigger);
      const copy=make('div','pr-book-copy');
      if (prompt) copy.append(make('p','pr-question-text',prompt));
      book.append(head,copy);
      return book;
    }
    function dimensionSheet(page) {
      const {trigger,body}=reviewSheet(page,'各维度点评','pr-open-dimensions');
      trigger.hidden=true;
      function show(report,criteria) {
        const list=make('ul','pr-dimension-list');
        for (const criterion of criteria) {
          const row=report.criteria.find(item=>item.id===criterion.id);
          if (!row) continue;
          const item=make('li','pr-dimension');
          const heading=make('div','pr-dimension-head');
          const grade=Number.isInteger(row.level) ? row.level+' 档' : '无法判断';
          heading.append(make('h3','',criterion.label || row.label),make('span','pr-dimension-grade',grade));
          item.append(heading,make('p','pr-dimension-reason',row.reason));
          if (row.quote?.trim()) {
            const quote=make('blockquote','pr-dimension-quote',row.quote);
            quote.prepend(make('span','pr-dimension-source','作答原话'));
            item.append(quote);
          }
          list.append(item);
        }
        body.replaceChildren(list);
        trigger.hidden=!list.children.length;
        trigger.textContent='查看全部 '+list.children.length+' 项点评';
      }
      return {trigger,show};
    }
    function answerSource(page,attempt) {
      const {trigger,body}=reviewSheet(page,attempt.input==='text' ? '作答原文' : '录音与逐字稿','pr-record-line');
      const audio=placePlayer(body,attempt.audio);
      if (attempt.interrupted) body.append(make('p','pr-interrupted',audio ? '录音中途停止，已保存中断前的片段。' : '录音中途停止。'));
      const transcript=make('div','pr-transcript');
      body.append(transcript);
      return {trigger,body,audio,transcript};
    }

    function seekRecording(audio,seconds) {
      try {
        audio.currentTime = Math.min(seconds,Number.isFinite(audio.duration) ? audio.duration : Infinity);
        audio.play().catch(()=>{});
      } catch { audio.focus(); }
    }

    function showTranscript(panel,attempt,audio,state,retry,errorMessage) {
      panel.replaceChildren();
      panel.dataset.transcription = state;
      const text = attempt.transcript?.trim();
      if (state !== 'ready') {
        const notice = make('div','pr-transcript-notice');
        const messages = {
          pending:'正在识别录音…', available:'正在识别录音…', empty:'这段录音里没有识别到清晰的人声。',
          error:errorMessage || attempt.transcription?.message || '这次语音识别未完成，可以重新识别已保存的录音。',
          missing:attempt.input === 'text' ? '这次没有保存作答文字。' : '这次没有保存可供识别的录音。'
        };
        const status = make('p','pr-caption',messages[state]);
        status.setAttribute('role','status');
        notice.append(status);
        if (state === 'error' && audio) notice.append(button('重新识别','pr-retry-transcript',retry));
        panel.append(notice);
        if (text) panel.append(make('p','pr-caption pr-transcript-hint','已保存的实时转写'));
      }
      const allEvents = attempt.evidence?.events || [];
      const speech = allEvents.filter(e=>e.kind === 'transcript' && e.text?.trim() && Number.isFinite(e.atMs)).sort((a,b)=>a.atMs-b.atMs);
      if (attempt.input !== 'text' && speech.length) {
        const approximate = attempt.evidence.transcriptTimeBasis !== 'audio-segment-start';
        const note = attempt.evidence.transcriptStatus === 'partial' ? '仅识别到部分原话。' : '';
        const guidance = [note,approximate ? '时间为约数。' : '',audio ? '点时间回听原声。' : ''].join('');
        if (guidance) panel.append(make('p','pr-caption pr-transcript-hint',guidance));
        const list = make('ol','pr-transcript-lines');
        list.setAttribute('aria-label','按时间排列的逐字稿');
        const more = make('ol','pr-transcript-lines');
        more.start = 4;
        speech.forEach((event,i)=>{
          const start = event.startMs ?? event.atMs;
          const row = make('li','pr-transcript-line'), label = clockTime(start);
          let stamp;
          if (audio) {
            // Earlier browser transcripts timestamp the result arrival rather than speech onset.
            const seekMs = approximate ? Math.max(0,speech[i-1]?.atMs || 0,start-5000) : start;
            stamp = button(label,'pr-stamp',()=>seekRecording(audio,seekMs/1000));
            stamp.setAttribute('aria-label','从 '+label+' 回听这句');
          } else stamp = make('span','pr-stamp',label);
          const words = make('span','pr-utterance',event.text);
          if (event.final === false) words.append(make('small','pr-provisional','临时转写'));
          row.append(stamp,words);
          (i < 3 ? list : more).append(row);
        });
        panel.append(list);
        if (more.children.length) {
          const rest = make('details','pr-more-lines');
          rest.append(make('summary','','展开其余 '+more.children.length+' 段'),more);
          panel.append(rest);
        }
      } else if (text) {
        panel.append(make('p','pr-prose',text));
      }
      const quiet = allEvents.filter(e => e.kind === 'quiet' && Number.isFinite(e.startMs) && e.endMs>e.startMs);
      if (quiet.length) {
        const detail = make('details','pr-quiet-intervals');
        detail.append(make('summary','','较长的安静片段 · '+quiet.length+' 处'));
        for (const event of quiet) {
          const time = clockTime(event.startMs);
          const line = make('div','pr-quiet-line');
          const anchor = audio ? button(time,'pr-stamp',()=>seekRecording(audio,event.startMs/1000)) : make('span','pr-stamp',time);
          if (audio) anchor.setAttribute('aria-label','回听 '+time+' 的安静片段');
          line.append(anchor,make('span','','低音量持续 '+Number(((event.endMs-event.startMs)/1000).toFixed(1))+' 秒'));
          detail.append(line);
        }
        panel.append(detail);
      }
    }
    function quoteBlock(quote,label) {
      const wrap = make('div','pj-quote');
      wrap.append(make('span','pj-small',label),make('blockquote','',quote));
      return wrap;
    }
    function navigation(title,view) {
      const nav = make('nav','pj-nav');
      const prev = views[views.length-2];
      const label = !prev ? returnLabel() : prev.kind === 'growth' ? '成长记录' : prev.kind === 'skill' ? '能力记录' : '作答复盘';
      const backButton = button(label,'pj-back',back);
      backButton.setAttribute('aria-label',!prev ? label : '返回'+label);
      nav.append(backButton);
      if (view.example) nav.append(make('span','pj-demo-tag','示例记录'));
      else if (view.kind === 'sample') nav.append(make('span','pj-demo-tag','点评示例'));
      const h = make('h1','pj-h1',title);
      h.tabIndex = -1;
      return [nav,h];
    }
    function pad(text) {return make('p','pj-note',text);}
    function sectionTitle(text) {return make('h2','pj-section-title',text);}
    function empty(title,text) {
      const wrap = make('div','pj-empty');
      wrap.append(make('h2','',title),pad(text));
      return wrap;
    }
    function reviewLayout(book,evaluation,dimensions,source) {
      const layout=make('div','pr-review-layout');
      layout.tabIndex=0;
      layout.setAttribute('role','region');
      layout.setAttribute('aria-label','题目与点评');
      const tools=make('div','pr-review-tools');
      tools.append(dimensions.trigger,source);
      layout.append(book,evaluation,tools);
      return layout;
    }

    function retryResult(attempt,original,entry,rubric) {
      const target=attempt.retryTarget;
      if (!target || target.questionId!==attempt.questionId) return;
      const section=make('section','pr-target-result');
      section.append(make('h2','','上次要改的地方'),make('p','',target.advice));
      const criterion=rubric.criteria.find(row=>row.id===target.criterionId);
      if (!criterion || rubric.version!==target.rubricVersion) {
        section.append(make('p','','评分标准已更新，两次档位暂时无法对照。'));
        return section;
      }
      const change=window.compareQuestionReviews(original,entry.result,{...rubric,criteria:[criterion]},entry);
      const row=change.rows[0];
      const current=entry.result.criteria.find(point=>point.id===criterion.id);
      if (row) {
        const outcome=row.after>row.before ? '有进步' : row.after<row.before ? '有回落' : '持平';
        section.append(make('h3','',criterion.label+' · '+outcome+'（'+row.before+' → '+row.after+' 档）'));
      } else {
        section.append(make('h3','',criterion.label+' · 暂无法比较两次档位'));
      }
      if (current?.reason) section.append(make('p','',current.reason));
      if (current?.quote) section.append(make('blockquote','',current.quote));
      return section;
    }

    function sampleView(page,v) {
      const [nav,title] = navigation(v.question.title,v);
      page.classList.add('pr-recap');
      const attempt={questionId:v.question.id,input:'audio'};
      const book=questionBook(page,title,attempt);
      const evaluation=make('div','pr-evaluation');
      const panel=make('section','pr-coach');
      evaluation.append(panel);
      const source=answerSource(page,attempt);
      const dimensions=dimensionSheet(page);
      const layout=reviewLayout(book,evaluation,dimensions,source.trigger);
      page.append(nav,layout);
      async function load() {
        const status = make('p','pr-caption','正在读取示例…');
        status.setAttribute('role','status');
        panel.replaceChildren(status);
        try {
          const response = await fetch(window.practiceQuestionAssets[v.question.id].sample);
          if (!response.ok) throw Error();
          const sample = await response.json();
          if (sample.questionId !== v.question.id || !sample.report?.criteria?.length) throw Error();
          if (!panel.isConnected) return;
          title.textContent = sample.title;
          panel.replaceChildren();
          window.mountReviewSample({panel,sample,make});
          dimensions.show(sample.report,sample.report.criteria);
          source.transcript.replaceChildren(make('p','pr-caption','示例逐字稿 · 未附录音'),make('p','pr-prose',sample.transcript));
        } catch {
          if (!panel.isConnected) return;
          status.textContent = '暂时读不到这份点评示例。';
          panel.replaceChildren(status,button('重新读取','pj-text-button',load));
        }
      }
      load();
    }
    function sessionView(page,v,list) {
      const session=list.find(item=>item.id===v.id);
      if (!session?.attempts?.length) {
        page.append(...navigation('作答复盘',v),empty('这场作答还没有记录','可以在成长记录中查看已保存的作答。'),button('成长记录','pj-secondary',() => go({kind:'growth',example:v.example})));
        return;
      }
      const index=Math.max(0,Math.min(v.index || 0,session.attempts.length-1));
      const attempt=session.attempts[index];
      const all=entries(list), current=all.findIndex(e=>e.session.id===session.id && e.index===index);
      const previous=all.slice(0,current).filter(e=>e.attempt.questionId===attempt.questionId);
      const comparisonEntry=attempt.retryTarget
        ? previous.find(item=>item.attempt.id===attempt.retryTarget.sourceAttemptId)
        : previous.at(-1);
      const last=comparisonEntry?.attempt;
      const [nav,title]=navigation(attempt.title,v);
      page.classList.add('pr-recap');
      const book=questionBook(page,title,attempt);
      page.append(nav);
      if (session.attempts.length>1) {
        const picker=make('div','pj-picker');
        picker.setAttribute('role','group');
        picker.setAttribute('aria-label','选择复盘题目');
        session.attempts.forEach((a,i) => {
          const tab=button('第 '+(i+1)+' 题','pj-tab',() => {
            v.index=i; v.scroll=0; render();
            host.querySelector('.pj-tab[aria-pressed="true"]')?.focus({preventScroll:true});
          });
          tab.setAttribute('aria-pressed',String(i===index));
          picker.append(tab);
        });
        page.append(picker);
      }
      const {trigger,body:recordBody,audio,transcript}=answerSource(page,attempt);
      const wide=matchMedia('(min-width:900px) and (min-height:450px)');
      const proof=make('aside','lf-proof lh-inline-proof');
      const proofTitle=make('h2','','我的原话');
      const proofText=make('div','lf-proof-content');
      proof.append(proofTitle,proofText);
      function resetProof() {
        proofTitle.textContent='我的原话';
        proofText.replaceChildren(make('article','lf-transcript',attempt.transcript?.trim() || '原文会在转写完成后出现。'));
        proof.scrollTop=0;
        inlinePlayer?.pause();
      }
      function playerFor(container) {
        const player=placePlayer(container,attempt.audio,'回听我的原始作答');
        player?.addEventListener('timeupdate',()=>{
          if (player.clipEnd!=null && player.currentTime>=player.clipEnd) {
            player.clipEnd=null;
            player.pause();
          }
        });
        return player;
      }
      let citationSheet,citationText,citationPlayer,inlinePlayer;
      function showEvidence({caller,title,clip,draw}) {
        let player,target;
        if (wide.matches) {
          if(!inlinePlayer) {
            inlinePlayer=playerFor(proof);
            if(inlinePlayer) proof.insertBefore(inlinePlayer,proofText);
          }
          proofTitle.textContent=title;
          target=proofText;
          player=inlinePlayer;
        } else {
          if (!citationSheet) {
            citationSheet=reviewSheet(page,'我的原话','',null);
            citationSheet.body.classList.add('lf-proof');
            citationPlayer=playerFor(citationSheet.body);
            citationText=make('div','lf-proof-content');
            citationSheet.body.append(citationText);
          }
          citationSheet.open(caller,title);
          target=citationText;
          player=citationPlayer;
        }
        if(player) {player.pause(); player.clipEnd=null;}
        draw(target);
        if (clip && player) {
          player.clipEnd=clip.end/1000;
          seekRecording(player,clip.start/1000);
        }
      }
      recordBody.prepend(make('p','pr-meta','本题第 '+(previous.length+1)+' 次作答 · '+dateText(session.endedAt)));
      const historyComparison = last && !v.example && !attempt.retryTarget
        ? make('div','pr-history-comparison') : null;
      const dimensions=dimensionSheet(page), evaluation=make('div','pr-evaluation');
      const layout=reviewLayout(book,evaluation,dimensions,trigger);
      evaluation.after(proof);
      evaluation.addEventListener('learner-feedback-tab',resetProof);
      page.append(layout);
      let retryTarget=null;
      function retry(target) {
        close();
        onRetry(attempt.questionId,session.id,index,target);
      }
      const retryButton=button('整题再答一次','pr-retry-action',()=>retry(retryTarget));
      if (!v.example) page.append(retryButton);
      function showCoaching() {
        resetProof();
        evaluation.replaceChildren();
        dimensions.trigger.hidden=true;
        retryTarget=null;
        retryButton.textContent='整题再答一次';
        historyComparison?.replaceChildren();
        const findings = findingsOf(attempt);
        const state = transcript.dataset.transcription;
        const waiting = state === 'available' || state === 'pending';
        if (waiting || !attempt.transcript?.trim()) {
          const panel = make('section','pr-coach pr-coach-notice');
          panel.setAttribute('role','status');
          let title = '本次暂无点评', note = '这次练习没有保存可供点评的作答。';
          if (waiting) {
            title = '正在整理你的作答';
            note = '正在转写录音，完成后会自动生成反馈。';
          } else if (state === 'empty') {
            note = '录音中没有识别到清晰的人声，可以展开原声回听。';
          } else if (state === 'error') {
            note = '录音已保存，重新识别后即可继续点评。';
          }
          panel.append(make('h2','',title),make('p','pr-caption',note));
          if (state === 'error' && audio) panel.append(button('重新识别','pr-retry-transcript',()=>transcribe(true)));
          evaluation.append(panel);
          return;
        }
        if (!v.example) {
          const panel = make('section','pr-coach');
          evaluation.append(panel);
          window.mountQuestionCoaching({panel,sessionId:session.id,index,attempt,previousEntry:comparisonEntry,historyComparison,store,make,button,showEvidence,
            onOpenStandards:() => book.querySelector('.pr-open-rubric').click(),
            onReport(entry,rubric,focus) {
              dimensions.show(entry.result,rubric.criteria);
              if (focus && attempt.id) {
                const advice=entry.result.nextPracticeCriterionId===focus.id ? entry.result.nextPracticeGoal : focus.reason;
                retryTarget={questionId:attempt.questionId,sourceAttemptId:attempt.id,rubricVersion:rubric.version,
                  criterionId:focus.id,label:focus.label,advice};
                retryButton.textContent='针对这个问题再答一次';
              }
              evaluation.querySelector('.pr-target-result')?.remove();
              if (attempt.retryTarget) {
                const result=retryResult(attempt,last,entry,rubric);
                if (result) evaluation.prepend(result);
              }
            }
          });
        } else if (findings.length) {
          const confirmed=findings.filter(f=>rated(f) && f.quote && attempt.transcript.includes(f.quote));
          const changes=last ? sameQuestionChanges([previous.at(-1),{attempt}]) : [];
          const zones=make('div','pr-local-zones');
          for (const positive of [true,false]) {
            const section=make('section','pr-feedback-zone '+(positive ? 'pr-strength' : 'pr-improve'));
            section.append(make('h2','pr-zone-title',positive ? '答得好的地方' : '还要改进的地方'));
            const rows=confirmed.filter(f=>positive ? f.level===2 : f.level<2).sort((a,b)=>a.level-b.level);
            for (const f of rows) {
              const item=make('div','pr-feedback-finding');
              item.append(make('h3','pr-finding-title',f.label),make('p','pr-finding-body',positive ? '“'+f.quote+'”' : f.advice));
              section.append(item);
            }
            if (!rows.length) section.append(make('p','pr-finding-body',positive ? '根据现有作答，暂时无法确认具体亮点。' : '根据现有作答，暂时无法确认具体不足。'));
            const change=changes.find(c=>positive ? c.now>c.before : c.now<c.before);
            if (change) section.append(make('p','pr-change-detail','与上次相比，'+change.label+'从「'+levels[change.before]+'」变为「'+levels[change.now]+'」。'));
            zones.append(section);
          }
          evaluation.append(zones);
        } else {
          const panel = make('section','pr-coach pr-coach-notice');
          panel.append(make('h2','','本题待点评'),make('p','pr-caption','这道题的作答标准尚未录入，可展开查看本次作答。'));
          evaluation.append(panel);
        }
      }
      let converting = false;
      async function transcribe(retry=false) {
        if (converting || !transcript.isConnected) return;
        converting = true;
        showTranscript(transcript,attempt,audio,'pending');
        if (retry) showCoaching();
        try {
          const updated = await store.ensureTranscript(session.id,index,attempt,{retry});
          if (updated) Object.assign(attempt,updated);
          if (!transcript.isConnected) return;
          showTranscript(transcript,attempt,audio,store.transcriptState(attempt),()=>transcribe(true));
          showCoaching();
        } catch (error) {
          if (transcript.isConnected) {
            showTranscript(transcript,attempt,audio,'error',()=>transcribe(true),error.message);
            showCoaching();
          }
        } finally { converting = false; }
      }
      const state = store.transcriptState(attempt);
      showTranscript(transcript,attempt,audio,state,()=>transcribe(true));
      showCoaching();
      if (!v.example && (state === 'pending' || state === 'available')) {
        queueMicrotask(()=>transcribe());
      } else if (state === 'ready' && audio && !attempt.evidence && store.recoverAudioTiming) {
        store.recoverAudioTiming(session.id,index,attempt).then(evidence => {
          if (!evidence || !transcript.isConnected) return;
          attempt.evidence = evidence;
          showTranscript(transcript,attempt,audio,state);
        }).catch(()=>{ /* The saved audio and text are already available. */ });
      }
      if (last) recordBody.append(answerPanel(last,attempt.retryTarget ? '这一遍对照的原作答' : '上一次同题作答'));
      if (historyComparison) recordBody.append(historyComparison);
      if (!v.example && store.exportAttempt) {
        const exportPanel=make('details','pr-disclosure');
        const links=make('div','pj-exports pr-fold-body');
        const notice=make('span','pj-muted');
        notice.setAttribute('role','status');
        const download=(label,action)=>{
          const link=button(label,'pj-export-link',async () => {
            link.disabled=true;
            try { await action.call(store,attempt); notice.textContent=''; }
            catch { notice.textContent='暂时无法导出，请重试。'; }
            finally { link.disabled=false; }
          });
          links.append(link);
        };
        download('导出作答记录',store.exportAttempt);
        if (attempt.audio?.size && store.exportAudio) download('保存原始录音',store.exportAudio);
        links.append(notice);
        exportPanel.append(make('summary','','导出记录'),links);
        recordBody.append(exportPanel);
      }
      if (!v.example) {
        const actions=make('div','pr-record-actions');
        if (views.length===1) actions.append(button('成长记录','pj-text-button',()=>go({kind:'growth'})));
        actions.append(button('整题再答一次','pj-text-button',()=>retry(null)));
        recordBody.append(actions);
      }
    }

    function openAttempt(entry,v) {
      go({kind:'session',id:entry.session.id,index:entry.index,example:v.example});
    }

    function growthOverview(all,questionCount) {
      const days = new Set(all.map(e => new Date(e.session.endedAt).toDateString()));
      const stats = make('dl','pg-overview');
      for (const [label,value,unit] of [['累计作答',all.length,'次'],['练过题目',questionCount,'道'],['练习天数',days.size,'天']]) {
        const group = make('div'), number = make('dd');
        number.append(make('strong','',value),make('span','',unit));
        group.append(make('dt','',label),number);
        stats.append(group);
      }
      return stats;
    }

    function sameQuestionChanges(attempts) {
      const current = attempts.at(-1).attempt, previous = attempts.at(-2).attempt;
      if (!current.version || previous.version !== current.version) return [];
      const sourced = (a,f) => rated(f) && f.quote && a.transcript?.includes(f.quote);
      return findingsOf(current).flatMap(f => {
        if (!sourced(current,f)) return [];
        const past = findingsOf(previous).find(other => other.label === f.label && other.skill === f.skill && sourced(previous,other));
        return past && past.level !== f.level ? [{label:f.label,before:past.level,now:f.level}] : [];
      });
    }

    function questionHistory(group,v) {
      const last = group.at(-1), a = last.attempt;
      const card = make('article','pg-question');
      const top = make('div','pg-meta');
      top.append(make('span','',a.category || '面试题'),make('span','pg-count',group.length+' 次作答'));
      card.append(top,make('h2','',a.title));
      const latest = make('div','pg-latest');
      const meta = make('div','pg-when');
      meta.append(make('span','','最近一次'),make('time','',dateText(last.session.endedAt)));
      latest.append(meta,button('查看复盘','pg-review-link',() => openAttempt(last,v)));
      card.append(latest);
      if (group.length < 2) return card;

      const timeline = make('details','pg-history'), summary = make('summary','','之前的 '+(group.length-1)+' 次作答');
      const key = a.questionId;
      timeline.open = v.expandedQuestions?.has(key) || false;
      timeline.addEventListener('toggle',() => {
        v.expandedQuestions ??= new Set();
        if (timeline.open) v.expandedQuestions.add(key); else v.expandedQuestions.delete(key);
      });
      timeline.append(summary);
      const report = latestReview(a);
      const rubric = report && {questionId:a.questionId,version:report.rubricVersion,criteria:reviewedCriteria(a,report)};
      const changes = report ? window.compareQuestionReviews(group.at(-2).attempt,report.result,rubric,report)
        .rows.filter(row=>row.before!==row.after) : sameQuestionChanges(group);
      if (changes.length) {
        const box = make('div','pg-changes');
        box.append(make('h3','','最近两次的要点变化'),make('small','',report ? 'DeepSeek 点评' : '本机规则参考'));
        for (const f of changes) {
          const line = make('p');
          line.append(make('span','',f.label),make('b','',report ? f.before+' 档 → '+f.after+' 档' : levels[f.before]+' → '+levels[f.now]));
          box.append(line);
        }
        timeline.append(box);
      }
      for (let i=group.length-2; i>=0; i--) {
        const item = group[i];
        const row = button('','pg-earlier',() => openAttempt(item,v));
        row.setAttribute('aria-label','查看第 '+(i+1)+' 次作答复盘，'+dateText(item.session.endedAt));
        row.append(make('span','','第 '+(i+1)+' 次'),make('time','',dateText(item.session.endedAt)),make('span','pg-chevron'));
        timeline.append(row);
      }
      card.append(timeline);
      return card;
    }

    function observationBars(samples) {
      const marks = make('span','pg-bars');
      marks.setAttribute('aria-hidden','true');
      for (const sample of samples.slice(-5)) marks.append(make('i',barClass(sample)));
      return marks;
    }

    function growthSkills(page,v,all) {
      const skills = Object.entries(store.skills || {}).map(([id,name]) => ({id,name,samples:skillSamples(all,id)}));
      const measured = skills.filter(skill => skill.samples.length);
      if (!measured.length) {
        page.append(empty('还没有能力对照','练习次数已记下。不同题目中出现同一项能力的作答原话后，就能在这里比较。'));
        return;
      }
      page.append(make('p','pg-caption','按题目分别观察，每道题取最早有原话可核对的一次。'));
      const rows = make('div','pg-skills');
      for (const {id,name,samples} of measured) {
        const row = button('','pg-skill',() => go({kind:'skill',skill:id,example:v.example}));
        const copy = make('span','pg-skill-copy');
        copy.append(make('strong','',name),make('small','',samples.length+' 道题 · '+(samples[0].model ? 'DeepSeek 点评' : '本机规则参考')));
        const last = samples.at(-1), marks = make('span','pg-small-chart');
        marks.append(observationBars(samples),make('span','',last.grade));
        row.append(copy,marks,make('span','pg-chevron'));
        rows.append(row);
      }
      page.append(rows,make('p','pg-footnote','短柱从左到右按作答时间排列，越高表示该项表现达到的档位越高。'));
    }

    function growthView(page,v,list) {
      page.append(...navigation('成长记录',v));
      const all = entries(list), questions = new Map();
      for (const entry of all) {
        const id = entry.attempt.questionId;
        const group = questions.get(id) || [];
        group.push(entry);
        questions.set(id,group);
      }
      page.append(growthOverview(all,questions.size));
      const choices = make('div','pg-choices');
      choices.setAttribute('role','group');
      choices.setAttribute('aria-label','成长记录视图');
      const tab = v.section || 'questions';
      for (const [id,label] of [['questions','练过的题'],['abilities','能力变化']]) {
        const select = button(label,'pg-choice',() => {
          if (id === tab) return;
          v.section = id;
          v.scroll = 0;
          render();
          host.querySelector('.pg-choice[aria-pressed="true"]')?.focus({preventScroll:true});
        });
        select.setAttribute('aria-pressed',String(tab === id));
        choices.append(select);
      }
      page.append(choices);
      if (tab === 'abilities') {
        growthSkills(page,v,all);
      } else if (!questions.size) {
        page.append(empty('还没有练习记录','从题架上选一道题，完成后就能在这里找到这次作答。'));
      } else {
        const history = make('div','pg-questions');
        const groups = [...questions.values()].sort((a,b) => b.at(-1).session.endedAt-a.at(-1).session.endedAt);
        for (const group of groups) history.append(questionHistory(group,v));
        page.append(history);
      }
    }

    function skillView(page,v,list) {
      const name = store.skills[v.skill] || '能力记录';
      page.append(...navigation(name,v));
      const samples = skillSamples(entries(list),v.skill);
      if (!samples.length) {
        page.append(empty('还没有相关作答','有可核对的作答原话后，就能在这里看到这项能力的记录。'));
        return;
      }
      const chart = make('section','pg-detail-chart'), shown = samples.slice(-5);
      const heading = make('div','pg-chart-heading');
      heading.append(make('h2','','跨题表现'),make('span','','最近 '+shown.length+' 道题'));
      chart.append(heading);
      const columns = make('div','pg-chart-columns');
      for (const [i,sample] of shown.entries()) {
        const column = make('div','pg-column');
        const track = make('span','pg-track');
        track.append(make('i',barClass(sample)));
        column.append(make('small','',sample.grade),track,make('span','','第 '+(samples.length-shown.length+i+1)+' 题'));
        columns.append(column);
      }
      chart.append(columns);
      page.append(chart,make('p','pg-footnote',(samples[0].model ? 'DeepSeek 点评' : '本机规则参考')+' · 每题取最早有依据可核对的一次。'));
      page.append(sectionTitle('作答依据'));
      for (let i=samples.length-1; i>=0; i--) {
        const sample = samples[i], card = make('article','pg-evidence');
        const top = make('div','pg-meta');
        top.append(make('span','','第 '+(i+1)+' 题 · '+dateText(sample.session.endedAt)),make('span','pj-grade pj-level-'+sample.level,sample.grade));
        card.append(top,make('h3','',sample.attempt.title));
        for (const f of sample.related) card.append(f.quote ? quoteBlock(f.quote,f.label) : pad(f.label+' · 完整作答中未体现。'));
        card.append(button('查看这次复盘','pg-review-link',() => openAttempt(sample,v)));
        page.append(card);
      }
    }

    function render() {
      releaseAudio();
      const v=views.at(-1);
      if (!v) return;
      const page=make('div','pj-page');
      host.hidden=false;
      host.dataset.journalView=v.kind;
      const list=records(v);
      if (v.kind==='sample') sampleView(page,v);
      else if (v.kind==='session') sessionView(page,v,list);
      else if (v.kind==='skill') skillView(page,v,list);
      else growthView(page,v,list);
      host.replaceChildren(page);
      (page.querySelector('.pr-review-layout') || page).scrollTop=v.scroll||0;
      page.querySelector('.pj-h1')?.focus({preventScroll:true});
    }
    async function show(view) {
      const id=++loadId;
      releaseAudio();
      views=[];
      host.hidden=false;
      host.replaceChildren(make('p','pj-loading','读取作答记录…'));
      try {
        const list=await store.list();
        if (id!==loadId) return;
        saved=[...list].sort((a,b)=>a.endedAt-b.endedAt);
        go(view);
      } catch {
        if (id!==loadId) return;
        const page=make('div','pj-page');
        page.append(empty('暂时读不到记录','可以重新读取本机保存的记录。'),button('重新读取','pj-primary',()=>show(view)),button(returnLabel(),'pj-secondary',exit));
        host.replaceChildren(page);
      }
    }
    host.addEventListener('keydown',event => {
      if (event.key==='Escape' && !host.hidden) { event.preventDefault(); event.stopPropagation(); back(); }
    });
    return {
      showSession:(id,index=0)=>show({kind:'session',id,index}),
      showGrowth:()=>show({kind:'growth'}),
      showSample(question) { close(); go({kind:'sample',question}); },
      close
    };
  };
})();
