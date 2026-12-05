// Keep the book and its reading position mounted underneath the existing practice screens.
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const phone = byId('phone');
  const shelf = byId('book-app');
  const examHost = byId('exam-room');
  const journalHost = byId('practice-journal');
  const notice = byId('practice-notice');
  const catalog = window.ginkgoCatalog;
  const questions = new Map();
  for (const category of catalog) {
    for (const topic of category.topics) {
      for (const question of topic.questions) questions.set(question.id, question);
    }
  }
  const store = window.createPracticeStore(catalog);
  const homeHost=byId('learner-home');
  const shelfBack=byId('lh-shelf-back');
  let home;
  let pane = null;
  let run = null;
  let origin = null;
  let paneAddress = null;
  let handlingBack = false;
  let returning = false;

  // An interrupted live recording cannot be resumed by refreshing the page.
  if (history.state?.practicePane) {
    const {practicePane, ...base} = history.state;
    history.replaceState(base, '', location.href);
  }
  function markSeen(id) {
    return store.markSeen(id).catch(() => false);
  }
  const exam = window.createExamRoom({
    host: examHost,
    onReveal(question) {
      if (run) run.seen.push(markSeen(question.id));
    },
    onExit() {
      const previous = run?.previous;
      run = null;
      if (previous) openJournal(previous.session, previous.index);
      else leave();
    },
    async onCheckpoint(answers) {
      if (run?.mode==='mock') await store.checkpoint(run.id,run.questionList,answers,run.independentIDs);
    },
    async onFinish(answers) {
      const finished = run;
      if (!finished) return;
      await Promise.all(finished.seen);
      const saved = await store.save(finished.id, finished.mode, answers, finished.independentIDs);
      if (run === finished) {
        run = null;
        openJournal(saved.id);
      }
    }
  });
  const journal = window.createPracticeJournal({
    host: journalHost, store,
    returnLabel: () => origin?.label || '返回练习',
    onExit: leave,
    onRetry(id, session, index, target) {
      const question = questions.get(id);
      if (question) startExam(question, {session, index}, target);
      else showNotice('暂时找不到这道题', '可以返回题架选择其他题目。');
    }
  });

  function enter(next, address = location.href) {
    if (!pane) {
      origin = {
        focus: document.activeElement,
        label: !homeHost.hidden ? '返回'+home.title : shelf.dataset.screen === 'reader' ? '返回题本' : '返回题架',
        book: !shelf.hidden && shelf.dataset.screen === 'reader'
      };
      paneAddress = address;
      history.pushState({...history.state, practicePane:true}, '', address);
      homeHost.inert=true;
      shelfBack.hidden=true;
      shelf.inert = true;
      shelf.setAttribute('aria-hidden', 'true');
    }
    pane = next;
    notice.hidden = next !== 'notice';
  }
  function leave() {
    const previous = origin;
    if (!previous) return;
    pane = null;
    origin = null;
    paneAddress = null;
    run = null;
    notice.hidden = true;
    homeHost.inert=false;
    shelfBack.hidden=shelf.hidden;
    shelf.inert = shelf.hidden;
    home?.refresh();
    shelf.removeAttribute('aria-hidden');
    window.shelfLibrary?.refreshPractice?.();
    const target = previous.focus;
    if (target?.isConnected && target!==document.body && target.getClientRects().length) {
      target.focus({preventScroll:true});
    } else {
      (homeHost.hidden ? (previous.book ? byId('answer-btn') : byId('open-history')) : byId('lh-tabs').querySelector('[aria-current]'))?.focus({preventScroll:true});
    }
    if (!handlingBack && history.state?.practicePane) {
      returning = true;
      history.back();
    }
  }
  function startExam(question, previous = null, retryTarget = null) {
    enter('exam');
    run = {
      id: window.crypto?.randomUUID?.() || 'session-'+Date.now()+'-'+Math.random().toString(36).slice(2),
      mode:'practice', seen: [], previous
    };
    exam.open({questions:[question], mode:'practice', retryTarget});
  }
  async function startMock(existing) {
    if(pane || returning) return;
    try {
      const limit=Math.min(2,questions.size);
      if (!limit) return;
      const fresh=existing ? [] : await store.chooseMock(limit);
      const selected=existing ? existing.questionIds.map(id=>questions.get(id)) : [...fresh];
      if (selected.includes(undefined)) {
        showNotice('这套模考的题目已调整','已答题目可在记录中复盘。请返回练习开始新一套。'); return;
      }
      if(!existing && selected.length<limit) {
        const rest=[...questions.values()].filter(q=>!selected.some(item=>item.id===q.id));
        while(selected.length<limit && rest.length) selected.push(...rest.splice(Math.floor(Math.random()*rest.length),1));
      }
      if(pane || returning || homeHost.inert) return;
      const independentIDs=new Set(existing?.independentIds || fresh.map(q=>q.id));
      enter('exam');
      run={id:existing?.id || window.crypto?.randomUUID?.() || 'session-'+Date.now()+'-'+Math.random().toString(36).slice(2),
        mode:'mock',seen:[],previous:null,questionList:selected,independentIDs};
      exam.open({questions:selected,mode:'mock',completedAnswers:existing?.attempts || []});
    } catch {
      showNotice('暂时无法开始模考','请稍后重试。已保存的作答仍可在记录中查看。');
    }
  }
  function openJournal(session = null, index = 0) {
    enter('journal');
    if (session) journal.showSession(session, index);
    else journal.showGrowth();
  }
  function showNotice(title, message) {
    enter('notice');
    byId('practice-notice-title').textContent = title;
    byId('practice-notice-body').textContent = message;
    byId('close-practice-notice').textContent = origin?.label || '返回练习';
    byId('close-practice-notice').focus({preventScroll:true});
  }
  byId('close-practice-notice').addEventListener('click', leave);
  notice.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      leave();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      byId('close-practice-notice').focus();
    }
  });

  // Keep one browser history entry for the practice flow. Browser Back acts
  // on the uppermost in-app view first, including its live-recording exit prompt.
  window.addEventListener('popstate', event => {
    if (returning) {
      returning = false;
      window.shelfLibrary?.finishPracticeReturn();
      // The book is already open. A late history callback must not interrupt
      // a page turn that began as the exam was closing.
      event.stopImmediatePropagation();
      return;
    }
    if (!pane) {
      // Forward can revisit a finished session's marker without reviving the exam.
      if (history.state?.practicePane) {
        const {practicePane, ...base} = history.state;
        history.replaceState(base, '', location.href);
      }
      return;
    }
    event.stopImmediatePropagation();
    handlingBack = true;
    try {
      if (pane === 'exam') {
        const prompt = examHost.querySelector('.er-exit-shade');
        examHost.querySelector(prompt.hidden ? '[data-act="exit"]' : '[data-act="stay"]')?.click();
      } else if (pane === 'journal' || pane === 'sample') {
        const back = journalHost.querySelector('.pr-sheet-layer:not([hidden]) .pr-sheet-close') ||
          journalHost.querySelector('.pj-back');
        if (back) back.click();
        else { journal.close(); leave(); }
      } else {
        leave();
      }
      if (pane) history.pushState({...history.state, practicePane:true}, '', paneAddress);
    } finally {
      handlingBack = false;
    }
  }, true);

  window.originalPractice = {
    get active() { return !!pane || returning; },
    markSeen,
    historyFor(id) { return store.historyFor(id); },
    start({question}) {
      if (pane || returning || !questions.has(question?.id)) return;
      startExam(questions.get(question.id));
    },
    growth() { if (!pane && !returning) openJournal(); },
    history(session,index=0) { if (!pane && !returning && session) openJournal(session,index); },
    sample({category,topic,question}) {
      if (pane || returning || !window.practiceQuestionAssets?.[question?.id]?.sample) return;
      const hash = '#'+[category.id,topic.id,question.id,'sample'].map(encodeURIComponent).join('/');
      enter('sample',hash);
      journal.showSample(question);
    },
    settings() {
      if (pane || returning) return;
      if (window.kaikoulianIOS?.openSettings) window.kaikoulianIOS.openSettings();
      else showNotice('服务设置','网页使用当前站点的练习服务。iPhone App 可在这里设置服务地址和口令。');
    }
  };
  function revealShelf(open) {
    shelf.hidden=!open;
    shelf.inert=!open || !!pane;
    shelfBack.hidden=!open || !!pane;
    homeHost.hidden=open;
  }
  function syncRoute() {
    if (pane || returning) return;
    revealShelf(!!location.hash && location.hash!=='#');
    if(!homeHost.hidden) home.restore();
  }
  home=window.createLearnerHome({catalog,questions,store,start:question=>window.originalPractice.start({question}),
    startMock,openRecord:openJournal,openGrowth:()=>openJournal(),settings:()=>window.originalPractice.settings(),
    openSample(question) {
      for(const category of catalog) for(const topic of category.topics) {
        if(topic.questions.some(q=>q.id===question.id)) {
          enter('sample'); journal.showSample(question); return;
        }
      }
    },
    openShelf() {
      history.pushState({...history.state},'','#shelf');revealShelf(true);shelfBack.focus();
    }});
  shelfBack.addEventListener('click',()=>{
    const url=new URL(location.href);url.hash='';url.searchParams.set('view','practice');
    history.pushState({},'',url);
    revealShelf(false);home.go('practice',{address:false});
  });
  addEventListener('popstate',syncRoute);
  addEventListener('hashchange',syncRoute);
  revealShelf(!!location.hash);
})();
