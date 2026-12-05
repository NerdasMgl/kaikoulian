import {categories, categoryOf, matchesRecord, renderQuestionDesk, resumePoint, autosaver, createRecorder, microphoneHint, audioTake} from './expert.js';
import {updateRubricUI} from './rubric-ui.js';
import {maxQuestionPhotoBytes, prepareQuestionPhoto} from './question-photo.js';
const $ = (selector, root = document) => root.querySelector(selector);
const all = (selector, root = document) => [...root.querySelectorAll(selector)];
const escape = (value = '') =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
  );
const roleLabel = {admin: '管理员', uploader: '录题专家', reviewer: '点评专家'};
const reviewName = {uploader: '评审一', reviewer: '评审二'};
const statusLabel = {
  pending: '等待转写',
  processing: '正在转写',
  ready: '已转写',
  failed: '转写未完成',
};
const deskPath = new URL('../', import.meta.url).pathname;
const rolePath = location.pathname.slice(deskPath.length);
const permitted = () => Boolean(roleLabel[data.role]);
const storeKey = 'review-desk.view.' + (deskPath === '/' ? '' : deskPath) + (rolePath || 'home');
const loadView = () => {
  try {
    return JSON.parse(sessionStorage.getItem(storeKey)) || {};
  } catch {
    return {};
  }
};
const view = loadView();
let data = {role: null, questions: []};
let questionId = String(view.question ?? ''),
  answerId = String(view.answer ?? '');
let selectAfterSync = null,
  editorState = null,
  questionDeleteCheck = null,
  toastId,
  latest = 0,
  loadActive = 0,
  pressedControl = null;
const strId = (item) => String(item?.id ?? '');
const same = (item, id) => strId(item) === String(id);
const question = () => data.questions.find((item) => same(item, questionId));
const answers = () => question()?.answers ?? [];
const answer = () => answers().find((item) => same(item, answerId));
const myReview = (a) => a?.reviews?.find((r) => r.role === data.role);
const pollInterval = 5500;
let activeCategory = 'all',
  questionFilter = '',
  expertSpace = {},
  savedSpace = {},
  spaceWriter,
  spaceEpoch = 0;
function syncExpertSpace(initial, readEpoch) {
  if (data.role === 'admin') return;
  if (!spaceWriter) {
    spaceWriter = autosaver(
      async (patch, version) => {
        const write = (base) => jsonPost('api/workspace', {...patch, version:base}, 'PUT');
        let result;
        try {
          result = await write(version);
        } catch (error) {
          if (error.status !== 409) throw error;
          const latest = (await api('api/state')).workspace;
          // A second open tab may change only the reading position. Merge that
          // safely, but never overwrite a separately edited question draft.
          if (Object.hasOwn(patch, 'question_body') && latest.question_body !== savedSpace.question_body
            && latest.question_body !== patch.question_body)
            throw new Error('另一页已修改题干草稿。请复制当前题干，刷新后核对。');
          result = await write(latest.version);
        }
        savedSpace=result.workspace;
        return result.workspace;
      },
      data.workspace?.version,
      (state, value) => {
        if (state === 'saved') spaceEpoch++;
        if (state === 'error') toast(value.message + ' 工作位置尚未同步。');
      },
    );
  }
  if (readEpoch === spaceEpoch && !spaceWriter.pending()) {
    savedSpace = data.workspace || {};
    expertSpace = {...savedSpace};
    spaceWriter.adopt(expertSpace.version);
  }
  if (initial) {
    const initialQuestion = data.questions.find((q) => q.id === Number(expertSpace.question_id));
    activeCategory = categories.includes(expertSpace.category)
      ? expertSpace.category
      : 'all';
    if (initialQuestion) {
      questionId = String(initialQuestion.id);
      answerId = String(expertSpace.answer_id || '');
    }
  }
}
function storePosition(patch, delay = 80) {
  if (!spaceWriter || data.role === 'admin') return;
  spaceEpoch++;
  Object.assign(expertSpace, patch);
  spaceWriter.queue(patch, delay);
}
function setSelection(qid, aid = '') {
  questionId = String(qid || '');
  answerId = String(aid || '');
  selectAfterSync = null;
  questionDeleteCheck?.abort();
  saveView();
}
function saveView() {
  try {
    sessionStorage.setItem(storeKey, JSON.stringify({question: questionId, answer: answerId, category: activeCategory}));
  } catch {}
}
function alignSelection(previous) {
  const inCategory = q => matchesRecord(q, activeCategory, questionFilter);
  const selected = question();
  if (!selected || !inCategory(selected)) {
    const group = data.questions.filter(inCategory);
    const at = previous.findIndex((q) => same(q, questionId));
    const nearby = at < 0 ? [] : [...previous.slice(at + 1), ...previous.slice(0, at).reverse()];
    const ids = new Set(group.map(strId));
    questionId = strId(nearby.find((q) => ids.has(strId(q))) || group[0]);
  }
  if (!answer()) answerId = strId(answers()[0]);
  saveView();
}
async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (roleLabel[rolePath] || data.role)
    headers.set('X-Desk-Role', roleLabel[rolePath] ? rolePath : data.role);
  const writing = Boolean(options.method && options.method !== 'GET');
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener('abort', abort, {once: true});
  const timer = setTimeout(abort, writing ? 10 * 60_000 : 20_000);
  let response, result;
  try {
    response = await fetch(deskPath + path, {
      ...options,
      headers,
      signal: controller.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });
    result = await response.json().catch(() => null);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error(writing
      ? '未收到服务器回执。请检查连接，然后重试。'
      : '暂时无法连接工作台，请检查网络后重试。');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
  if (!response.ok) {
    const message = response.status === 413 ? '文件过大。题目表格最大 8 MB，单份录音最大 32 MB。' : '请求未完成，请重试。';
    const error = new Error(result?.error || message);
    error.status = response.status;
    throw error;
  }
  if (!result) throw new Error('未能读取完整回执，请检查连接后重试。');
  return result;
}
const jsonPost = (path, payload, method = 'POST') =>
  api(path, {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)});
function toast(message) {
  const box = $('#toast');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastId);
  toastId = setTimeout(() => {
    box.hidden = true;
  }, 3500);
}
function landing(message, retry = false) {
  $('#workspace').hidden = true;
  $('#identity').hidden = true;
  $('#welcome').hidden = false;
  $('#welcome').innerHTML =
    '<h1>' +
    (retry ? '工作台暂时无法连接' : '打开你的工作台') +
    '</h1><p>' +
    escape(message) +
    '</p>' +
    (retry ? '<button type="button" class="button" data-action="refresh">重新连接</button>' : '');
}
async function refresh({signal, background = false} = {}) {
  const seq = ++latest, readEpoch=spaceEpoch;
  loadActive++;
  try {
    const next = await api('api/state', {signal});
    // Replacing a button between press and release cancels its native click.
    if (seq !== latest || signal?.aborted || (background && pressedControl)) return;
    if (!roleLabel[next.role]) throw new Error('请使用对应角色的专属链接打开。');
    if (!Array.isArray(next.questions)) throw new Error('题目列表读取失败。');
    const previous = data.questions;
    const first = !data.role;
    data = next;
    syncExpertSpace(first,readEpoch);
    if (first && data.role === 'admin') {
      if (categories.includes(view.category) || view.category === '') activeCategory = view.category;
    }
    if (!activeCategory && !data.questions.some(q => !categoryOf(q))) activeCategory = 'all';
    if (selectAfterSync) {
      if (data.questions.some((q) => same(q, selectAfterSync.question))) {
        questionId = selectAfterSync.question;
        answerId = selectAfterSync.answer;
        activeCategory = categoryOf(question());
        if (selectAfterSync.clearSearch) questionFilter = '';
      }
      selectAfterSync = null;
    }
    alignSelection(previous);
    render();
    $('#sync-status').hidden = true;
    return true;
  } catch (error) {
    if (seq !== latest || signal?.aborted) return;
    if (error.status === 401 || error.status === 403) {
      landing('请从管理员提供的专属链接进入。');
    } else if (!data.role) landing(error.message || '请检查本地服务是否已启动。', true);
    else $('#sync-status').hidden = false;
  } finally {
    loadActive--;
  }
}
function render() {
  $('#welcome').hidden = true;
  $('#workspace').hidden = false;
  $('#identity').hidden = false;
  $('#identity b').textContent = '教研成员';
  renderDetail();
  updateRubricUI({data, api, jsonPost, toast, answerId});
  editorState?.showUploadedTranscript?.();
}
function reviewRemovalMenu(review) {
  if (!review?.text && !review?.audio_url) return '';
  const both = Boolean(review.text && review.audio_url);
  const button = (part, label) =>
    `<button type="button" data-action="remove-review" data-part="${part}">${label}</button>`;
  return `<details class="review-management"><summary>管理点评</summary><div class="removal-options">
    ${both ? button('text', '删除文字') + button('audio', '删除语音') : ''}
    ${button('all', '删除整份点评')}</div></details>`;
}
function player(url, label) {
  if (typeof url !== 'string' || !url) return '';
  return `<audio class="player" controls preload="metadata" aria-label="${escape(label)}" src="${escape(url)}"></audio>`;
}
function dotStatus(text, type = '') {
  return `<span class="status"><span class="dot ${type}" aria-hidden="true"></span>${escape(text)}</span>`;
}
function timestamp(value) {
  if (!value) return '';
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}
function reviewCard(review, role) {
  const provenance = review?.legacy ? '<p class="review-time">历史留存，原评分版本未记录</p>' : '';
  return `<article class="review-card"><header><h4>${reviewName[role]}</h4>${dotStatus(review ? '已提交' : '待提交', review ? 'complete' : '')}</header>${provenance}${review?.text ? `<p class="plain-text">${escape(review.text)}</p>` : ''}${player(review?.audio_url, '播放' + reviewName[role] + '的语音点评')}${review?.updated_at ? `<p class="review-time">${escape(timestamp(review.updated_at))} 提交</p>` : ''}</article>`;
}
function renderDetail() {
  renderQuestionDesk({data, category: activeCategory, selected: question(), detail: answer(),
    renderHTML: answerDetail, resume: expertSpace, filter: questionFilter});
}
function recordingInUse(a) {
  return Boolean(a?.draft || a?.reviews?.length || a?.unlocked || a?.originals?.length);
}
function answerDetail(a) {
  const admin = data.role === 'admin',
    status = a.transcript_status;
  const ready = status === 'ready';
  const transcriptStatus = a.transcript_checked ? '已核对' : statusLabel[status] || '等待转写';
  let actions = '';
  if (permitted() && (ready || status === 'failed'))
    actions += '<button type="button" class="button small" data-action="check">核对转写</button>';
  if (permitted() && status === 'failed')
    actions += '<button type="button" class="button small" data-action="retry">重试转写</button>';
  const checkedCopy =
    a.transcript ||
    (status === 'failed'
      ? a.transcript_error || '转写失败，可以先播放原声。'
      : ready
        ? '尚无转写内容。'
        : '转写完成后会自动显示，可以先播放原声。');
  const transcript = `<div class="rk-transcript"><div class="section-title"><div class="badge-stack"><h4>作答转写</h4>${dotStatus(transcriptStatus, ready ? 'complete' : status === 'failed' ? 'failed' : '')}</div><div class="action-row">${actions}</div></div><p class="plain-text ${a.transcript ? '' : 'muted'}">${escape(checkedCopy)}</p></div>`;
  let reviews;
  if (admin) {
    reviews = `<div class="review-grid">${[
      'uploader',
      'reviewer',
    ]
      .map((role) =>
        reviewCard(
          a.reviews.find((r) => r.role === role),
          role,
        ),
      )
      .join('')}</div>`;
  } else {
    const existing = myReview(a);
    reviews = `<div class="section-title review-heading"><div class="badge-stack"><h3>我的点评</h3>${dotStatus(existing ? '已提交' : '待点评', existing ? 'complete' : '')}</div>
      <div class="action-row" role="group" aria-label="选择点评方式">
        <button type="button" class="button small" data-action="review" data-review-mode="text">文字点评</button>
        <button type="button" class="button small" data-action="review" data-review-mode="voice">语音点评</button>
      </div></div>`;
    reviews += `<button type="button" class="link-button" data-open-answer-rubric="${a.id}">查看现行评分细则</button>`;
    if (a.draft) reviews += '<p class="form-save">有未提交的点评草稿</p>';
    if (existing)
      reviews += `<div class="review-own">${existing.text ? `<p class="plain-text">${escape(existing.text)}</p>` : ''}${player(existing.audio_url, '我的语音点评')}${reviewRemovalMenu(existing)}</div>`;
    if (a.unlocked) {
      const peer = a.reviews.find((r) => r.role !== data.role);
      if (peer)
        reviews += `<div class="section-title first-reviews"><h3>另一位专家的点评</h3></div>${reviewCard(peer, peer.role)}`;
    } else if (existing) {
      reviews += '<p class="note">双方提交后，可在这里查看对方的点评。</p>';
    }
  }
  if (a.originals?.length) {
    const originalsLabel = a.originals.some((r) => r.legacy) ? '查看留存的原始点评' : '查看首次独立提交的点评';
    reviews += `<details class="first-reviews"><summary>${originalsLabel}</summary><div class="review-grid">${a.originals.map((r) => reviewCard(r, r.role)).join('')}</div></details>`;
  }
  let manageRecording = '';
  if (permitted()) {
    manageRecording = recordingInUse(a)
      ? '<p class="note">这份作答已用于点评。如需重录，可以添加一份新的学生作答。</p>'
      : `<button type="button" class="link-button danger-link recording-removal" data-action="remove-recording" data-recording-id="${a.id}" data-recording-version="${escape(a.recording_version)}">删除录音</button>`;
  }
  const showHistory = !admin || a.reviews.length || a.originals?.length;
  return `<section class="rk-answer"><header class="rk-recorded"><div><strong>${escape(a.student)}</strong><span>${a.created_at ? escape(timestamp(a.created_at))+' 录入' : '考生原声'}</span></div>${manageRecording}</header>
    ${player(a.audio_url,'播放'+a.student+'的作答原声')}${transcript}
    ${showHistory ? `<details class="rk-archive"><summary>原独立点评记录${a.reviews.length ? ' · '+a.reviews.length+' 份' : ''}</summary>${reviews}</details>` : ''}</section>`;
}
function showDialog(title, body, setup) {
  if (editorState) return;
  questionDeleteCheck?.abort();
  const dialog = $('#editor');
  editorState = {dirty: false, busy: false, cleanup: null};
  $('#dialog-content').innerHTML =
    `<div class="dialog-head"><h2 id="dialog-title">${escape(title)}</h2><button type="button" class="close" aria-label="关闭窗口" data-action="close">×</button></div><div class="dialog-body">${body}<p id="editor-error" role="alert" class="error-line" hidden></p></div>`;
  const form = dialog.querySelector('form');
  if (form)
    form.addEventListener('input', () => {
      if (editorState) editorState.dirty = true;
    });
  dialog.showModal();
  setup?.(dialog, editorState);
}
function closeDialog(force = false) {
  const ctx = editorState;
  if (!ctx || (ctx.busy && !force)) return false;
  const saving = !force && !ctx.allowDiscard ? ctx.flushDraft?.() : null;
  if (saving) {
    setBusy(true);
    saving
      .then(() => {
        if (editorState !== ctx) return;
        closeDialog(true);
        void refresh();
      })
      .catch((error) => {
        if (editorState !== ctx) return;
        setBusy(false);
        ctx.allowDiscard = true;
        setError(error);
      });
    return false;
  }
  if (!force && ctx.dirty && !ctx.autosaved?.() && !confirm('还没有提交，确定放弃这次修改吗？'))
    return false;
  ctx.cleanup?.();
  editorState = null;
  $('#editor').close();
  $('#dialog-content').replaceChildren();
  if (!force && data.role !== 'admin') void refresh();
  return true;
}
function setError(error) {
  const node = $('#editor-error');
  if (node) {
    node.textContent = error.message || String(error);
    node.hidden = false;
  }
}
function setBusy(on) {
  if (!editorState) return;
  editorState.busy = on;
  all('button, input, select, textarea', $('#editor')).forEach((el) => {
    if (on) {
      el.dataset.busyDisabled = el.disabled ? '1' : '0';
      el.disabled = true;
    } else if (el.dataset.busyDisabled !== undefined) {
      el.disabled = el.dataset.busyDisabled === '1';
      delete el.dataset.busyDisabled;
    }
  });
}
async function submitForm(task, confirmMessage, onConflict) {
  if (!editorState || editorState.busy) return;
  const submit = $('#editor button[type=submit]');
  const label = submit.textContent;
  submit.textContent = $('#upload-form') ? '正在上传…' : '正在保存…';
  setBusy(true);
  $('#editor-error').hidden = true;
  try {
    const result = await task();
    // An edited voice review can have the same media URL and different audio.
    const sheet=$('#expert-work .rk-sheet-wrap');
    if ($('#review-form') && sheet) { delete sheet.dataset.focus; delete sheet.dataset.markup; }
    closeDialog(true);
    await refresh();
    toast(typeof confirmMessage === 'function' ? confirmMessage(result) : confirmMessage);
  } catch (error) {
    submit.textContent = label;
    if (error.status === 409 && onConflict) {
      await onConflict();
      setBusy(false);
      return;
    }
    setBusy(false);
    setError(error);
  }
}
function foot(label) {
  return `<div class="form-foot"><button type="button" class="button" data-action="close">取消</button><button type="submit" class="button primary">${escape(label)}</button></div>`;
}
function confirmRemoval(label, subject, explanation, request) {
  showDialog(label, `<form class="removal-confirm">
    <p class="removal-subject">${escape(subject)}</p><p>${escape(explanation)}</p>
    <div class="form-foot"><button type="button" class="button" data-action="close" autofocus>取消</button>
    <button type="submit" class="button danger">确认${escape(label)}</button></div></form>`,
    (dialog) => {
      $('form', dialog).addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!editorState || editorState.busy) return;
        setBusy(true);
        $('#editor-error').hidden = true;
        try {
          await request();
        } catch (error) {
          if (error.status !== 409 && error.status !== 404) {
            setBusy(false);
            setError(error);
            return;
          }
          closeDialog(true);
          await refresh();
          toast(error.status === 409 ? '内容已变动，请重新核对后再选择删除。' : '记录已不存在，请核对当前页面。');
          return;
        }
        closeDialog(true);
        await refresh();
        toast(`已${label}`);
      });
    });
}
async function removeQuestion(button) {
  if (editorState || questionDeleteCheck || !permitted() || !question()?.can_delete) return;
  const id = questionId, role = data.role;
  const check = new AbortController();
  questionDeleteCheck = check;
  button.disabled = true;
  button.textContent = '正在核对…';
  let updated;
  try {
    updated = await refresh({signal: check.signal});
  } finally {
    if (questionDeleteCheck === check) questionDeleteCheck = null;
    button.disabled = false;
    button.textContent = '删除题目';
  }
  if (check.signal.aborted || editorState || data.role !== role || $('#workspace').hidden) return;
  if (!updated) return toast('暂时无法核对最新作答和点评，请重试。');
  const q = data.questions.find((item) => same(item, id));
  if (!q) return toast('这道题已被删除，请核对当前题目。');
  if (questionId !== id) return;
  if (!q.can_delete) return toast('当前账号无法删除这道题。');
  let explanation = `将永久删除这道题和关联的 ${q.answers.length} 份学生作答。`;
  if (q.answers.length) {
    if (data.role === 'admin') {
      const reviews = q.answers.flatMap((a) => a.reviews);
      const count = (role) => reviews.filter((r) => r.role === role).length;
      explanation += `作答录音、转写和全部专家点评将一并删除（评审一 ${count('uploader')} 份，评审二 ${count('reviewer')} 份）。`;
    } else {
      explanation += '作答录音、转写和所有评审已提交的点评也会一并删除。';
    }
  }
  confirmRemoval('删除题目', q.title || q.body, explanation, () =>
    jsonPost('api/questions/' + q.id, {version: q.delete_version}, 'DELETE'));
}
function removeReview(part) {
  const a = answer(), own = myReview(a);
  if (!own || data.role === 'admin') return;
  const both = Boolean(own.text && own.audio_url);
  const label = {all: '删除整份点评', text: '删除文字', audio: '删除语音'}[part];
  if (!label || (part !== 'all' && !both)) return;
  const explanation = {
    all: '删除后，这份作答将回到「待我点评」，你可以重新填写文字或录音。',
    text: '删除已提交的文字后，你的语音点评仍会保留。',
    audio: '删除已提交的语音后，你的文字点评仍会保留。',
  }[part];
  const path = 'api/answers/' + a.id + '/review';
  confirmRemoval(label, `${a.student}的作答 · ${question().title || question().body}`, explanation, () =>
    part === 'all'
      ? jsonPost(path, {version: own.version}, 'DELETE')
      : jsonPost(path + '/contents', {remove: part, version: own.version}, 'PATCH'));
}
function splitQuestions(raw) {
  const lines = raw.replace(/\r\n?/g, '\n').trim();
  if (!lines) return [];
  // Only top-level numbering starts a new question. Preserve (1), (2) and indented materials.
  const topLevel =
    /^(?:第[一二三四五六七八九十百千\d]+题(?:[、.．:：)）]|\s|$)\s*|(?:\d{1,4}|[一二三四五六七八九十百千]+)[、.．)）](?!\d)\s*)/;
  let pieces;
  const rows = lines.split('\n');
  if (rows.some((r) => topLevel.test(r))) {
    pieces = [];
    let group = [];
    rows.forEach((row) => {
      if (topLevel.test(row)) {
        if (group.join('').trim()) pieces.push(group.join('\n'));
        group = [row.replace(topLevel, '')];
      } else group.push(row);
    });
    if (group.join('').trim()) pieces.push(group.join('\n'));
  } else pieces = lines.split(/\n\s*\n/);
  return pieces
    .map((item) => item.trim())
    .filter(Boolean)
    .map((body) => ({title: '', body}));
}
function openImport() {
  if (!permitted() || editorState) return;
  const hasWorkspaceDraft = data.role === 'uploader';
  const originalDraft = hasWorkspaceDraft ? expertSpace.question_body || '' : '';
  let category = originalDraft ? expertSpace.question_category || '' : '';
  if (hasWorkspaceDraft)
    storePosition({
      category,
      section: 'question',
      question_id: null,
      answer_id: null,
      question_body: originalDraft,
      question_category: category,
    });
  showDialog(
    '手动补题',
    `<div class="mode-tabs" aria-label="选择录入方式"><button type="button" data-mode="single" class="active">单题录入</button><button type="button" data-mode="paste">批量粘贴</button><button type="button" data-mode="file">表格导入</button></div>
    <form id="import-form">
      <label class="field rk-category-field">本次录入的题型<select name="category"><option value="">待归类</option>${categories.map(c => `<option ${c===category?'selected':''}>${c}</option>`).join('')}</select></label>
      <div class="import-mode" data-panel="single">
        <div class="rk-input-head"><label for="single-body">题目正文</label><label class="rk-tool" aria-label="拍题上传">拍题 / 选照片<input id="question-photo" class="rk-image-picker" type="file" accept="image/jpeg,image/png,image/heic,image/heif,image/avif" capture="environment" aria-label="拍题上传"></label></div><textarea id="single-body" rows="6" placeholder="输入题干和材料，或拍下纸上的题目">${escape(originalDraft)}</textarea>
        <div class="photo-control"><span id="ocr-status" role="status" class="note"></span></div><img class="photo-preview" alt="题目照片预览" hidden>
      </div>
      <div class="import-mode" data-panel="paste" hidden>
        <label class="field">题目内容<textarea id="paste-questions" rows="8" placeholder="1. 第一道题的内容&#10;2. 第二道题的内容"></textarea><span class="note">每道题用行首序号分隔，也可用一个空行分隔没有序号的题目。</span></label>
      </div>
      <div class="import-mode" data-panel="file" hidden>
        <label class="field">题目表格<input type="file" id="question-file" accept=".xlsx,.csv"><span class="note">支持 Excel（.xlsx）和 CSV。Excel 读取首张工作表。可使用“标题”“题干”列，确认预览后写入题库。</span></label>
        <button type="button" class="button small" id="retry-preview" hidden>重新读取表格</button>
      </div>
      <div id="import-preview" class="import-preview" hidden></div>
      ${foot('保存题目')}
    </form>`,
    (dialog, ctx) => {
      let mode = 'single',
        fileRows = [],
        fileLoading = false,
        fileError = '',
        fileVersion = 0;
      const form = $('#import-form', dialog),
        preview = $('#import-preview', dialog),
        submit = $('button[type=submit]', form);
      function previewRows(rows) {
        if (mode === 'file' && fileLoading) {
          preview.hidden = false;
          preview.textContent = '正在读取表格…';
          return;
        }
        preview.hidden = mode === 'single' || !rows.length;
        if (preview.hidden) {
          preview.replaceChildren();
          return;
        }
        const items = rows.map((r) => {
          const short = r.title || Array.from(r.body.split('\n')[0]).slice(0, 40).join('');
          if (short === r.body) return `<li>${escape(short)}</li>`;
          return `<li><details><summary>${escape(short)}</summary><p class="plain-text">${escape(r.body)}</p></details></li>`;
        });
        preview.innerHTML = `<b>预览 · ${rows.length} 道题</b><ol>${items.join('')}</ol>`;
      }
      const currentRows = () =>
        mode === 'file'
          ? fileRows
          : mode === 'paste'
            ? splitQuestions($('#paste-questions').value)
            : [{body: $('#single-body').value.trim()}];
      function update() {
        const rows = currentRows();
        previewRows(rows);
        $('#retry-preview').hidden = !fileError;
        submit.textContent =
          mode === 'single' ? '保存题目' : rows.length ? `确认导入 ${rows.length} 道题` : '确认导入';
        submit.disabled = photo.disabled || (mode !== 'single' && !rows.length);
      }
      for (const tab of all('[data-mode]', dialog))
        tab.addEventListener('click', () => {
          mode = tab.dataset.mode;
          for (const t of all('[data-mode]', dialog)) t.classList.toggle('active', t === tab);
          for (const p of all('[data-panel]', dialog)) p.hidden = p.dataset.panel !== mode;
          $('#editor-error').hidden = true;
          update();
          if (mode === 'file' && fileError) setError(fileError);
        });
      let photoURL = '',
        photoSeq = 0;
      const body = $('#single-body'),
        photo = $('#question-photo'),
        status = $('#ocr-status'),
        img = $('.photo-preview', dialog);
      const persistBody = () =>
        storePosition(
          {category, question_category: category, section: 'question', question_body: body.value},
          200,
        );
      form.elements.category.addEventListener('change', () => {
        category = form.elements.category.value;
        if (hasWorkspaceDraft) persistBody();
      });
      if (hasWorkspaceDraft) {
        body.addEventListener('input', persistBody);
        ctx.flushDraft = () =>
          mode === 'single' && !photo.disabled && spaceWriter.pending() ? spaceWriter.flush() : null;
        ctx.autosaved = () => mode === 'single' && !spaceWriter.pending() && !photo.disabled;
      }
      ctx.cleanup = () => {
        if (photoURL) URL.revokeObjectURL(photoURL);
      };
      photo.addEventListener('change', async () => {
        const file = photo.files[0],
          seq = ++photoSeq;
        if (!file) return;
        if (file.size > maxQuestionPhotoBytes) {
          photo.value = '';
          status.textContent = '';
          return setError('照片最大 12 MB，请裁小照片后再试。');
        }
        if (photoURL) URL.revokeObjectURL(photoURL);
        photoURL = URL.createObjectURL(file);
        img.src = photoURL;
        img.hidden = false;
        img.onerror = () => {
          img.hidden = true;
        };
        status.textContent = '正在识别题目…';
        $('#editor-error').hidden = true;
        photo.disabled = true;
        submit.disabled = true;
        try {
          const upload = await prepareQuestionPhoto(file, img);
          if (editorState !== ctx || seq !== photoSeq) return;
          if (upload.size > maxQuestionPhotoBytes) throw new Error('照片最大 12 MB，请裁小照片后再试。');
          const payload = new FormData();
          payload.append('file', upload);
          const result = await api('api/questions/ocr', {method: 'POST', body: payload});
          if (editorState !== ctx || seq !== photoSeq) return;
          body.value = [body.value.trimEnd(), result.text].filter(Boolean).join('\n');
          ctx.dirty = true;
          if (hasWorkspaceDraft) persistBody();
          status.textContent = '已识别，请核对题目正文。';
          if (mode === 'single') body.focus();
        } catch (error) {
          if (editorState === ctx) {
            status.textContent = '可以重拍或直接填写正文。';
            setError(error);
          }
        } finally {
          if (editorState === ctx) {
            photo.disabled = false;
            photo.value = '';
            update();
          }
        }
      });
      $('#paste-questions').addEventListener('input', update);
      async function readFile() {
        const generation = ++fileVersion,
          file = $('#question-file').files[0];
        fileRows = [];
        fileLoading = Boolean(file);
        fileError = '';
        $('#editor-error').hidden = true;
        update();
        if (!file) return;
        const fileForm = new FormData();
        fileForm.append('file', file);
        try {
          if (file.size > 8 * 1024 * 1024) throw new Error('题目表格最大 8 MB，请分成几份再导入。');
          const result = await api('api/questions/preview', {method: 'POST', body: fileForm});
          if (editorState !== ctx || generation !== fileVersion) return;
          fileRows = result.questions;
        } catch (error) {
          if (editorState !== ctx || generation !== fileVersion) return;
          fileError = error.message;
        }
        fileLoading = false;
        if (mode === 'file') {
          update();
          if (fileError) setError(fileError);
        }
      }
      $('#question-file').addEventListener('change', readFile);
      $('#retry-preview').addEventListener('click', readFile);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const rows = currentRows();
        if (photo.disabled) return;
        if (!rows.length || !rows[0].body) {
          setError(new Error('请填写题目正文或选择有内容的文件。'));
          return;
        }
        submitForm(
          async () => {
            const result = await jsonPost('api/questions', {
              questions: rows.map((r) => ({...r, category})),
            });
            if (hasWorkspaceDraft) {
              activeCategory = category;
              questionFilter = '';
              storePosition({
                section: 'browse',
                category,
                question_body: '',
                question_id: result.ids[0] || null,
                answer_id: null,
              });
            }
            if (result.ids?.length) {
              selectAfterSync = {question: String(result.ids[0]), answer: '', clearSearch: true};
            }
            return result;
          },
          (result) => {
            if(result.ids?.length) document.dispatchEvent(new CustomEvent('desk:open-question',{detail:{id:result.ids[0]}}));
            if (mode !== 'single') return '已打开本批第一道题，重复题目已合并';
            return result.created ? '题目已保存' : '这道题已存在，已打开原题，未重复新增。';
          },
        );
      });
    },
  );
}
const audioTypes = '.m4a,.mp3,.wav,.aac,.ogg,.oga,.webm,.mp4,.flac,audio/*';
async function deleteStudentRecording(qid, aid, version, student) {
  if (!permitted()) return false;
  if (!version) throw new Error('暂时无法核对这段录音，请刷新后再试。');
  if (!confirm(`删除「${student}」在这道题上已保存的作答录音和转写？删除后可以重新录制。`)) return false;
  await jsonPost('api/answers/' + aid + '/recording', {version}, 'DELETE');
  const q = data.questions.find(item => item.id === qid);
  if (q) {
    q.answers = q.answers.filter(item => item.id !== aid);
    if (questionFilter && !matchesRecord(q,activeCategory,questionFilter)) questionFilter='';
  }
  if (questionId === String(qid) && answerId === String(aid)) setSelection(qid);
  render();
  return true;
}
function openUpload() {
  const q = question();
  if (!q || !permitted()) return;
  const previousStudent =
    expertSpace.section === 'upload' && Number(expertSpace.question_id) === q.id
      ? expertSpace.student || ''
      : '';
  storePosition({
    section: 'upload',
    category: q.category || '',
    question_id: q.id,
    answer_id: null,
    student: previousStudent,
  });
  showDialog(
    '添加学生作答',
    `<form id="upload-form"><p class="note">关联题目　${escape(q.title || q.body)}</p>
    <label class="field">学生姓名或代号<input type="text" name="student" maxlength="120" required autocomplete="off" value="${escape(previousStudent)}" placeholder="例如，考生 01"></label>
    <div class="record-box student-capture"><div class="capture-buttons"><button type="button" class="button primary" id="answer-record" aria-describedby="answer-record-status">开始录音</button>
    <button type="button" class="button" id="cancel-answer-recording" hidden>取消本次录音</button></div>
    <p class="note" id="answer-record-status" role="status">填写姓名或代号后开始录音，停止后自动保存并转写。</p>
    <div id="answer-preview"></div>
    <button class="link-button danger-link recording-removal" type="button" id="delete-saved-recording" hidden>删除录音</button>
    <p class="note" id="saved-recording-protected" hidden>这份作答已用于点评。如需重录，可以添加一份新的学生作答。</p>
    <div id="answer-transcription" hidden><strong>作答转写</strong><p class="plain-text"></p></div>
    <div class="take-recovery" hidden><a id="download-take">保留音频文件</a><button type="button" class="link-button" id="discard-take">放弃这段录音</button></div></div>
    <label class="file-button small alternate-audio">选择已有录音<input id="answer-file" aria-label="选择学生作答音频" type="file" accept="${audioTypes}"></label>
    <div class="form-foot"><button type="button" class="button" data-action="close">关闭</button><button type="submit" class="button primary" hidden>保存录音</button></div></form>`,
    (dialog, ctx) => {
      const form = $('form', dialog),
        field = form.elements.student,
        toggle = $('#answer-record'),
        status = $('#answer-record-status');
      const cancel = $('#cancel-answer-recording', form);
      const removeSaved = $('#delete-saved-recording', form);
      const picker = $('#answer-file'),
        submit = $('button[type=submit]', form);
      let recording = false,
        busy = false,
        deleting = false,
        restoring = true,
        localID = null,
        interruption = '',
        blob = null,
        filename = '',
        url = '',
        savedID = null,
        baseVersion = '';
      const sourceKey = 'desk.recording.' + storeKey;
      const scope = [deskPath, data.role, q.id, q.created_at].join('|');
      const unavailable = microphoneHint();
      const interruptedBefore = () => {
        try {
          const flag = JSON.parse(localStorage.getItem(sourceKey));
          return flag?.q === q.id;
        } catch {
          return false;
        }
      };
      const markRecording = (value) => {
        try {
          if (value) localStorage.setItem(sourceKey, JSON.stringify({q: q.id}));
          else localStorage.removeItem(sourceKey);
        } catch {}
      };
      if (interruptedBefore()) {
        status.textContent = '上次录音未收到保存回执，请先核对作答列表，再决定是否重录。';
      }
      function controls() {
        const item = savedID && data.questions.find(item => item.id === q.id)?.answers.find(item => item.id === savedID);
        const protectedRecording = recordingInUse(item);
        toggle.disabled = busy || restoring || !!unavailable || !!blob || (!recording && (!field.value.trim() || protectedRecording));
        cancel.hidden = !recording;
        removeSaved.hidden = !savedID || !!blob || recording || protectedRecording;
        removeSaved.disabled = busy || restoring || !baseVersion;
        removeSaved.textContent = deleting ? '正在删除…' : '删除录音';
        $('#saved-recording-protected', form).hidden = !protectedRecording || !!blob || recording;
        picker.disabled = busy || restoring || recording || !!blob || protectedRecording;
        field.readOnly = recording || busy || !!savedID || (!!blob && !!field.value.trim() && field.dataset.taken === 'yes');
        submit.hidden = !blob && !savedID;
        $('button[data-action=close]', form).hidden = !!savedID && !blob;
        submit.disabled = busy || recording || (!savedID && !field.value.trim());
        submit.textContent = busy && !deleting ? '正在保存…' : blob ? '保存录音并转写' : '完成';
        $('.take-recovery', form).hidden = !blob || busy;
        if (!recording && !busy) toggle.textContent = savedID ? '重新录音' : '开始录音';
      }
      function takeData() {
        return {scope, student: field.value.trim(), blob, name: filename, savedID, version: baseVersion,
          interruption, ...(localID ? {id: localID} : {})};
      }
      function preview() {
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(blob);
        $('#answer-preview').innerHTML = player(url, '试听学生作答');
        const link = $('#download-take');
        link.href = url;
        link.download = filename;
      }
      ctx.showUploadedTranscript = () => {
        if (!savedID || recording || blob) return;
        controls();
        const item = data.questions.find(item => item.id === q.id)?.answers.find(item => item.id === savedID);
        const box = $('#answer-transcription', dialog);
        if (!box || !item) return;
        box.hidden = false;
        $('p', box).textContent = item.transcript || (item.transcript_status === 'failed'
          ? item.transcript_error || '转写未完成，原声已保存。' : '正在转写…');
      };
      async function sendAudio() {
        if (busy || !blob || !field.value.trim()) return;
        busy = true;
        ctx.busy = true;
        field.dataset.taken = 'yes';
        controls();
        status.textContent = '正在保存学生原声…';
        $('#editor-error').hidden = true;
        try { localID = await audioTake('save', takeData()); } catch { /* Keep the audio in memory if browser storage is full. */ }
        const payload = new FormData();
        payload.set('student', field.value.trim());
        payload.set('audio', blob, filename);
        if (savedID) payload.set('version', baseVersion);
        try {
          const result = await api(
            savedID ? 'api/answers/' + savedID + '/recording' : 'api/questions/' + q.id + '/answers',
            {method: savedID ? 'PUT' : 'POST', body: payload},
          );
          savedID = Number(result.id);
          blob = null;
          if (localID) {
            try { await audioTake('remove', localID); } catch { /* Retry of these same bytes is idempotent. */ }
            localID = null;
          }
          ctx.dirty = false;
          markRecording(false);
          setSelection(q.id, savedID);
          selectAfterSync = {question: String(q.id), answer: String(savedID)};
          storePosition({
            section: 'browse',
            category: q.category || '',
            question_id: q.id,
            answer_id: savedID,
            student: '',
          });
          const synced = await refresh();
          baseVersion = result.recording_version || data.questions.find(item => item.id === q.id)?.answers.find(item => item.id === savedID)?.recording_version || '';
          status.textContent = (interruption ? interruption + '，已保留收到的部分。' : '') +
            (synced ? '原声已保存，可以试听。' : '原声已保存，稍后刷新即可查看转写。');
          ctx.showUploadedTranscript();
        } catch (error) {
          ctx.dirty = true;
          status.textContent = localID ? '尚未收到保存回执。录音已暂存在本浏览器，可试听并重试。' : '尚未收到保存回执。请重试或先保留音频文件，再离开本页。';
          setError(error);
        } finally {
          busy = false;
          ctx.busy = false;
          controls();
        }
      }
      async function receive(value, name, reason = '') {
        if (value.size > 32 * 1024 * 1024) return setError('单份录音最大 32 MB。');
        blob = value;
        filename = name;
        interruption = reason;
        field.dataset.taken = field.value.trim() ? 'yes' : '';
        ctx.dirty = true;
        preview();
        $('#answer-transcription').hidden = true;
        if (field.value.trim()) return sendAudio();
        busy = true;
        controls();
        try { localID = await audioTake('save', takeData()); } catch {}
        if (editorState !== ctx) return;
        busy = false;
        controls();
        status.textContent = '填写学生姓名或代号后即可保存录音。';
        field.focus();
      }
      const cleanup = createRecorder({
        toggle,
        cancel,
        status,
        active: () => editorState === ctx,
        receive,
        onStarted: () => markRecording(true),
        onCancel: () => {
          markRecording(false);
          status.textContent = savedID ? '已取消本次重录，原录音已保留。' : '已取消本次录音，可以重新开始。';
          ctx.showUploadedTranscript();
        },
        onBusy: (on) => {
          recording = on;
          ctx.dirty = on || !!blob;
          if (on) {
            $('#editor-error').hidden = true;
            document.querySelectorAll('audio').forEach((p) => p.pause());
          }
          controls();
        },
        onError: (msg) => {
          status.textContent = msg;
          $('#editor-error').hidden = true;
          controls();
        },
      });
      ctx.flushDraft = () => !recording && !blob && spaceWriter?.pending() ? spaceWriter.flush() : null;
      ctx.autosaved = () => !recording && !busy && (!blob || !!localID) && !spaceWriter?.pending();
      ctx.cleanup = () => {
        cleanup();
        if (url) URL.revokeObjectURL(url);
      };
      field.addEventListener('input', () => {
        storePosition({student: field.value, section: 'upload', question_id: q.id}, 200);
        controls();
      });
      picker.addEventListener('change', () => {
        const file = picker.files[0];
        if (file) receive(file, file.name);
      });
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (blob) void sendAudio();
        else if (savedID) closeDialog(true);
      });
      removeSaved.addEventListener('click', async () => {
        if (!savedID || busy || recording || blob) return;
        deleting = busy = ctx.busy = true;
        controls();
        $('#editor-error').hidden = true;
        try {
          if (!await deleteStudentRecording(q.id, savedID, baseVersion, field.value.trim())) return;
          savedID = null;
          baseVersion = '';
          interruption = '';
          field.dataset.taken = '';
          picker.value = '';
          if (url) URL.revokeObjectURL(url);
          url = '';
          $('#answer-preview', form).replaceChildren();
          $('#answer-transcription', form).hidden = true;
          markRecording(false);
          ctx.dirty = false;
          storePosition({section: 'upload', question_id: q.id, answer_id: null, student: field.value.trim()});
          status.textContent = '录音已删除，可为这位学生重新录制。';
          await refresh();
        } catch (error) {
          setError(error);
          if (error.status === 409 || error.status === 404) await refresh();
        } finally {
          deleting = busy = ctx.busy = false;
          controls();
        }
      });
      $('#discard-take').addEventListener('click', async () => {
        if (busy || !blob || !confirm('放弃这段尚未保存的录音？')) return;
        if (localID) {
          try { await audioTake('remove', localID); } catch { return setError('暂存录音未能清除，请重试。'); }
        }
        blob = null;
        localID = null;
        interruption = '';
        field.dataset.taken = '';
        ctx.dirty = false;
        markRecording(false);
        if (url) URL.revokeObjectURL(url);
        url = '';
        $('#answer-preview').innerHTML = savedID ? player(deskPath + 'media/' + data.role + '/answer/' + savedID, '试听学生作答') : '';
        status.textContent = unavailable || '可以开始录音。';
        controls();
        ctx.showUploadedTranscript();
      });
      controls();
      audioTake('load', scope).then(take => {
        if (editorState !== ctx || !take?.blob) return;
        localID = take.id;
        field.value = take.student;
        field.dataset.taken = take.student ? 'yes' : '';
        savedID = take.savedID;
        baseVersion = take.version;
        blob = take.blob;
        filename = take.name;
        interruption = take.interruption || '';
        ctx.dirty = true;
        preview();
        status.textContent = '已找回这道题上次未确认保存的录音。可先试听，再点保存。';
      }).catch(() => {}).finally(() => {
        if (editorState !== ctx) return;
        restoring = false;
        controls();
      });
      if (!field.value) field.focus();
    },
  );
}
function openCheck() {
  const a = answer();
  if (!a || !permitted()) return;
  let version = a.transcript_version;
  showDialog(
    '核对作答转写',
    `<form><p class="note">${escape(a.student)}的原声</p>${player(a.audio_url, '核对作答原声')}<div id="transcript-conflict" class="record-box" hidden></div><label class="field">转写文本<textarea name="text" rows="8" required>${escape(a.transcript)}</textarea></label>${foot('保存并标为已核对')}</form>`,
    (dialog) => {
      const form = $('form', dialog);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const value = form.elements.text.value.trim();
        if (!value) {
          setError('请输入核对后的内容。');
          return;
        }
        submitForm(
          () => jsonPost('api/answers/' + a.id + '/transcript', {text: value, transcript_version: version}, 'PATCH'),
          '已保存核对结果',
          async () => {
            if (!(await refresh())) return setError('暂时无法取得最新转写。请检查连接后重试，当前草稿已保留。');
            const current = data.questions.flatMap((q) => q.answers).find((item) => same(item, a.id));
            if (!current) return setError('这份作答已被删除。可先复制草稿，再关闭窗口。');
            version = current.transcript_version;
            const notice = $('#transcript-conflict');
            notice.innerHTML = `<strong>最新保存的转写</strong><p class="plain-text">${escape(current.transcript)}</p>`;
            notice.hidden = false;
            setError('转写已在另一窗口修改。请对照最新转写和你的草稿，再决定是否保存。');
            notice.scrollIntoView({block: 'nearest'});
          },
        );
      });
    },
  );
}
function extension(mime) {
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg')) return 'mp3';
  return 'webm';
}
function openReview(mode) {
  const a = answer();
  let prior = myReview(a),
    draft = a?.draft;
  if (!a || data.role === 'admin') return;
  let version = prior?.version || a.review_version || '';
  storePosition({
    category: question().category || '',
    section: 'review',
    question_id: question().id,
    answer_id: a.id,
  });
  const voiceFirst = mode === 'voice';
  const textField = `<label class="field">文字点评<textarea name="text" rows="5" placeholder="写下对这份作答的点评">${escape(draft ? draft.text : prior?.text)}</textarea></label>`;
  const voiceField = `<div class="record-box"><b class="review-title">语音点评</b>
      <div class="action-row"><button type="button" class="button small" id="record-toggle">开始录音</button>
        <label class="file-button small">选择音频<input id="review-file" aria-label="选择点评音频" type="file" accept="${audioTypes}"></label>
      </div>
      <div class="note" id="rec-status" aria-live="polite"></div>
      <div id="rec-preview"></div>
      <div class="action-row" id="rec-actions" hidden><button type="button" class="button small" id="rec-transcribe">转成文字</button><button type="button" class="link-button" id="rec-remove">移除语音</button></div>
    </div>`;
  showDialog(
    voiceFirst ? '语音点评' : '文字点评',
    `<form id="review-form"><p class="note">${escape(a.student)} · ${escape(question().title || '学生作答')}</p>
    <div id="review-conflict" class="record-box" hidden></div>
    ${voiceFirst ? voiceField + textField : textField + voiceField}<p class="form-save" role="status" id="draft-state">${draft ? '草稿已恢复' : ''}</p>${foot('提交点评')}</form>`,
    (dialog, ctx) => {
      const form = $('form', dialog),
        input = form.elements.text,
        picker = $('#review-file'),
        toggle = $('#record-toggle'),
        preview = $('#rec-preview'),
        actions = $('#rec-actions'),
        info = $('#rec-status'),
        transButton = $('#rec-transcribe'),
        submit = $('button[type=submit]', form);
      let blob = null,
        filename = '',
        localURL = '',
        removePrior = false,
        recording = false;
      const unavailable = microphoneHint();
      const capable = !unavailable;
      let conflicts = false;
      const draftNote = $('#draft-state', dialog);
      const recordingFlag = 'desk.review-recording.' + storeKey + '.' + a.id;
      function setRecordingFlag(inProgress) {
        try {
          if (inProgress) localStorage.setItem(recordingFlag, '1');
          else localStorage.removeItem(recordingFlag);
        } catch {}
      }
      try {
        if(localStorage.getItem(recordingFlag)) draftNote.textContent =
          '上次录音未收到保存回执。请核对已恢复的草稿和音频，必要时重新录音。';
      } catch {}
      const writer = autosaver(
        async (patch, base) => {
          if (conflicts) throw new Error('另一窗口已经更新草稿，请先核对两个版本。');
          const body = new FormData();
          body.set('version', base);
          for (const [key, value] of Object.entries(patch)) {
            if (key === 'voice') {
              if (value) body.set('audio', value.blob, value.name);
              else body.set('remove_audio', '1');
            } else body.set(key, value);
          }
          const response = await api('api/answers/' + a.id + '/draft', {method: 'PUT', body});
          if (Object.hasOwn(patch,'voice')) setRecordingFlag(false);
          return response.draft || {text: '', version: '', audio_url: null};
        },
        draft?.version,
        (state, value) => {
          if (state === 'saved') draft = value;
          if (editorState !== ctx) return;
          draftNote.dataset.state = state;
          draftNote.textContent =
            state === 'saved'
              ? '草稿已保存'
              : state === 'pending'
                ? '正在保存草稿…'
                : '草稿未保存 · ' + value.message;
          if (state === 'error' && value.status === 409) {
            conflicts = true;
            draftNote.textContent = '其他窗口已修改草稿。请复制当前文字，关闭后重新打开核对。';
          }
        },
      );
      ctx.flushDraft = () => (!recording && writer.pending() ? writer.flush() : null);
      ctx.autosaved = () => !recording && !writer.pending();
      input.addEventListener('input', () => writer.queue({text: input.value}, 80));
      function currentURL() {
        return localURL || (!removePrior && (draft ? draft.audio_url : prior?.audio_url)) || '';
      }
      function updateAudio() {
        const url = currentURL();
        preview.innerHTML = player(url, '试听我的语音点评');
        actions.hidden = !url;
        $('#rec-remove').textContent = '移除语音';
        toggle.disabled = !capable;
        toggle.textContent = url ? '重新录音' : '开始录音';
        toggle.classList.remove('record-on');
        picker.disabled = false;
        submit.disabled = false;
        info.textContent = url
          ? '可以直接提交语音，也可以先转成文字。'
          : capable
            ? '录音结束后可以试听。'
            : unavailable;
      }
      function setBlob(value, name) {
        if (localURL) URL.revokeObjectURL(localURL);
        blob = value;
        filename = name;
        localURL = value ? URL.createObjectURL(value) : '';
        ctx.dirty = true;
        writer.queue({text: input.value, voice: value ? {blob: value, name} : null}, 0);
        updateAudio();
      }
      const stopRecorder = createRecorder({
        toggle,
        status: info,
        name: '语音点评',
        onStarted: () => setRecordingFlag(true),
        active: () => editorState === ctx,
        receive: setBlob,
        onError: setError,
        onBusy: (on) => {
          recording = on;
          if (on) {
            ctx.dirty = true;
            all('audio').forEach((p) => p.pause());
            preview.replaceChildren();
            actions.hidden = true;
            picker.disabled = true;
            submit.disabled = true;
            $('#editor-error').hidden = true;
          } else updateAudio();
        },
      });
      ctx.cleanup = () => {
        stopRecorder();
        if (localURL) URL.revokeObjectURL(localURL);
      };
      updateAudio();
      (voiceFirst ? (capable ? toggle : picker) : input).focus();
      picker.addEventListener('change', () => {
        const file = picker.files[0];
        if (!file) return;
        if (file.size > 32 * 1024 * 1024) {
          setError('单份音频最大支持 32 MB。');
          return;
        }
        setBlob(file, file.name);
        $('#editor-error').hidden = true;
      });
      $('#rec-remove').addEventListener('click', () => {
        removePrior = true;
        picker.value = '';
        setBlob(null, '');
      });
      transButton.addEventListener('click', async () => {
        if (ctx.busy || !currentURL()) return;
        const existingText = input.value.trim();
        setBusy(true);
        $('#editor-error').hidden = true;
        info.textContent = '正在转写语音点评…';
        try {
          const audioForm = new FormData();
          if (blob) audioForm.append('audio', blob, filename);
          else {
            const response = await fetch(currentURL(), {credentials: 'same-origin'});
            if (!response.ok) throw new Error('无法读取已提交的语音。');
            const saved = await response.blob();
            audioForm.append('audio', saved, '语音点评.' + extension(saved.type));
          }
          const result = await api('api/transcribe', {method: 'POST', body: audioForm});
          if (!result.text?.trim()) throw new Error('未识别到清晰语音。');
          const transcript = result.text.trim();
          const containsTranscript = `\n${existingText}\n`.includes(`\n${transcript}\n`);
          if (!containsTranscript) {
            input.value = existingText ? existingText + '\n' + transcript : transcript;
            writer.queue({text: input.value}, 0);
            ctx.dirty = true;
          }
          info.textContent = '语音已转写，提交前可以编辑文字。';
        } catch (error) {
          setError(error);
          info.textContent = '仍可试听或直接提交语音。';
        } finally {
          setBusy(false);
        }
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (recording) return;
        const text = input.value.trim();
        if (!text && !currentURL()) {
          setError('请先填写文字或录入语音点评。');
          return;
        }
        submitForm(
          async () => {
            if (!draft && !writer.pending()) writer.queue({text: input.value}, 0);
            await writer.flush();
            const payload = new FormData();
            payload.set('version', version);
            payload.set('use_draft', '1');
            payload.set('draft_version', writer.version());
            const result = await api('api/answers/' + a.id + '/review', {method: 'POST', body: payload});
            setRecordingFlag(false);
            storePosition({
              section: 'browse',
              category: question().category || '',
              question_id: question().id,
              answer_id: a.id,
            });
            return result;
          },
          '你的点评已提交',
          async () => {
            if (!(await refresh())) {
              setError('点评已变动，暂时无法读取最新内容。请检查连接后重试。');
              return;
            }
            const current = data.questions.flatMap((q) => q.answers).find((item) => same(item, a.id));
            if (!current) {
              setError('这份作答已被删除。可先复制草稿，再关闭窗口。');
              return;
            }
            const updated = myReview(current);
            if (input.value.trim() === (prior?.text || '')) input.value = updated?.text || '';
            prior = updated;
            version = updated?.version || current.review_version || '';
            updateAudio();
            const notice = $('#review-conflict');
            notice.innerHTML = updated
              ? `<strong>最新已提交的点评</strong>${updated.text ? `<p class="plain-text">${escape(updated.text)}</p>` : ''}${player(updated.audio_url, '最新已提交的语音点评')}`
              : '此前的点评已被删除，再次提交将创建一份新点评。';
            notice.hidden = false;
            setError('点评有变动。请核对最新状态和当前草稿，再决定是否提交。');
            notice.scrollIntoView({block: 'nearest'});
          },
        );
      });
    },
  );
}
document.addEventListener(
  'play',
  (event) => {
    if (!(event.target instanceof HTMLMediaElement)) return;
    for (const other of all('audio')) if (other !== event.target && !other.paused) other.pause();
  },
  true,
);
document.addEventListener('error', (event) => {
  const audio = event.target;
  if (!(audio instanceof HTMLAudioElement) || !audio.isConnected || audio.nextElementSibling?.classList.contains('audio-error')) return;
  const message = document.createElement('p');
  message.className = 'audio-error';
  message.setAttribute('role', 'status');
  const localFile = audio.src.startsWith('blob:');
  message.textContent = localFile ? '录音无法播放，请重新录制或选择其他音频。' : '录音暂时无法播放。';
  if (!localFile) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'link-button';
    retry.textContent = '重新加载录音';
    retry.addEventListener('click', () => audio.load());
    message.append(retry);
  }
  audio.after(message);
}, true);
document.addEventListener('loadedmetadata', (event) => {
  const audio = event.target;
  if (audio instanceof HTMLAudioElement && audio.nextElementSibling?.classList.contains('audio-error'))
    audio.nextElementSibling.remove();
}, true);
function startPress(event) {
  if (event.target instanceof Element && event.target.closest('#workspace button, #workspace summary'))
    pressedControl = event.target;
}
function endPress() {
  pressedControl = null;
}
document.addEventListener('pointerdown', startPress, true);
document.addEventListener('pointerup', endPress, true);
document.addEventListener('pointercancel', endPress, true);
document.addEventListener('keydown', (event) => { if (event.key === ' ') startPress(event); }, true);
document.addEventListener('keyup', (event) => { if (event.key === ' ') endPress(); }, true);
window.addEventListener('blur', endPress);
document.addEventListener('input', (event) => {
  if (event.target.matches('#expert-work input[type=search]')) {
    questionFilter = event.target.value;
    alignSelection(data.questions);
    renderDetail();
  }
});
function resumeExpert() {
  const space = expertSpace;
  if (data.role === 'uploader' && space.section === 'question' && space.question_body) {
    activeCategory = space.question_category || space.category || categories[0];
    render();
    openImport();
    return;
  }
  const last = data.questions.find((q) => q.id === Number(space.question_id));
  if (data.role === 'uploader' && space.section === 'upload' && last) {
    activeCategory = categoryOf(last);
    questionFilter = '';
    setSelection(last.id, space.answer_id);
    render();
    openUpload();
    return;
  }
  const point = resumePoint({...data, workspace: space});
  if (!point) return;
  questionFilter = '';
  activeCategory = categoryOf(point.q);
  setSelection(point.q.id, point.a.id);
  render();
  $('#expert-selected-answer')?.scrollIntoView({block: 'center'});
  openReview('text');
}
document.addEventListener('click', async (event) => {
  const btn = event.target.closest('button');
  if (!btn || btn.disabled) return;
  if (btn.dataset.exp) {
    const action = btn.dataset.exp;
    const index = $('#expert-work .rk-index');
    if (action === 'entry') return openImport();
    if (action === 'index') {
      const expanded = index.classList.toggle('rk-index-open');
      btn.setAttribute('aria-expanded',String(expanded));
      if (expanded) index.querySelector('input[type=search]').focus({preventScroll:true});
      return;
    }
    if (action === 'more-records') {
      const results=index.querySelector('.rk-results');
      results.dataset.limit=String(results.querySelectorAll('.rk-index-row').length+40);
      renderDetail();
      return;
    }
    if (action === 'resume') {
      resumeExpert();
      return;
    }
    if (action === 'entry-draft') {
      activeCategory = expertSpace.question_category || expertSpace.category || categories[0];
      render();
      openImport();
      return;
    }
    if (action === 'category') {
      activeCategory = btn.dataset.category;
      questionFilter = '';
      const q = data.questions.find(q => matchesRecord(q,activeCategory,''));
      setSelection(q?.id, q?.answers[0]?.id);
      render();
      storePosition({
        section: 'browse',
        category: categories.includes(activeCategory) ? activeCategory : '',
        question_id: q?.id || null,
        answer_id: null,
      });
      return;
    }
    const q = data.questions.find((q) => q.id === Number(btn.dataset.q));
    if (!q) return;
    if (action === 'open-editorial') {
      document.dispatchEvent(new CustomEvent('desk:open-question',{detail:{id:q.id}}));
      return;
    }
    if (action === 'question') {
      setSelection(q.id,q.answers[0]?.id);
      storePosition({section:'browse',category:categoryOf(q),question_id:q.id,answer_id:q.answers[0]?.id || null});
      index.classList.remove('rk-index-open');
      index.querySelector('.rk-mobile-index').setAttribute('aria-expanded','false');
      render();
      return;
    }
    if (action === 'answer') {
      setSelection(q.id, btn.dataset.a);
      storePosition({
        section: 'review',
        category: q.category || '',
        question_id: q.id,
        answer_id: Number(answerId),
      });
      render();
      return;
    }
    if (action === 'upload') {
      setSelection(q.id);
      render();
      openUpload();
      return;
    }
    if (action === 'remove') {
      setSelection(q.id);
      await removeQuestion(btn);
      return;
    }
    if (action === 'classify' && permitted()) {
      let info;
      try { info=await api('api/editorial/questions/'+q.id); }
      catch(err) { toast(err.message); return; }
      if (editorState || question()?.id!==q.id) return;
      showDialog(
        '归入题型',
        `<form><label class="field">题型<select name="category">${categories.map((c) => `<option ${c === q.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label class="field" hidden data-book-field>二级题本<select name="topic"></select></label>${foot('保存题型')}</form>`,
        (dialog) => {
          const categoryField=$('[name=category]',dialog), bookField=$('[name=topic]',dialog);
          const showBooks=()=>{
            const show=Boolean(info.book && categoryField.value!==q.category);
            $('[data-book-field]',dialog).hidden=!show;
            bookField.required=show;
            if(show) bookField.innerHTML='<option value="">选择二级题本</option>'+Object.entries(info.topics[categoryField.value]||{}).map(([key,name])=>
              `<option value="${escape(key)}">${escape(name)}</option>`).join('');
          };
          categoryField.addEventListener('change',showBooks);showBooks();
          $('form', dialog).onsubmit = (e) => {
            e.preventDefault();
            const c = e.target.elements.category.value;
            submitForm(async () => {
              await jsonPost('api/questions/' + q.id + '/category', {category:c,topic:bookField.value,version:q.delete_version}, 'PATCH');
              activeCategory = c;
              questionFilter = '';
              setSelection(q.id, same(q, questionId) ? answerId : '');
              storePosition({category: c, section: 'browse', question_id: q.id, answer_id: null});
            }, '已更新题型');
          };
        },
      );
      return;
    }
  }
  switch (btn.dataset.action) {
    case 'close':
      closeDialog();
      break;
    case 'refresh':
      await refresh();
      break;
    case 'check':
      openCheck();
      break;
    case 'review':
      openReview(btn.dataset.reviewMode);
      break;
    case 'remove-review':
      removeReview(btn.dataset.part);
      break;
    case 'remove-recording': {
      const q = question(), a = answer();
      if (!q || !a || btn.dataset.recordingId !== String(a.id)) break;
      btn.disabled = true;
      try {
        if (await deleteStudentRecording(q.id, a.id, btn.dataset.recordingVersion, a.student)) {
          storePosition({section: 'browse', category: q.category || '', question_id: q.id, answer_id: null, student: ''});
          toast('录音已删除');
          await refresh();
        }
      } catch (error) {
        toast(error.message);
        if (error.status === 409 || error.status === 404) await refresh();
      } finally {
        btn.disabled = false;
      }
      break;
    }
    case 'retry':
      {
        const current = answer();
        if (!current) return;
        btn.disabled = true;
        try {
          await api('api/answers/' + current.id + '/retry', {method: 'POST'});
          await refresh();
          toast('已重新安排转写');
        } catch (error) {
          toast(error.message);
        } finally {
          btn.disabled = false;
        }
      }
      break;
  }
});
$('#editor').addEventListener('cancel', (event) => {
  event.preventDefault();
  closeDialog();
});
document.addEventListener('desk:add-question', openImport);
document.addEventListener('desk:record-question', event => {
  const q=data.questions.find(x=>x.id===Number(event.detail?.id));
  if (!q || editorState) return;
  activeCategory='all';
  questionFilter='';
  setSelection(q.id,q.answers[0]?.id);
  render();
  if (!event.detail?.manage && permitted()) openUpload();
});
document.addEventListener('change',event=>{
  if (!event.target.matches('#expert-work [data-record-answer]')) return;
  const q=data.questions.find(x=>x.id===Number(event.target.dataset.q));
  const aid=Number(event.target.value);
  if (!q?.answers.some(x=>x.id===aid)) return;
  setSelection(q.id,aid);
  storePosition({section:'browse',category:categoryOf(q),question_id:q.id,answer_id:aid});
  render();
});
window.addEventListener('offline', () => { if (data.role) $('#sync-status').hidden = false; });
window.addEventListener('online', () => refresh());
window.addEventListener('pagehide', () => questionDeleteCheck?.abort());
window.addEventListener('beforeunload', (event) => {
  if ((editorState?.dirty && !editorState.autosaved?.()) || editorState?.busy) {
    event.preventDefault();
    event.returnValue = '';
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !loadActive) refresh({background: true});
});
setInterval(() => {
  if (!document.hidden && data.role && !loadActive) refresh({background: true});
}, pollInterval);
refresh();
