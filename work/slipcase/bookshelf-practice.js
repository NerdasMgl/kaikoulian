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
    async onFinish(answers) {
      const finished = run;
      if (!finished) return;
      await Promise.all(finished.seen);
      const saved = await store.save(finished.id, 'practice', answers);
      if (run === finished) {
        run = null;
        openJournal(saved.id);
      }
    }
  });
  const journal = window.createPracticeJournal({
    host: journalHost, store,
    returnLabel: () => origin?.book ? '返回题本' : '返回题架',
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
        book: shelf.dataset.screen === 'reader'
      };
      paneAddress = address;
      history.pushState({...history.state, practicePane:true}, '', address);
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
    shelf.inert = false;
    shelf.removeAttribute('aria-hidden');
    window.shelfLibrary?.refreshPractice?.();
    const target = previous.focus;
    if (target?.isConnected && target!==document.body && target.getClientRects().length) {
      target.focus({preventScroll:true});
    } else {
      (previous.book ? byId('answer-btn') : byId('open-history'))?.focus({preventScroll:true});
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
      seen: [], previous
    };
    exam.open({questions:[question], mode:'practice', retryTarget});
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
    byId('close-practice-notice').textContent = origin?.book ? '返回题本' : '返回题架';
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

  // Match the original desktop simulator sizing. DeviceLayout owns the native viewport.
  function fit() {
    if (window.kaikoulianIOS) return;
    const landscape = phone.classList.contains('er-landscape');
    const width = Math.max(1, innerWidth-18);
    const height = Math.max(1, innerHeight-22);
    const aspect = landscape ? 16/9 : 852/1846;
    const frameWidth = Math.min(landscape ? 896 : 440, width, height*aspect);
    const frameHeight = frameWidth/aspect;
    phone.style.width = frameWidth+'px';
    phone.style.height = frameHeight+'px';
    const footprint = byId('footprint');
    footprint.style.width = frameWidth+'px';
    footprint.style.height = frameHeight+'px';
    footprint.style.visibility = 'visible';
  }
  fit();
  addEventListener('resize', fit);
  addEventListener('examlayoutchange', fit);
  if (!window.kaikoulianIOS && byId('status-clock')) {
    function clock() {
      byId('status-clock').textContent = new Date().toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    }
    clock();
    setInterval(clock,60000);
  }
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
})();
