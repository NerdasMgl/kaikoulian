export const categories = ['综合分析', '人际关系', '应急应变', '计划组织', '特殊题型'];
const safe = (v = '') =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
  );
const isMine = (answer, role) => answer.reviews?.some((r) => r.role === role);
export const categoryOf = (q) => (categories.includes(q?.category) ? q.category : '');

export function resumePoint(data) {
  const pairs = data.questions.flatMap((q) => q.answers.map((a) => ({q, a})));
  const last = pairs.find(({a}) => a.id === Number(data.workspace?.answer_id));
  return (
    (last?.a.draft ? last : pairs.find(({a}) => a.draft)) ||
    (last && !isMine(last.a, data.role) ? last : pairs.find(({a}) => !isMine(a, data.role)))
  );
}

function questionName(q) {
  const title = (q.title || '').trim();
  if (title) return title;
  const firstLine = (q.body || '').trim().split('\n')[0];
  return [...firstLine].slice(0, 44).join('') + ([...firstLine].length > 44 ? '…' : '');
}

export function matchesRecord(q, category, filter) {
  if (category !== 'all' && categoryOf(q) !== category) return false;
  const text = filter.trim().toLocaleLowerCase();
  return !text || [q.title, q.body, ...q.answers.map(a => a.student)]
    .some(value => String(value || '').toLocaleLowerCase().includes(text));
}

const transcriptState = a => a.transcript_checked ? '已核对' : ({
  pending: '排队转写', processing: '正在转写', ready: '待核对', failed: '转写待补'
})[a.transcript_status] || '等待转写';

function entryDraft(data, resume) {
  if (!data.role) return '';
  if (resume?.section === 'upload' && data.questions.some(q => q.id === Number(resume.question_id))) {
    return '<button class="rk-text" type="button" data-exp="resume">继续上次作答录入</button>';
  }
  return resume?.question_body
    ? '<button class="rk-text" type="button" data-exp="entry-draft">继续题干草稿</button>' : '';
}

function recordSheet({selected:q, detail:a, renderHTML, mayUpload, focused=false}) {
  if (!q) return '<div class="rk-empty"><h2>暂无可查看的题目</h2><p>可切换题型或调整搜索词。</p></div>';
  const body = q.body?.trim() || q.title?.trim() || '';
  const title = (q.title || '').trim();
  const hasTitle = title && title !== body && title !== [...body].slice(0, 40).join('');
  const mayClassify = mayUpload && (q.can_classify ?? q.can_delete);
  const manage = [
    mayClassify && `<button type="button" data-exp="classify" data-q="${q.id}">调整题型</button>`,
    mayUpload && q.can_delete && `<button type="button" class="rk-danger" data-exp="remove" data-q="${q.id}">删除题目</button>`
  ].filter(Boolean).join('');
  const pick = q.answers.length > 1 ? `<label class="rk-person"><span>选择作答</span><select data-record-answer data-q="${q.id}">${q.answers.map(x =>
    `<option value="${x.id}" ${a?.id===x.id?'selected':''}>${safe(x.student)} · ${transcriptState(x)}</option>`).join('')}</select></label>` : '';
  return `<article class="rk-paper" id="expert-question-${q.id}">
    <header class="rk-sheet-tools"><span class="rk-type">${safe(q.category || '待归类')}</span>
      <div class="rk-sheet-links"><button class="rk-text" type="button" data-exp="open-editorial" data-q="${q.id}">${focused?'返回本题磨题室':'磨这道题'} <span aria-hidden="true">↗</span></button>
      ${manage ? `<details class="rk-menu"><summary aria-label="管理这道题">•••</summary><div>${manage}</div></details>` : ''}</div>
    </header>
    <section class="rk-prompt"><h2>${safe(hasTitle ? title : '题目正文')}</h2><p>${safe(body)}</p></section>
    <section class="rk-material"><header class="rk-material-head"><h3>考生作答 <small>${q.answers.length}</small></h3>
      ${mayUpload ? `<button type="button" class="rk-secondary" data-exp="upload" data-q="${q.id}"><i class="rk-mic" aria-hidden="true"></i>录入作答</button>` : ''}</header>
      ${pick}
      ${a ? `<div id="expert-selected-answer">${renderHTML(a)}</div>` :
        `<p class="rk-blank">这道题还没有考生作答。${mayUpload ? '点击「录入作答」即可录音。' : ''}</p>`}
    </section></article>`;
}

function update(node, html) {
  if (node.dataset.markup === html) return;
  node.innerHTML = html; node.dataset.markup = html;
}

function updateSheet(sheet,selectedQ,detail,renderHTML,mayUpload,focused=false) {
  const identity = JSON.stringify([selectedQ?.id,detail?.id]);
  if (sheet.dataset.focus !== identity || ![...sheet.querySelectorAll('audio')].some(el => !el.paused && !el.ended)) {
    const html = recordSheet({selected:selectedQ,detail,renderHTML,mayUpload,focused});
    if (html !== sheet.dataset.markup) {
      const open = sheet.dataset.focus===identity ? [...sheet.querySelectorAll('details[open]')].map(el=>el.className) : [];
      update(sheet,html);
      for (const item of sheet.querySelectorAll('details')) if (item.className && open.includes(item.className)) item.open=true;
    }
    sheet.dataset.focus=identity;
  }
}

export function renderQuestionDesk({data, category, selected, detail, renderHTML, resume, filter = ''}) {
  const root = document.querySelector('#expert-work');
  const mayUpload = Boolean(data.role);
  const focusedId=location.hash.match(/^#records\/(\d+)$/)?.[1];
  if (focusedId) {
    if (!root.querySelector('.rk-record-file')) {
      root.innerHTML='<div class="rk-library rk-record-file"><header class="rk-heading"><h1>原始作答与点评</h1></header><div class="rk-sheet-wrap"></div></div>';
    }
    const q=data.questions.find(row=>row.id===Number(focusedId));
    if(!q) {
      root.querySelector('.rk-sheet-wrap').innerHTML='<div class="rk-empty"><p>题库里已没有这道题。</p><a href="#questions">返回题库</a></div>';
      return;
    }
    const a=q.answers.find(row=>row.id===detail?.id)||q.answers[0];
    updateSheet(root.querySelector('.rk-sheet-wrap'),q,a,renderHTML,mayUpload,true);
    return;
  }
  if (!root.querySelector('.rk-library:not(.rk-record-file)')) {
    root.innerHTML = `<div class="rk-library">
      <header class="rk-heading"><div><h1>题目与作答</h1><p class="rk-counts"></p></div><div class="rk-head-actions"></div></header>
      <nav class="rk-filters" aria-label="筛选题型"></nav>
      <div class="rk-body"><aside class="rk-index" aria-label="题目索引">
        <div class="rk-index-heading"><h2>题目索引</h2><span class="rk-index-size"></span></div>
        <button type="button" class="rk-mobile-index" aria-controls="rk-index-panel" aria-expanded="false" data-exp="index"><span>切换题目</span><b aria-hidden="true">⌄</b></button>
        <div id="rk-index-panel"><label class="rk-search"><i aria-hidden="true"></i><input type="search" aria-label="搜索题目或考生" placeholder="搜索题目或考生"></label>
        <div class="rk-results"></div></div></aside><div class="rk-sheet-wrap"></div></div></div>`;
  }
  const find = sel => root.querySelector(sel);
  const matches = data.questions.filter(q => matchesRecord(q, category, filter));
  const filteredCount = matches.length;
  const totalAnswers = data.questions.reduce((n,q) => n+q.answers.length, 0);
  find('.rk-counts').textContent = `${data.questions.length} 道题目 · ${totalAnswers} 份作答`;
  update(find('.rk-head-actions'), entryDraft(data, resume)+(mayUpload ? '<button class="rk-secondary" type="button" data-exp="entry">手动补题</button><a class="rk-primary" data-route="intake" href="#intake">Agent 收题</a>' : ''));
  const filterCategories = ['all',...categories];
  if (data.questions.some(q => !categoryOf(q))) filterCategories.push('');
  update(find('.rk-filters'),filterCategories.map(c => `<button type="button" data-exp="category" data-category="${c}" aria-pressed="${category===c}">${c==='all'?'全部题目':(c || '待归类')}</button>`).join(''));
  find('.rk-index-size').textContent = String(filteredCount);
  const viewKey = JSON.stringify([category,filter.trim()]);
  const results = find('.rk-results');
  if (results.dataset.view !== viewKey) {results.dataset.view=viewKey; results.dataset.limit='40';}
  const selectedIndex = matches.findIndex(q => q.id===selected?.id);
  const limit = Math.max(Number(results.dataset.limit)||40, selectedIndex+1);
  const selectedQ = matches[selectedIndex];
  const rows = matches.slice(0,limit).map(q => `<button class="rk-index-row" data-exp="question" data-q="${q.id}" aria-pressed="${selectedQ?.id===q.id}" type="button">
    <span>${safe(questionName(q))}</span><small>${safe(q.category || '待归类')} <i></i> ${q.answers.length} 份作答</small></button>`).join('');
  update(results,rows+(limit<filteredCount?'<button type="button" class="rk-text rk-more" data-exp="more-records">显示更多题目</button>':'') || '<p class="rk-blank">没有找到题目</p>');
  const search = find('input[type=search]');
  if (search.value !== filter) search.value=filter;
  const sheet = find('.rk-sheet-wrap');
  updateSheet(sheet,selectedQ,detail,renderHTML,mayUpload);
}

// Preserve operation ordering across rapid edits and show success only after the
// server has acknowledged the exact text/audio version the expert sees.
export function autosaver(save, version = '', onState = () => {}) {
  let dirty = {},
    inFlight = null,
    timer = null;
  function queue(patch, delay = 320) {
    Object.assign(dirty, patch);
    onState('pending');
    clearTimeout(timer);
    timer = setTimeout(() => flush().catch(() => {}), delay);
  }
  async function drain() {
    while (Object.keys(dirty).length) {
      const part = dirty;
      dirty = {};
      try {
        const result = await save(part, version);
        version = result?.version ?? '';
        onState(Object.keys(dirty).length ? 'pending' : 'saved', result);
      } catch (error) {
        dirty = {...part, ...dirty};
        onState('error', error);
        throw error;
      }
    }
  }
  function flush() {
    clearTimeout(timer);
    if (!inFlight && Object.keys(dirty).length)
      inFlight = drain().finally(() => {
        inFlight = null;
      });
    if (!inFlight) return Promise.resolve();
    return inFlight.then(() => (Object.keys(dirty).length ? flush() : undefined));
  }
  return {
    queue,
    flush,
    pending: () => !!inFlight || !!Object.keys(dirty).length,
    version: () => version,
    adopt(v) {
      if (!inFlight && !Object.keys(dirty).length) version = v ?? '';
    },
  };
}

export function microphoneHint(env = window) {
  if (!env.isSecureContext) return '手机浏览器需要 HTTPS 安全连接才能录音。请使用同一工作台的 HTTPS 专属入口。';
  const permissionPolicy = env.document?.permissionsPolicy || env.document?.featurePolicy;
  if (permissionPolicy?.allowsFeature?.('microphone') === false) return '当前页面限制使用麦克风。请用手机浏览器直接打开同一工作台的 HTTPS 专属入口。';
  if (typeof env.navigator.mediaDevices?.getUserMedia === 'function' && typeof env.MediaRecorder === 'function') return '';
  if (/MicroMessenger/i.test(env.navigator.userAgent)) return '当前微信页面未提供网页录音。可在手机浏览器中打开同一 HTTPS 专属入口。';
  return '当前浏览器未提供网页录音。可以在支持麦克风的浏览器打开同一入口，或选择已有录音。';
}

function microphoneError(error) {
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
    const client = /MicroMessenger/i.test(navigator.userAgent) ? '微信及此网页' : '浏览器及此网站';
    const extra = /MicroMessenger/i.test(navigator.userAgent) ? '若微信未显示授权弹窗，可用系统浏览器打开同一 HTTPS 专属入口。' : '';
    return '尚未获得麦克风权限。请允许' + client + '使用麦克风，再点开始录音。' + extra;
  }
  if (error.name === 'NotFoundError') return '未找到麦克风，请连接麦克风后重试。';
  if (error.name === 'NotReadableError' || error.name === 'AbortError') return '麦克风暂时不可用，请结束通话或其他录音后重试。';
  return '浏览器未能开始录音，请检查麦克风后重试，或选择已有录音。';
}

export function createRecorder({toggle, cancel, status, active, receive, onBusy, onError, onStarted, onCancel, name = '学生作答'}) {
  let stream, recorder, timer, fallback, pending = false, disposed = false, stopReason = '';
  let generation = 0;
  const hint = microphoneHint();
  toggle.disabled = Boolean(hint);
  if (hint) status.textContent = hint;
  function release() {
    generation++;
    clearInterval(timer);
    clearTimeout(fallback);
    recorder = null;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    pending = false;
    toggle.classList.remove('record-on');
    toggle.textContent = '开始录音';
    toggle.disabled = Boolean(hint);
    if (!disposed && active()) onBusy(false);
  }
  function discardCapture() {
    const rec = recorder;
    release();
    // The stop/data events may arrive after the next recording has already started.
    if (rec && rec.state !== 'inactive') rec.stop();
  }
  function cancelCapture() {
    if (!pending && !recorder) return;
    discardCapture();
    if (!disposed && active()) onCancel?.();
  }
  function stop(reason = '') {
    if (!recorder || recorder.state === 'inactive' || pending) return;
    stopReason = reason;
    pending = true;
    toggle.disabled = true;
    status.textContent = '正在整理录音…';
    recorder.stop();
  }
  function hidden() {
    if (document.hidden) stop('页面已切到后台');
  }
  async function begin() {
    if (pending || hint) return;
    if (recorder) return stop();
    const attempt = ++generation;
    pending = true;
    onBusy(true);
    toggle.disabled = true;
    toggle.textContent = '等待授权…';
    status.textContent = '请允许此页面使用麦克风。';
    try {
      const granted = await navigator.mediaDevices.getUserMedia({audio: true});
      if (attempt !== generation || disposed || !active()) {
        granted.getTracks().forEach(track => track.stop());
        return;
      }
      stream = granted;
      const supported = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
      const mime = supported.find(type => MediaRecorder.isTypeSupported?.(type));
      try {
        recorder = new MediaRecorder(stream, mime ? {mimeType: mime} : {});
      } catch (error) {
        if (!mime || error.name !== 'NotSupportedError') throw error;
        recorder = new MediaRecorder(stream);
      }
      const rec = recorder;
      const parts = [];
      let bytes = 0, revoked = false;
      stopReason = '';
      function finish() {
        if (recorder !== rec) return;
        const type = rec.mimeType || parts[0]?.type || (mime || 'audio/webm');
        const blob = new Blob(parts, {type});
        const reason = stopReason;
        release();
        if (disposed || !active()) return;
        if (revoked || !blob.size) return onError('没有收到可保存的录音，请重新录制。');
        if (blob.size > 32 * 1024 * 1024) return onError('这段录音超过 32 MB，请缩短单次录音时长。');
        receive(blob, name + '.' + (type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'), reason);
      }
      rec.ondataavailable = e => {
        if (recorder !== rec || !e.data?.size || revoked) return;
        bytes += e.data.size;
        parts.push(e.data);
        if (bytes >= 30 * 1024 * 1024) stop('录音已接近大小上限');
      };
      rec.onerror = event => {
        if (recorder !== rec) return;
        revoked = event.error?.name === 'SecurityError';
        if (revoked) parts.length = 0;
        stopReason = '录音被中断';
        if (rec.state !== 'inactive') stop(stopReason);
        // Browsers normally flush final data and then fire stop after error.
        // An interrupted implementation may deliver only the earlier chunks.
        fallback = setTimeout(finish, 1500);
      };
      rec.onstop = finish;
      for (const track of stream.getAudioTracks()) {
        track.addEventListener('ended', () => {
          if (recorder !== rec) return;
          stopReason = '麦克风连接已中断';
          stop(stopReason);
        }, {once: true});
      }
      rec.start(400);
      onStarted?.();
      pending = false;
      toggle.disabled = false;
      toggle.textContent = '停止并保存录音';
      toggle.classList.add('record-on');
      const start = Date.now();
      const tick = () => {
        if (pending) return;
        const seconds = Math.floor((Date.now() - start) / 1000);
        status.textContent = '正在录音　' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      };
      tick();
      timer = setInterval(tick, 500);
    } catch (error) {
      if (attempt !== generation) return;
      release();
      if (active()) onError(microphoneError(error));
    }
  }
  toggle.addEventListener('click', begin);
  cancel?.addEventListener('click', cancelCapture);
  document.addEventListener('visibilitychange', hidden);
  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', hidden);
    toggle.removeEventListener('click', begin);
    cancel?.removeEventListener('click', cancelCapture);
    discardCapture();
  };
}

// A take stays on this browser until the authenticated server acknowledges it.
// Each capture has its own key so concurrent tabs cannot overwrite each other's audio.
export async function audioTake(mode, value) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('kkl-review-unsent-audio', 1);
    req.onupgradeneeded = () => {
      const takes = req.result.createObjectStore('takes', {keyPath: 'id', autoIncrement: true});
      takes.createIndex('scope', 'scope');
    };
    let waiting = true;
    const timer = setTimeout(() => {
      waiting = false;
      reject(Error('浏览器暂存暂不可用'));
    }, 2500);
    req.onsuccess = () => {
      clearTimeout(timer);
      if (waiting) resolve(req.result);
      else req.result.close();
    };
    req.onerror = () => {
      clearTimeout(timer);
      reject(req.error);
    };
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('takes', mode === 'load' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('takes');
      const req = mode === 'load' ? store.index('scope').get(value) : mode === 'save' ? store.put(value) : store.delete(value);
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error || Error('录音暂存失败'));
    });
  } finally {
    db.close();
  }
}
