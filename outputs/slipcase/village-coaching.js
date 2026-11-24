(() => {
  'use strict';

  const localEndpoint = 'http://127.0.0.1:45471/evaluate';
  const shanghaiPreview = 'http://127.0.0.1:45473';
  let previewEndpoint;

  function reviewEndpoint() {
    if (window.kaikoulianIOS) return '/evaluate';
    if (!previewEndpoint) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(),1500);
      previewEndpoint = fetch(shanghaiPreview+'/health',{signal:controller.signal,credentials:'omit',redirect:'error'})
        .then(async response => {
          if (response.ok && (await response.json()).service === 'slipcase-shanghai') return shanghaiPreview+'/evaluate';
          return localEndpoint;
        })
        .catch(() => localEndpoint)
        .finally(() => clearTimeout(timeout));
    }
    return previewEndpoint;
  }
  const pending = new Map();
  const unsaved = new Map();
  const rubricRequests = new Map();

  function readRubric(questionId) {
    const assets = window.practiceQuestionAssets?.[questionId];
    if (assets?.template) {
      const question = window.ginkgoQuestions.get(questionId);
      if (question && assets.criteria?.length) {
        const paragraphs = [...question.paragraphs];
        const material = question.material;
        if (material) {
          paragraphs.push(material.title, material.columns.join(' ｜ '), ...material.rows.map(row => row.join(' ｜ ')), material.note);
        }
        return Promise.resolve({questionId, title:question.title, question:paragraphs.filter(Boolean).join('\n'),
          template:assets.template, version:assets.version, criteria:assets.criteria});
      }
    }
    const url = assets?.rubric;
    if (!url) return Promise.reject(new Error('未找到这道题的评分标准。'));
    if (!rubricRequests.has(questionId)) {
      const task = fetch(url,{cache:'no-cache'}).then(async response => {
        if (!response.ok) throw Error();
        const rubric = await response.json();
        if (rubric.questionId !== questionId || !rubric.version || !rubric.criteria?.length) throw Error();
        return rubric;
      }).catch(() => {
        rubricRequests.delete(questionId);
        throw new Error('本题评分标准暂时无法读取。');
      });
      rubricRequests.set(questionId,task);
    }
    return rubricRequests.get(questionId);
  }

  window.readQuestionRubric = readRubric;

  function validReport(report,rubric,text) {
    if (report?.provider !== 'DeepSeek' || report.questionId !== rubric.questionId ||
        report.rubricVersion !== rubric.version || !report.model?.trim() || !report.summary?.trim() ||
        !report.nextPracticeGoal?.trim() || report.criteria?.length !== rubric.criteria.length) return false;
    return rubric.criteria.every(({id}) => {
      const point = report.criteria.find(row => row.id === id);
      if (!point || !point.reason?.trim() || typeof point.quote !== 'string') return false;
      const {level,quote} = point;
      if (level !== null && (!Number.isInteger(level) || level < 0 || level > 3)) return false;
      if (level > 0 && !quote.trim()) return false;
      return !quote || text.includes(quote);
    });
  }

  async function requestReport(source,rubric) {
    const {questionId,rubricVersion,transcript,transcriptStatus,transcriptComplete} = source;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),90000);
    let response, body;
    try {
      response = await fetch(await reviewEndpoint(),{
        method:'POST',headers:{...window.kaikoulianIOS?.headers,'Content-Type':'application/json'},credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',signal:controller.signal,
        body:JSON.stringify({questionId,rubricVersion,transcript,transcriptStatus,transcriptComplete})
      });
      body = await response.json();
    } catch (error) {
      throw new Error(error.name === 'AbortError' ? '等待点评超时，请稍后再试。' : '暂时无法连接点评服务。');
    } finally { clearTimeout(timeout); }
    if (!response.ok) {
      const stale = response.status === 409 || body?.code === 'stale_rubric';
      if (stale) rubricRequests.delete(questionId);
      const error = new Error(typeof body?.error === 'string' ? body.error : '这次点评未完成，请稍后再试。');
      error.code = body?.code;
      error.status = response.status;
      error.staleRubric = stale;
      throw error;
    }
    if (!validReport(body,rubric,transcript)) throw new Error('点评的要点或引文与本次作答不符，请重试。');
    return {...body,criteria:body.criteria.map(row => {
      const {label,skill} = rubric.criteria.find(criterion => criterion.id === row.id);
      return {...row,label,...(skill ? {skill} : {})};
    })};
  }

  function keyFor(source) {
    return JSON.stringify([source.attemptId,source.rubricVersion,source.transcriptStatus,source.transcriptComplete,source.transcript]);
  }

  function evaluate(store,sessionId,index,source,rubric,onQueued) {
    const key = keyFor(source);
    if (pending.has(key)) return pending.get(key);
    async function run() {
      const prior = await store.coachingRecord(sessionId,index,source);
      if (prior) { unsaved.delete(key); return {entry:prior,persisted:true}; }
      let result = unsaved.get(key);
      let capacityRetries = 0, evidenceRetried = false;
      while (!result) {
        try {
          result = await requestReport(source,rubric);
        } catch (error) {
          if (error.status === 429 && error.code === 'busy' && capacityRetries < 2) {
            // The gateway has not started a paid review. Stagger new arrivals.
            capacityRetries++;
            onQueued?.(true);
            await new Promise(resolve => setTimeout(resolve,1800*capacityRetries + Math.random()*500));
            onQueued?.(false);
          } else if (error.code === 'invalid_feedback' && !evidenceRetried) {
            evidenceRetried = true;
          } else throw error;
        }
      }
      try {
        const entry = await store.coachingRecord(sessionId,index,source,result);
        unsaved.delete(key);
        return {entry,persisted:true};
      } catch (error) {
        if (error.code === 'attempt_changed') throw error;
        unsaved.set(key,result);
        return {entry:{...source,result},persisted:false};
      }
    }
    const task = navigator.locks
      ? navigator.locks.request('practice-coaching-'+source.attemptId+'-'+source.rubricVersion,run)
      : run();
    pending.set(key,task);
    return task.finally(() => pending.delete(key));
  }

  function renderReport(state,report,criteria,make) {
    if (report.criteria.every(row => row.level === null)) {
      // The model can give a useful overall observation even if none of the
      // individual rubric items has enough evidence to assign a level.
      const review = make('section','pr-unrated-review');
      review.append(make('h2','pr-note-heading','DeepSeek 点评'),
        make('p','pr-model-summary',report.summary));
      const next = make('section','pr-unrated-next');
      next.append(make('h2','pr-note-heading','下一遍怎么答'),
        make('p','pr-model-goal',report.nextPracticeGoal));
      state.replaceChildren(review,next);
      return;
    }
    const strength = make('section','pr-feedback-zone pr-strength');
    const improve = make('section','pr-feedback-zone pr-improve');
    strength.append(make('h2','pr-zone-title','答得好的地方'));
    improve.append(make('h2','pr-zone-title','还要改进的地方'));
    const points = criteria.map(criterion => {
      const row = report.criteria.find(item => item.id === criterion.id);
      return {...row,label:criterion.label};
    }).filter(row => Number.isInteger(row.level));
    const weaker = points.filter(row => row.level < 3).sort((a,b) => a.level-b.level);
    const focus = weaker.find(row => row.id === report.nextPracticeCriterionId) || weaker[0];
    const strongest = points.filter(row => row.level >= 2 && row.id !== focus?.id)
      .sort((a,b) => b.level-a.level)[0];
    function finding(zone,title,detail) {
      const item = make('div','pr-feedback-finding');
      item.append(make('h3','pr-finding-title',title),make('p','pr-finding-body',detail));
      zone.append(item);
    }
    const reasonCaption = reason => reason.match(/^([^：:\n]{2,25})[：:]\s*([\s\S]+)$/);
    const describesGap = title => /[？?]|缺|未|没|不够|不足|不清|还需|只有|局限|空泛|笼统|失当|谁来|怎样|怎么/.test(title);
    function ratedFinding(zone,point) {
      // New reviews include a short candidate-facing judgement in the validated
      // reason. Historical reviews can use the rubric title with the original explanation.
      const caption = reasonCaption(point.reason);
      let title = caption ? caption[1].trim() : point.label;
      const detail = caption ? caption[2].trim() : point.reason;
      if (zone === improve && !describesGap(title)) {
        // Some reviews title the action that was taken, then name its limitation
        // after “但”. Lift that explicit gap so the red headline agrees with its body.
        const gap = detail.match(/(?:但|不过|然而|却)[，,\s]*((?:尚|仍然|仍|还)?(?:未|没有|没|缺少|缺乏|不清楚|欠缺)[^，。；！？,;!?]{2,38})(?=[，。；！？,;!?]|$)/u);
        title = gap ? gap[1] : '下一遍，再讲讲'+point.label;
      }
      finding(zone,title,detail);
    }
    if (strongest) {
      ratedFinding(strength,strongest);
    } else if (focus?.level === 2) {
      const caption = reasonCaption(focus.reason)?.[1]?.trim();
      finding(strength,caption && !describesGap(caption) ? caption : '你提到了一个具体方向','“'+focus.quote+'”');
    } else {
      finding(strength,'暂未确认亮点','本次可以判断的要点都在 0 或 1 档。');
    }
    if (focus) {
      ratedFinding(improve,focus);
    } else if (points.length === criteria.length) {
      finding(improve,'这次要点都答到了','按这道题的要点看，这一遍没有明显缺漏。');
    } else {
      finding(improve,'暂时无法确认缺漏','现有文字没有显示具体不足，未能判断的部分可回听核对。');
    }
    if (report.nextPracticeGoal && (!focus || !report.nextPracticeCriterionId || focus.id === report.nextPracticeCriterionId)) {
      const next = make('div','pr-zone-next');
      next.append(make('h3','pr-next-label',points.length ? '下一遍' : '核对作答'),make('p','pr-finding-body',report.nextPracticeGoal));
      improve.append(next);
    }
    for (const zone of [strength,improve]) {
      const bodyLength = [...zone.querySelectorAll('.pr-finding-body')]
        .reduce((sum,node) => sum + node.textContent.length,0);
      if (bodyLength > 96 || zone.querySelector('.pr-finding-title').textContent.length > 20) {
        zone.dataset.compact = 'true';
      }
    }
    state.replaceChildren(strength,improve);
    return {strength,improve,focus};
  }

  window.mountReviewSample = function ({panel,sample,make}) {
    panel.classList.add('pr-coach','pr-coach-sample');
    panel.dataset.coachState = 'ready';
    renderReport(panel,sample.report,sample.report.criteria,make);
  };

  window.mountQuestionCoaching = function ({panel,sessionId,index,attempt,previousEntry,historyComparison,store,make,button,onReport,onOpenStandards}) {
    const title = make('h2','','本次点评');
    const state = make('div','pr-coach-state');
    const status = make('p','pr-caption');
    status.setAttribute('role','status');
    panel.append(title,state,status);

    function showComparison(entry,rubric,zones) {
      historyComparison?.replaceChildren();
      const last = previousEntry?.attempt;
      if (!last || !entry.result.criteria.some(row => Number.isInteger(row.level))) return;
      const better = make('div','pr-zone-comparison'), lower = make('div','pr-zone-comparison');
      zones.strength.append(better);
      zones.improve.append(lower);
      function paint() {
        const change = window.compareQuestionReviews(last,entry.result,rubric,entry);
        better.replaceChildren();
        lower.replaceChildren();
        historyComparison?.replaceChildren();
        better.dataset.change = lower.dataset.change = change.kind;
        const up = change.rows.find(row => row.after > row.before);
        const down = change.rows.find(row => row.after < row.before);
        if (up) better.append(make('p','pr-change-detail','比上次有进步 · '+up.label));
        if (down) lower.append(make('p','pr-change-detail','比上次有回落 · '+down.label));
        if (change.kind === 'stable') {
          better.append(make('p','pr-change-detail','与上次相比，可对照的 '+change.rows.length+' 项表现持平。'));
        } else if (change.kind === 'unavailable' && historyComparison) {
          const previousReview = last.coachingReviews?.some(review => review.rubricVersion === rubric.version && review.transcript === last.transcript);
          if (!previousReview && (last.audio?.size || last.transcript?.trim())) {
            const note = make('p','pr-caption','上一次作答还没有可对照的点评。');
            note.setAttribute('role','status');
            const fillButton = button('补评上一次作答','pj-text-button',()=>backfill(fillButton,note));
            historyComparison.append(note,fillButton);
          } else if (previousReview) {
            historyComparison.append(make('p','pr-caption','两次点评暂时没有可以直接对照的要点。'));
          }
        }
      }
      async function backfill(trigger,note) {
        if (trigger.disabled) return;
        trigger.disabled = true;
        note.textContent = '正在补评上一次作答…';
        try {
          const priorId = previousEntry.session.id, priorIndex = previousEntry.index;
          if (last.audio?.size && ['pending','available','error'].includes(store.transcriptState(last))) {
            await store.ensureTranscript(priorId,priorIndex,last,{retry:true});
          }
          if (!last.transcript?.trim()) {
            note.textContent = '上一次录音没有识别到清晰作答，暂时无法比较。';
            trigger.remove();
            return;
          }
          const source = store.coachingSource(last,rubric.version);
          const {entry:review} = await evaluate(store,priorId,priorIndex,source,rubric);
          last.coachingReviews = [...(last.coachingReviews || []),review];
          if (trigger.isConnected && better.isConnected) paint();
        } catch (error) {
          trigger.disabled = false;
          trigger.textContent = '重试上一次点评';
          note.textContent = error.code === 'invalid_feedback' ? '上一次点评的引文或判档未通过核对。' : '暂时未能取得上一次的点评。';
        }
      }
      paint();
    }

    function showReport(entry,rubric,persisted,submit) {
      title.hidden = true;
      panel.dataset.coachState = 'ready';
      const zones = renderReport(state,entry.result,rubric.criteria,make);
      if (zones && !attempt.retryTarget) showComparison(entry,rubric,zones);
      onReport?.(entry,rubric,zones?.focus);
      if (persisted) {
        status.textContent = rubric.template ? '本次点评结合题干，按题型的四项标准生成。' : '';
        const history = attempt.coachingReviews || [];
        if (!history.some(review => keyFor(review) === keyFor(entry))) attempt.coachingReviews = [...history,entry];
      } else {
        status.textContent = '点评已经生成，本机暂未保存。';
        state.append(button('重试保存','pj-text-button',submit));
      }
    }

    async function load() {
      const rubric = await readRubric(attempt.questionId);
      if (!panel.isConnected) return;
      if (!attempt.transcript?.trim()) {
        state.replaceChildren(make('p','pr-caption','本次没有可供内容点评的作答文字。'));
        return;
      }
      if (Array.from(attempt.transcript).length > 12000) {
        state.replaceChildren(make('p','pr-caption','这份作答超过单次点评的 12000 字上限。'));
        return;
      }
      const source = store.coachingSource(attempt,rubric.version);
      const key = keyFor(source);
      function selfReview(message) {
        panel.dataset.coachState = 'self-review';
        title.hidden = false;
        title.textContent = '按题型自评';
        status.textContent = message;
        state.replaceChildren(button('对照四项标准','pr-coach-submit',onOpenStandards));
      }
      async function submit() {
        if (rubric.template && navigator.onLine === false) {
          selfReview('当前离线。可对照标准复盘本次作答。');
          state.append(button('重试在线点评','pj-text-button',submit));
          return;
        }
        panel.dataset.coachState = 'loading';
        title.hidden = false;
        title.textContent = '正在点评这次作答';
        state.replaceChildren();
        const reviewing = rubric.template ? 'DeepSeek 正在结合本题核对四项题型标准。' : 'DeepSeek 正在按本题要点核对你的回答。';
        status.textContent = reviewing;
        try {
          const {entry,persisted} = await evaluate(store,sessionId,index,source,rubric,queued => {
            if (panel.isConnected) status.textContent = queued ? '点评正在排队，稍后自动继续。' : reviewing;
          });
          if (panel.isConnected) showReport(entry,rubric,persisted,submit);
        } catch (error) {
          if (!panel.isConnected) return;
          if (rubric.template) {
            const unsupported = error.code === 'unsupported_question' || error.code === 'unregistered_question';
            selfReview(unsupported || error.staleRubric
              ? '在线服务尚未同步本题的评分标准，可先自行对照。'
              : (error.message || '在线点评暂不可用。'));
            if (unsupported || error.staleRubric) return;
          } else {
            panel.dataset.coachState = 'error';
            title.textContent = '这次点评还未完成';
          }
          if (error.code === 'not_configured' || error.code === 'provider_auth') {
            if (window.kaikoulianIOS) {
              state.append(button('打开服务设置','pj-text-button',window.kaikoulianIOS.openSettings));
            } else {
              const setup = make('a','pj-text-button','打开点评设置');
              setup.href = 'http://127.0.0.1:45471/setup'; setup.target = '_blank'; setup.rel = 'noopener';
              state.append(setup);
            }
          }
          state.append(button(error.staleRubric ? '重新读取评分标准' : '重试点评','pr-coach-submit',error.staleRubric ? initialize : submit));
          status.textContent = error.message || '本次点评未完成，请重试。';
        }
      }
      const prior = await store.coachingRecord(sessionId,index,source);
      if (!panel.isConnected) return;
      if (prior && validReport(prior.result,rubric,source.transcript)) showReport(prior,rubric,true,submit);
      else if (unsaved.has(key)) showReport({...source,result:unsaved.get(key)},rubric,false,submit);
      else if (attempt.automaticCoaching || pending.has(key)) submit();
      else {
        panel.dataset.coachState = 'available';
        title.textContent = '这次答得怎么样';
        state.replaceChildren(button('点评这次历史作答','pr-coach-submit',submit));
      }
    }
    function initialize() {
      title.hidden = false;
      panel.dataset.coachState = 'loading';
      title.textContent = '正在读取本次点评';
      status.textContent = '';
      state.replaceChildren();
      load().catch(error => {
        if (!panel.isConnected) return;
        panel.dataset.coachState = 'error';
        title.textContent = '这次点评还未完成';
        status.textContent = error.message || '点评暂时无法读取。';
        state.replaceChildren(button('重新读取','pj-text-button',initialize));
      });
    }
    initialize();
  };
})();
