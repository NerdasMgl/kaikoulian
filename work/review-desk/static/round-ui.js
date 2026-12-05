import {createRoundEditor, matchesRubricCategory} from './round-editor.js';

const roles = {uploader: '专家一', reviewer: '专家二', admin: '管理员'};
const stages = {draft: '修改细则', testing: '验证与确认', published: '三方已通过'};

export function createRoundView(screen, {context, visible, esc, originalCard, modelOutput, rubricText}) {
  let index, detail, active, edit, creating = false, working = false, sequence = 0;
  let title = '', note = '', testId = '', staleDraft = '', formTouched = false;
  const sourceIds = new Set();
  let startAttempt = null;
  const api = path => context().api(path);
  const role = () => context().data.role;
  const $ = selector => screen.querySelector(selector);
  const dirty = () => Boolean(edit?.dirty || formTouched);
  const clearForm = () => {
    edit = null; staleDraft = ''; title = ''; note = ''; testId = ''; formTouched = false; startAttempt = null; sourceIds.clear();
  };
  const option = (value, text, chosen) => `<option value="${esc(value)}" ${String(value) === String(chosen) ? 'selected' : ''}>${esc(text)}</option>`;
  const short = text => Array.from(String(text || '')).slice(0, 40).join('');
  const caseLabel = c => [c.category, c.student, short(c.question)].filter(Boolean).join(' · ');

  function error(message) {
    const node = $('#round-alert');
    if (node) {
      node.textContent = message;
      node.hidden = false;
      node.scrollIntoView({block:'nearest'});
    } else context().toast(message);
  }

  async function load() {
    const seq = ++sequence;
    screen.setAttribute('aria-busy','true');
    try {
      const list = await api('api/rounds');
      if (!visible() || seq !== sequence) return false;
      const selected = list.rounds.find(r => r.id === active) || list.rounds[0];
      const next = selected && !creating ? await api('api/rounds/' + selected.id) : null;
      if (!visible() || seq !== sequence) return false;
      active = selected?.id; index = list; detail = next;
      if (edit && (detail?.round.revision !== edit.revision || detail?.round.status !== 'draft')) {
        staleDraft = edit.body(); edit = null;
      }
      draw(); return true;
    } catch (e) {
      if (visible() && seq === sequence) error(e.message);
      return false;
    } finally {
      if (visible() && seq === sequence) screen.setAttribute('aria-busy','false');
    }
  }

  function startForm() {
    const choices = (index.source_options || []).map(s =>
      `<label class="rb-case"><input type="checkbox" name="source" value="${esc(s.answer_id)}"${sourceIds.has(s.answer_id) ? ' checked' : ''}><span>${esc(caseLabel(s))}</span></label>`).join('');
    return `<form id="round-start" class="rb-panel rb-form"><h2>从专家点评开始</h2>
      <p class="rb-meta">选一份两位专家都评过的作答，对照他们的点评修改细则。再用新作答检验 DeepSeek 的点评，三人都确认后，新细则才会生效。</p>
      ${choices ? `<fieldset><legend>已完成双评的作答</legend><div class="rb-cases">${choices}</div></fieldset>
      <label class="field">本轮名称（选填）<input type="text" name="title" value="${esc(title)}" maxlength="120" placeholder="例如：观点态度的举例论证"></label>
      <div><button type="submit" class="button primary" ${sourceIds.size ? '' : 'disabled'}>开始磨题</button></div>` :
      '<p class="round-empty">等待第一份双评。专家一上传题目和学生作答，两位专家分别提交点评后，即可在这里选取。</p>'}
      ${!choices ? '<div><button type="button" class="button small" data-rb-page="work">回到工作台</button></div>' : ''}
      </form>`;
  }

  function studentAnswer(sample) {
    let audio = '';
    if (sample.audio_url) {
      const url = new URL(sample.audio_url, location.href);
      if (url.origin === location.origin && ['http:', 'https:'].includes(url.protocol))
        audio = `<audio controls preload="none" class="round-audio" aria-label="学生作答原声" src="${esc(url.href)}"></audio>`;
    }
    return `<details class="rb-fold"><summary>查看学生作答</summary>${audio}
      <p>${esc(sample.transcript || '这份作答尚无文字转写。')}</p></details>`;
  }

  function sourceMarkup(s) {
    return `<details class="round-case" ${detail.sources.length === 1 ? 'open' : ''}><summary>${esc(caseLabel(s))}</summary><div class="round-case-body">
      <p class="round-question">${esc(s.question)}</p>
      ${studentAnswer(s)}
      <div class="rb-pair">${originalCard(s.originals || [], 'uploader')}${originalCard(s.originals || [], 'reviewer')}</div>
      ${(s.suggestions || []).map(item => `<div class="rb-feedback"><b>${esc(roles[item.role])}的修改建议</b><p>${esc(item.text)}</p></div>`).join('')}
    </div></details>`;
  }

  function testMarkup(t) {
    return `<details class="round-case" open><summary>${esc(caseLabel(t))}</summary><div class="round-case-body">
      <p class="round-question">${esc(t.question)}</p>
      ${studentAnswer(t)}
      <div class="rb-pair">${originalCard(t.originals || [], 'uploader')}${originalCard(t.originals || [], 'reviewer')}</div>
      <article class="rb-result-card output"><h3>DeepSeek 点评</h3>${modelOutput(t.output)}<small class="rb-meta">${esc(t.model)}</small></article>
    </div></details>`;
  }

  function testForm() {
    const {test_options: options = [], decisions = [], tests = []} = detail;
    if (detail.round.status !== 'testing' || decisions.length) return '';
    if (role() !== 'admin') return `<p class="rb-meta">${tests.length ? '管理员可继续测试其他新作答。' : '请两位专家独立点评新作答，再由管理员运行 DeepSeek。'}</p>`;
    const configured = index.model?.available;
    const eligible = options.filter(a => !tests.some(t => t.answer_id === a.answer_id));
    return `<form id="round-test" class="rb-form">
      ${eligible.length ? `<label class="field">验证用的新作答<select name="answer_id" required>${eligible.map(c => option(c.answer_id, caseLabel(c), testId)).join('')}</select></label>` :
      '<p class="round-empty">请专家一在定稿后添加一份新作答。转写完成、两位专家都提交盲评后，这里就可以选取。</p>'}
      ${!configured ? '<p class="error-line">工作台尚未连接 DeepSeek，请检查服务端配置后刷新。</p>' : ''}
      ${eligible.length ? `<div><button type="submit" class="button primary" ${configured ? '' : 'disabled'}>用 DeepSeek 测试</button></div>` : ''}
    </form>`;
  }

  function voteMarkup() {
    const {decisions = [], tests = [], round} = detail;
    const mine = decisions.find(d => d.role === role());
    const list = Object.entries(roles).map(([key, label]) => {
      const decision = decisions.find(d => d.role === key);
      return `<li><span>${label}</span><strong>${decision ? (decision.decision === 'approve' ? '确认可用' : '要求修改') : '待确认'}</strong>
        ${decision?.note ? `<p>${esc(decision.note)}</p>` : ''}</li>`;
    }).join('');
    const canVote = round.status === 'testing' && !mine;
    return `<section class="rb-panel rb-form"><h2>三方确认</h2>
      <ul class="round-votes">${list}</ul>
      ${round.status === 'published' ? `<p class="round-accepted">已发布为评分细则 V${esc(round.published_id)}。</p>` : ''}
      ${canVote ? `<form id="round-decide" class="rb-form">
        <label class="field">确认意见<textarea name="note" rows="2" placeholder="退回修改时，请写明需要调整的地方。">${esc(note)}</textarea></label>
        <div class="action-row"><button type="submit" class="button primary" value="approve" ${tests.length ? '' : 'disabled'}>确认可用</button>
        <button type="submit" class="button" value="revise">退回修改</button></div>
        ${tests.length ? '<p class="rb-meta">请核对以上验证结果。三人全部确认后，这版细则将自动生效。</p>' : '<p class="rb-meta">至少完成一份新作答的测试后，可以确认可用。</p>'}
      </form>` : ''}
    </section>`;
  }

  function previousMarkup() {
    const history = detail.history || [];
    if (!history.length) return '';
    return `<details class="rb-panel round-history"><summary>此前的修订与确认（${history.length}）</summary>
      ${history.map(h => `<details class="round-case"><summary>修订 ${esc(h.revision)} · ${esc(h.title)}</summary><div class="round-case-body">
        ${(h.decisions || []).map(d => `<p class="rb-content">${esc(roles[d.role])} · ${d.decision === 'approve' ? '确认可用' : '退回修改'}　${esc(d.note)}</p>`).join('')}
        ${(h.tests || []).map(testMarkup).join('')}
        <details class="rb-fold"><summary>当时的细则</summary>${rubricText(h.body)}</details>
      </div></details>`).join('')}
    </details>`;
  }

  function roundContent() {
    const {round, sources, tests = []} = detail;
    const draft = round.status === 'draft';
    const sourceGroup = `<section class="rb-panel rb-form"><h2>本轮参考的专家点评</h2>${sources.map(sourceMarkup).join('')}</section>`;
    const sections = [...round.body.matchAll(/^##[ \t]+([^\r\n]+)/gm)].map(match => match[1].trim());
    const missing = [...new Set(sources.map(s => s.category).filter(category => category && (
      round.body.includes('本版暂未提供' + category + '的评分细则。') ||
      (sections.length && !sections.some(section => matchesRubricCategory(section, category)))
    )))];
    const reminder = draft && !edit && missing.length ? `<p class="round-return">本轮参考的作答属于${esc(missing.join('、'))}，现行底稿尚未写明该题型的观察要点。可在「编辑细则」中补充。</p>` : '';
    const recover = staleDraft ? `<details class="round-case" open><summary>他人已更新细则 · 你的未保存内容</summary><div class="round-case-body"><p class="rb-meta">可从这里复制自己的修改，再合并到最新细则中。</p><textarea rows="6" aria-label="我的未保存细则" readonly>${esc(staleDraft)}</textarea></div></details>` : '';
    const text = `<section class="rb-panel rb-form"><div class="rb-head small"><h2>${draft ? '候选细则' : '本轮定稿'}</h2>
      ${draft && !edit ? '<button type="button" class="button small" data-round="edit">编辑细则</button>' : ''}</div>
      ${recover}${reminder}
      ${edit ? `<form id="round-edit" class="rb-form">${edit.markup()}</form>` :
      `<div class="round-rubric">${rubricText(round.body, sources[0]?.category)}</div>
        ${draft ? '<div><button type="button" class="button primary" data-round="freeze">定稿并开始验证</button></div>' : ''}`}
    </section>`;
    let main = draft ? sourceGroup + text : `<section class="rb-panel rb-form"><h2>新作答验证</h2>${testForm()}${tests.map(testMarkup).join('')}</section>` + voteMarkup() +
      `<details class="rb-panel round-history"><summary>查看本轮细则与参考点评</summary><div class="round-stack">${text}${sourceGroup}</div></details>`;
    const returned = (detail.history || []).flatMap(h => (h.decisions || []).filter(d => d.decision === 'revise').map(d => ({...d, revision:h.revision}))).sort((a, b) => b.revision - a.revision)[0];
    if (draft && returned) main = `<div class="round-return"><b>${esc(roles[returned.role])}退回了修订 ${esc(returned.revision)}</b><p>${esc(returned.note)}</p></div>` + main;
    return `<section aria-label="本轮状态" class="round-stamp"><h2>${esc(round.title)}</h2><p>基于 V${esc(round.base_id)}<span>·</span>修订 ${esc(round.revision)}<span>·</span><strong>${esc(stages[round.status])}</strong></p></section>
      ${main}${previousMarkup()}`;
  }

  function draw() {
    if (!visible() || !index) return;
    const listing = index.rounds || [];
    const starting = creating || !detail;
    const choose = listing.length ? `<div class="round-picker"><label class="field">选择轮次<select data-round-select>
      ${creating ? '<option selected value="">新开一轮</option>' : ''}
      ${listing.map(r => option(r.id, r.title + ' · ' + stages[r.status], creating ? '' : active)).join('')}</select></label>
      ${!starting ? '<button type="button" class="button small" data-rb-page="editorial">去逐题磨题</button>' : ''}</div>` : '';
    screen.innerHTML = `<div class="rb-head"><h1>旧版教研记录</h1><button class="button small" type="button" data-round="refresh">刷新</button></div>
      <p id="round-alert" class="error-line" role="alert" hidden></p>${choose}
      <div class="round-stack">${starting ? '<p class="round-empty">旧版还没有按题型保存的教研记录。每道题的新旧细则可在磨题室里查看。</p><div><button type="button" class="button small" data-rb-page="editorial">去逐题磨题</button></div>' : roundContent()}</div>`;
  }

  async function change(path, payload, method, success) {
    if (working) return;
    working = true; ++sequence;
    const controls = [...screen.querySelectorAll('button, input, select, textarea')].filter(el => !el.disabled);
    controls.forEach(el => { el.disabled = true; });
    screen.setAttribute('aria-busy','true');
    if ($('#round-alert')) $('#round-alert').hidden = true;
    const run = $('#round-test button[type=submit]');
    if (path.endsWith('/test') && run) run.textContent = 'DeepSeek 正在点评…';
    try {
      const saved = await context().jsonPost(path, payload, method);
      active = saved.id; creating = false; clearForm();
      context().toast(success);
      await load();
    } catch (e) {
      if (e.status === 409 && edit) {
        // Fetch the newest candidate without overwriting an unsaved personal edit.
        await load();
      }
      error(e.message);
    } finally {
      working = false;
      controls.forEach(el => { if (el.isConnected) el.disabled = false; });
      if (run?.isConnected) run.textContent = '用 DeepSeek 测试';
      screen.setAttribute('aria-busy','false');
    }
  }

  screen.addEventListener('click', event => {
    const button = event.target.closest('[data-round]');
    if (!visible() || working || !button) return;
    switch (button.dataset.round) {
      case 'refresh': return load();
      case 'new':
        if (dirty() && !confirm('放弃未保存的内容并新开一轮吗？')) return;
        clearForm(); creating = true; draw(); return;
      case 'edit':
        edit = createRoundEditor(detail.round, detail.sources[0]?.category, esc); draw();
        $('#round-edit [name=section]')?.focus(); return;
      case 'toggle-full':
        edit.toggleFull(); $('#round-edit').innerHTML = edit.markup(); return;
      case 'close-editor':
        if (edit?.dirty && !confirm('放弃未保存的细则修改吗？')) return;
        edit = null; draw(); return;
      case 'add-item': return edit.add($('#round-edit'));
      case 'remove-item':
        if (!edit.remove(button.closest('[data-observation]'), $('#round-edit'))) context().toast('每张表至少保留一个观察项。');
        return;
      case 'freeze':
        if (!confirm('定稿后，将用新上传的学生作答验证这版细则。确认开始验证吗？')) return;
        return change('api/rounds/' + active + '/freeze', {revision:detail.round.revision}, 'POST', '细则已定稿，可以添加验证用的新作答');
    }
  });

  screen.addEventListener('input', event => {
    if (!visible() || working) return;
    const el = event.target;
    if (el.form?.id === 'round-start' && el.name === 'title') { title = el.value; creating = true; formTouched = true; }
    if (el.form?.id === 'round-decide' && el.name === 'note') { note = el.value; formTouched = true; }
    if (el.form?.id === 'round-edit' && edit) edit.input(el, el.form);
  });

  screen.addEventListener('change', event => {
    if (!visible() || working) return;
    const el = event.target;
    if (el.matches('[data-round-select]')) {
      if (dirty() && !confirm('切换轮次会放弃未保存的内容，确定切换吗？')) { el.value = creating ? '' : active; return; }
      clearForm(); creating = false; active = Number(el.value); return load();
    }
    if (el.name === 'source') {
      if (el.checked && sourceIds.size >= 100) {
        el.checked = false; return context().toast('每轮最多选择 100 份作答。');
      }
      if (el.checked) sourceIds.add(Number(el.value)); else sourceIds.delete(Number(el.value));
      creating = true; formTouched = Boolean(sourceIds.size || title.trim());
      $('#round-start button[type=submit]').disabled = !sourceIds.size;
    }
    if (el.name === 'section' && edit) { edit.select(el.value); $('#round-edit').innerHTML = edit.markup(); }
    if (el.name === 'answer_id' && el.form?.id === 'round-test') testId = el.value;
  });

  screen.addEventListener('submit', event => {
    if (!visible() || working) return;
    event.preventDefault();
    const form = event.target;
    if (form.id === 'round-start') {
      const payload = {source_ids:[...sourceIds].sort((a,b) => a - b), base_id:index.current_id, ...(title.trim() ? {title:title.trim()} : {})};
      const signature = JSON.stringify(payload);
      if (startAttempt?.signature !== signature) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        const key = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        startAttempt = {signature, key};
      }
      return change('api/rounds', {...payload, operation_id:startAttempt.key}, 'POST', '已开始本轮磨题');
    }
    const path = 'api/rounds/' + active;
    const revision = detail.round.revision;
    if (form.id === 'round-edit' && edit)
      return change(path, {revision:edit.revision, title:edit.title.trim(), body:edit.body().trim()}, 'PATCH', '细则修改已保存');
    if (form.id === 'round-test')
      return change(path + '/test', {revision, answer_id:Number(form.elements.answer_id.value)}, 'POST', '新作答测试已完成');
    if (form.id === 'round-decide') {
      const decision = event.submitter?.value;
      if (!['approve', 'revise'].includes(decision)) return;
      if (decision === 'revise' && !note.trim()) { form.elements.note.focus(); return error('请写明需要修改的地方。'); }
      if (!confirm(decision === 'approve' ? '确认这一版细则可用？' : '退回后将重新修改、验证和确认，是否继续？')) return;
      return change(path + '/decide', {revision, decision, note:note.trim(), evidence_count:detail.tests.length}, 'POST', decision === 'approve' ? '已记录你的确认' : '已退回修改');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (visible() && !document.hidden && !working && !dirty()) load();
  });
  return {
    open() {
      creating = false;
      screen.innerHTML = '<div class="rb-head"><h1>旧版教研记录</h1><button type="button" class="button small" data-round="refresh">重新加载</button></div><p role="status">正在读取…</p><p id="round-alert" class="error-line" role="alert" hidden></p>';
      return load();
    },
    leave() { ++sequence; clearForm(); },
    load, dirty, busy: () => working,
  };
}
