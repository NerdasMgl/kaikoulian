// Staff feedback inbox and the original recording, transcript and critique behind each comment.
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[char]);

const timestamp = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false,
});
function localTime(value) {
  const date = new Date(String(value).replace(' ', 'T') + 'Z');
  return Number.isNaN(date.getTime()) ? '' : timestamp.format(date);
}

const labels = {
  estimate:'预估分数', estimatedScore:'预估分数', score:'预估分数', summary:'总体点评', range:'分数区间',
  criteria:'逐项点评', strengths:'答得好的地方', improvements:'改进建议', weaknesses:'待改进的地方',
  quote:'作答原话', advice:'建议', evidence:'判断依据', level:'表现', id:'条目', label:'名称',
  reason:'理由', criteriaId:'细则项', criterionId:'细则项', model:'点评模型', nextStep:'下次练习',
  rationale:'判断理由', actions:'下次行动', gaps:'有待改进', nextPracticeGoal:'下次练习目标',
  questionId:'题目', rubricVersion:'细则版本', provider:'点评服务', comparison:'与上次比较',
  previousPracticeId:'上一次练习', scoreChange:'分数变化', title:'标题', levels:'各档表现',
  nextPracticeCriterionId:'下次重点维度',
};

export function reportMarkup(value) {
  if (Array.isArray(value)) return '<ul>' + value.map(v => '<li>' + reportMarkup(v) + '</li>').join('') + '</ul>';
  if (value && typeof value === 'object') {
    return '<dl>' + Object.entries(value).map(([key, item]) =>
      '<dt>' + escape(labels[key] || key) + '</dt><dd>' + reportMarkup(item) + '</dd>').join('') + '</dl>';
  }
  return '<span class="rb-content">' + escape(value) + '</span>';
}

function makeDialog(root, title, content) {
  const dialog = document.createElement('dialog');
  dialog.className = 'fb-sheet';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<header class="fb-sheet-head"><h2>${escape(title)}</h2>
    <button type="button" class="fb-close" aria-label="关闭">×</button></header>${content}`;
  root.append(dialog);
  dialog.querySelector('.fb-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  dialog.showModal();
  return dialog;
}

function invite(api, root, currentKind) {
  const panel = makeDialog(root, '邀请考生提意见', `<div class="fb-sheet-body fb-invite">
    <form data-fb-find><label class="fb-field">查找已同步的练习
      <span class="fb-search"><input type="search" maxlength="160" data-search placeholder="题目名或练习编号"><button type="submit">查找</button></span></label></form>
    <label class="fb-field">练习记录<select data-practice aria-label="选择考生的练习"></select></label>
    <button type="button" class="fb-textbtn" data-more hidden>更早的练习 ↓</button>
    <fieldset class="fb-pick-kind"><legend>想听考生说什么？</legend>
      <label><input type="radio" name="entry-kind" value="review">这次点评是否到位</label>
      <label><input type="radio" name="entry-kind" value="feature">App 功能建议</label></fieldset>
    <p class="fb-help">链接 24 小时有效，供本次选中的考生提交一次。</p>
    <div class="fb-submit"><button type="button" class="fb-primary" data-issue disabled>生成专属链接</button></div>
    <div class="fb-generated" data-result hidden><label class="fb-field">考生专属链接<input readonly data-url></label>
      <button type="button" class="fb-textbtn" data-copy>复制链接</button></div>
    <p class="fb-live" data-notice role="status"></p></div>`);
  const field = key => panel.querySelector('[data-' + key + ']');
  panel.querySelector('input[value="' + currentKind + '"]').checked = true;
  const purpose = () => panel.querySelector('input[name=entry-kind]:checked').value;
  let before = null, term = '', requestId = 0, fetching = false, issuing = false;

  function refresh() {
    const choice = field('practice').selectedOptions[0];
    const waiting = choice && choice.dataset.reviewed !== '1' && purpose() === 'review';
    field('issue').disabled = fetching || issuing || !choice || waiting || field('search').value.trim() !== term;
    field('more').hidden = !before;
    if (waiting && !fetching) field('notice').textContent = '这次练习还未生成点评，可以先收集功能建议。';
  }
  function resetLink() {
    field('result').hidden = true; field('url').value = ''; field('notice').textContent = '';
  }
  async function search(append = false) {
    const id = ++requestId;
    resetLink(); fetching = true;
    if (!append) {
      before = null; term = field('search').value.trim(); field('practice').replaceChildren();
    }
    const params = new URLSearchParams({search:term});
    if (append && before) params.set('before', before);
    field('notice').textContent = '正在查找练习…'; refresh();
    try {
      const page = await api('api/feedback/practices?' + params);
      if (id !== requestId || !panel.isConnected) return;
      for (const p of page.items) {
        const opt = new Option(`${p.title} · ${localTime(p.created_at)} · ${p.attempt_id}`, p.id);
        opt.dataset.reviewed = p.reviewed ? '1' : '0'; field('practice').add(opt);
      }
      before = page.next_before;
      field('notice').textContent = field('practice').length ? '' : '没有找到练习，请更换题目名或练习编号。';
    } catch (e) { if (id === requestId) field('notice').textContent = e.message; }
    finally { if (id === requestId) { fetching = false; refresh(); } }
  }
  field('fb-find').onsubmit = event => { event.preventDefault(); search(); };
  field('more').onclick = () => search(true);
  field('search').oninput = () => { resetLink(); refresh(); };
  panel.addEventListener('change', () => { resetLink(); refresh(); });
  field('issue').onclick = async () => {
    if (field('issue').disabled) return;
    const id = field('practice').value, kind = purpose(), selection = requestId;
    issuing = true; resetLink(); refresh(); field('notice').textContent = '正在生成…';
    try {
      const result = await api('api/feedback/practices/' + id + '/entry', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({kind}),
      });
      if (!panel.isConnected || field('practice').value !== id || kind !== purpose() ||
          term !== field('search').value.trim() || selection !== requestId) return;
      field('url').value = result.url; field('result').hidden = false;
      field('notice').textContent = '请把链接单独发给这位考生。';
    } catch (e) { field('notice').textContent = e.message; }
    finally { issuing = false; refresh(); }
  };
  field('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(field('url').value);
      field('notice').textContent = '链接已复制。';
    } catch {
      field('url').focus(); field('url').select();
      field('notice').textContent = '已选中链接，可以手动复制。';
    }
  };
  search();
}

function critique(value) {
  if (!value || typeof value !== 'object' || !Number.isFinite(value.score)) return reportMarkup(value);
  const sections = [['strengths','答得好'], ['weaknesses','待改进'], ['actions','下次怎么做']];
  const details = sections.map(([key, name]) => Array.isArray(value[key]) && value[key].length
    ? `<section><h4>${name}</h4>${reportMarkup(value[key])}</section>` : '').join('');
  return `<div class="fb-score"><span>预估分</span><strong>${escape(value.score)}</strong></div>
    <p class="fb-text">${escape(value.rationale || value.summary)}</p>${details}
    <details class="fb-raw"><summary>完整点评记录</summary>${reportMarkup(value)}</details>`;
}

function showRecord(root, api, item) {
  const panel = makeDialog(root, '反馈原文', `<div class="fb-sheet-body"><div class="fb-proof-meta"><time>${escape(localTime(item.created_at))}</time>
    <span>设备 ${escape(item.device_alias)}</span></div><blockquote>${escape(item.text)}</blockquote>
    <p class="fb-proof-class">${escape([item.feature, item.topic].filter(Boolean).join(' · '))}</p>
    <div data-evidence></div></div>`);
  if (item.kind !== 'review') return;
  const target = panel.querySelector('[data-evidence]');
  async function read() {
    target.innerHTML = '<p class="fb-help" role="status">正在核对这次练习…</p>';
    try {
      const result = await api('api/feedback/' + item.id);
      if (!panel.isConnected) return;
      const c = result.context;
      if (!c) { target.innerHTML = '<p class="fb-help">这条早期反馈没有关联练习记录。</p>'; return; }
      target.innerHTML = `<div class="fb-context"><div class="fb-proof-meta">对应练习</div>
        <h3>${escape(c.title || c.question || c.app_key)}</h3>
        <div class="fb-folds">
          <details open><summary>考生看到的点评</summary><div class="fb-evidence">${critique(c.review)}</div></details>
          <details><summary>当时的题目与作答</summary><div class="fb-evidence">
            <h4>题目</h4><p class="fb-text">${escape(c.question || c.app_key)}</p>
            ${c.staff_audio_url ? `<audio controls preload="none" aria-label="播放作答原声" src="${escape(c.staff_audio_url)}"></audio>` : ''}
            <h4>作答转写</h4><p class="fb-text">${escape(c.transcript || '这份作答没有转写记录。')}</p></div></details>
          <details><summary>当次使用的细则</summary><div class="fb-evidence"><div class="fb-proof-meta">${escape(c.rubric_version || '未记录版本号')}</div>
            ${c.rubric ? reportMarkup(c.rubric) : '<p>这份历史练习没有保存细则正文。</p>'}</div></details>
        </div>
        ${Number.isSafeInteger(c.question_id) && c.question_id > 0
          ? '<button type="button" class="fb-textbtn" data-open-question>打开这道题的磨题室 →</button>' : ''}</div>`;
      const openQuestion = target.querySelector('[data-open-question]');
      if (openQuestion) openQuestion.onclick = () => {
        panel.close();
        document.dispatchEvent(new CustomEvent('desk:open-question', {detail:{id:c.question_id}}));
      };
    } catch (e) {
      target.innerHTML = `<p class="fb-help" role="alert">${escape(e.message)}</p><button type="button" class="fb-textbtn">重新读取</button>`;
      target.querySelector('button').onclick = read;
    }
  }
  read();
}

export function openFeedback(screen, {api, role, active = () => true}) {
  screen.setAttribute('aria-busy', 'false');
  const root = document.createElement('section');
  root.className = 'fb-workbench';
  screen.replaceChildren(root);
  const admin = ['admin','uploader','reviewer'].includes(role);
  let kind = 'review', days = '7', feature = '', topic = '', next = null, requestId = 0;
  let items = [], data = null, loading = false;
  let day = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'}).format(new Date());
  const current = () => active() && root.isConnected;
  root.innerHTML = `<header class="fb-heading"><h1>考生反馈</h1>${admin ? '<button type="button" class="fb-primary" data-fb-invite>邀请考生反馈 <span aria-hidden="true">↗</span></button>' : ''}</header>
    <div class="fb-controls"><div class="fb-kind" aria-label="意见类型">
      <button type="button" data-fb-kind="review" aria-pressed="true">点评意见</button>
      ${admin ? '<button type="button" data-fb-kind="feature" aria-pressed="false">功能建议</button>' : ''}</div>
      <div class="fb-filters"><label><span class="fb-visually-hidden">提交时间</span><select data-fb-period>
        <option value="1">今天</option><option value="7" selected>最近 7 天</option><option value="30">最近 30 天</option>
        <option value="all">全部时间</option><option value="day">指定日期</option></select></label>
        <label data-date-field hidden><span class="fb-visually-hidden">日期</span><input type="date" data-fb-day value="${day}"></label>
        <label data-feature-field hidden><span class="fb-visually-hidden">涉及功能</span><select data-fb-feature></select></label>
        <button type="button" class="fb-textbtn" data-fb-refresh>刷新</button></div></div>
    <p role="status" class="fb-live" data-fb-status></p>
    <div class="fb-columns"><section class="fb-inbox" aria-label="反馈原文">
      <div class="fb-block-head"><h2>考生原话</h2><span data-count></span></div>
      <div data-filter></div><div data-rows></div>
      <button type="button" class="fb-more" data-fb-more hidden>查看更多原文 ↓</button></section>
      <aside class="fb-aside"><details class="fb-distribution" data-distribution>
        <summary>意见分布</summary><div data-summary></div></details></aside></div>`;
  const field = key => root.querySelector('[data-' + key + ']');
  field('distribution').open = !window.matchMedia('(max-width: 740px)').matches;

  function row(item) {
    const scope = item.feature || (item.question_id ? '题目 #' + item.question_id : '练习点评');
    return `<article class="fb-note">
      <div class="fb-note-meta"><time>${escape(localTime(item.created_at))}</time><span>${escape(scope)}</span></div>
      <p class="fb-quote">${escape(item.text)}</p>
      <footer><span class="fb-class">${escape(item.topic || '待整理')}${item.topic ? `<small>${escape({rules:'规则整理',model:'模型整理'}[item.method] || '')}</small>` : ''}</span>
      <button type="button" data-fb-detail="${escape(item.id)}" class="fb-textbtn">${item.kind === 'review' ? '核对点评' : '查看原文'} <span aria-hidden="true">↗</span></button></footer></article>`;
  }

  function groupButton(label, key, count, people) {
    const percent = data.stats.count ? Math.round(100 * count / data.stats.count) : 0;
    const selected = topic === key;
    return `<button type="button" class="fb-theme" data-fb-topic="${escape(key)}" aria-pressed="${selected}">
      <span><b>${escape(label)}</b><small>${escape(count)} 条</small></span>
      <i aria-hidden="true"><i style="width:${percent}%"></i></i>
      ${people == null ? '' : `<em>${escape(people)} 台设备</em>`}</button>`;
  }

  function render() {
    const {stats, groups, features} = data;
    const selectedGroup = groups.find(g => g.topic === topic);
    const count = topic === 'pending' ? stats.pending : selectedGroup?.count ?? stats.count;
    field('count').textContent = count + ' 条';
    field('filter').innerHTML = topic
      ? `<button type="button" class="fb-filter-tag" data-fb-topic="" aria-label="清除主题筛选">${escape(topic === 'pending' ? '待整理' : topic)} ×</button>` : '';
    field('rows').innerHTML = items.map(row).join('') || `<div class="fb-empty">${topic ? '这个主题暂时没有反馈。' : '所选时段暂无' + (kind === 'review' ? '点评意见。' : '功能建议。')}</div>`;
    field('summary').innerHTML = `<div class="fb-counts"><span><strong>${escape(stats.count)}</strong>条意见</span>
      <span><strong>${escape(stats.people)}</strong>台设备</span></div>
      ${groups.map(g => groupButton(g.topic,g.topic,g.count,g.people)).join('')}
      ${stats.pending ? groupButton('待整理','pending',stats.pending,null) : ''}
      ${stats.count ? '' : '<p class="fb-help">收到反馈后即可按主题查看。</p>'}`;
    const select = field('fb-feature');
    select.replaceChildren(new Option('全部功能', ''));
    for (const name of features) select.add(new Option(name, name));
    select.value = feature;
    field('feature-field').hidden = kind !== 'feature' || !features.length;
    field('fb-more').hidden = !next;
    field('fb-more').disabled = false;
  }

  async function load(append = false) {
    const id = ++requestId;
    loading = true;
    if (!append) {
      items = []; data = null; next = null;
      field('count').textContent = ''; field('filter').replaceChildren(); field('rows').replaceChildren();
      field('summary').replaceChildren();
      field('feature-field').hidden = kind !== 'feature' || field('fb-feature').options.length <= 1;
    }
    field('fb-more').disabled = true;
    if (!append) field('fb-more').hidden = true;
    field('date-field').hidden = days !== 'day';
    root.querySelectorAll('[data-fb-kind]').forEach(b => b.setAttribute('aria-pressed', b.dataset.fbKind === kind));
    field('fb-status').textContent = '正在读取反馈…';
    const params = new URLSearchParams(days === 'day' ? {kind, day} : {kind, days});
    if (feature) params.set('feature', feature);
    if (topic) params.set('topic', topic);
    if (append && next) params.set('before', String(next));
    try {
      const result = await api('api/feedback?' + params);
      if (!current() || requestId !== id) return;
      data = result; next = result.next_before;
      items = append ? [...items, ...result.items] : result.items;
      render(); field('fb-status').textContent = '';
    } catch (e) {
      if (current() && requestId === id) { field('fb-status').textContent = e.message; field('fb-more').disabled = false; }
    } finally { if (requestId === id) loading = false; }
  }

  root.addEventListener('change', event => {
    if (event.target.hasAttribute('data-fb-period')) { days = event.target.value; feature = ''; }
    else if (event.target.hasAttribute('data-fb-day') && event.target.value) day = event.target.value;
    else if (event.target.hasAttribute('data-fb-feature')) feature = event.target.value;
    else return;
    topic = ''; load();
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-fb-invite')) return invite(api, root, kind);
    if (button.hasAttribute('data-fb-refresh')) return load();
    if (button.dataset.fbKind) {
      if (kind === button.dataset.fbKind) return;
      kind = button.dataset.fbKind; feature = ''; topic = ''; return load();
    }
    if (button.hasAttribute('data-fb-topic')) {
      const value = button.dataset.fbTopic; topic = topic === value ? '' : value; return load();
    }
    if (button.hasAttribute('data-fb-more')) { if (!loading && next) return load(true); return; }
    if (button.dataset.fbDetail) {
      const original = items.find(i => String(i.id) === button.dataset.fbDetail);
      if (original) showRecord(root, api, original);
    }
  });
  return load();
}

