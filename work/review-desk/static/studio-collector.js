/* Public source links are external only; everything from an article is plain text. */
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[c]));

function safeSource(value) {
  const text=String(value || '').trim();
  const candidate=text.match(/https?:\/\/[^\s<>"，。；、）】]+/i)?.[0];
  if(!candidate || /[\u0000-\u001F\u007F]/.test(candidate))return null;
  try {
    const url=new URL(candidate);
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null;
    return url;
  }catch{return null;}
}

export function sourceMarkup(value, label) {
  const url=safeSource(value);
  if(!url)return esc(value || '出处待核对');
  return `<a class="sc-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(label||url.hostname)} <span aria-hidden="true">↗</span></a>`;
}

const timeLabel=value=>{
  if(!value)return '';
  const str=String(value);
  const date=new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(str)?str.replace(' ','T')+'Z':str);
  if(!Number.isFinite(date.getTime()))return str;
  return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
};
const count=n=>Number.isFinite(Number(n))?Number(n):0;

function submittedRow(item) {
  const attribution=[item.source_kind,item.source_name||item.source].filter(Boolean).join(' · ');
  const stamp=timeLabel(item.submitted_at||item.created_at);
  const state=item.accepted||item.question_id?'已收入磨题库':'待核对';
  const address=item.source_url||item.url;
  return `<li><div><b>${esc(item.title||item.body)}</b><small>${esc([attribution,stamp,state].filter(Boolean).join(' · '))}</small></div>
    ${address?sourceMarkup(address,'查看原文'):''}</li>`;
}

function submissions(items) {
  const group=rows=>'<ul>'+rows.map(submittedRow).join('')+'</ul>';
  return `<section class="sc-history"><h2>最近自动提交的题目</h2>${items.length?group(items.slice(0,2)):'<p class="sv-muted">尚无自动提交记录。</p>'}
    ${items.length>2?`<details data-fold="history"><summary>查看其余 ${items.length-2} 道</summary>${group(items.slice(2))}</details>`:''}</section>`;
}

const statusText={
  done:'最近一次搜题',partial:'部分题源未完成',failed:'本次搜题失败',interrupted:'本次搜题已中断'
};

function classificationPanel(skill) {
  if(!skill) return '';
  const external=skill.verification?.agent || {};
  const comparison=count(external.total)
    ? '外部 Agent 首次投递与老师最终分类相同 '+count(external.correct)+' / '+count(external.total)+' 道（历次已核对）。'
    : '尚无外部 Agent 首次分类与老师核对结果的对照记录。';
  const check=value=>value?.total ? count(value.correct)+' / '+count(value.total) : '待核对新题';
  const rows=Object.entries(skill.counts || {}).map(([name,n])=>{
    const examples=(skill.examples?.[name] || []).map(q=>esc(q.title)).join('、');
    return `<tr><th scope="row">${esc(name)}</th><td>${count(n)}</td><td>${check(external.by_category?.[name])}</td>
      <td>${check(skill.verification?.deepseek?.by_category?.[name])}</td><td>${examples||'—'}</td></tr>`;
  }).join('');
  return `<details data-fold="classification"><summary>分类说明 · 已学习 ${count(skill.confirmed_count)} 道入库题</summary>
      <p>${esc(comparison)} 只统计先对新题作出判断、后由老师核对的记录。</p>
      <div style="overflow-x:auto"><table><thead><tr><th>题型</th><th>入库</th><th>外部 Agent 答对 / 核对</th>
      <th>DeepSeek 答对 / 核对</th><th>已收题示例</th></tr></thead><tbody>${rows}</tbody></table></div>
      <a class="sc-link" href="static/studio-question-intake.zip" download="开口练收题Skill.zip">下载收题 Skill</a>
      <details><summary>查看本版分类说明</summary><pre style="white-space:pre-wrap">${esc(skill.markdown)}</pre></details></details>`;
}

export function collectorOverview(state, error='') {
  if(!state) return `<div class="sc-console"><p class="sv-error" role="status">${esc(error||'正在读取收题状态…')}</p><button type="button" class="sv-btn" data-ed="collector-refresh">重新读取状态</button></div>`;
  const run=state.last_run, sources=state.sources || [], recent=state.recent_items || [];
  const busy=Boolean(state.running);
  const stamp=busy?'正在搜题':run?(statusText[run.status]||'最近一次搜题'):'首次搜题待运行';
  const rows=sources.map(s=>`<li>${sourceMarkup(s.url,s.name)}${s.kind||s.scope?'<small>'+esc(s.kind||s.scope)+'</small>':''}</li>`).join('');
  return `<div class="sc-console">
    <div class="sc-console-top"><div><div class="sc-auto"><i class="${state.enabled?'sc-on':''}"></i>${state.enabled?'定时搜题已开启':'定时搜题已关闭'}</div>
      ${state.frequency && state.enabled?`<p>${esc(state.frequency)}</p>`:''}</div>
      <button type="button" class="sv-btn sv-primary" data-ed="collect" ${busy||!state.enabled?'disabled':''}>${busy?'正在搜题…':'立即搜题'}</button></div>
    <div class="sc-settings"><details data-fold="sources" open><summary>搜题来源 · ${sources.length}</summary>${sources.length?'<ul>'+rows+'</ul>':'<p>尚无已配置的题源。</p>'}</details>${classificationPanel(state.classification)}</div>
    <div class="sc-run-summary" role="status"><div><b>${esc(stamp)}</b>${run?.finished_at?'<small>'+esc(timeLabel(run.finished_at))+'</small>':''}</div>
      ${run?`<dl><div><dt>检查</dt><dd>${count(run.checked)}</dd></div><div><dt>新增</dt><dd>${count(run.added)}</dd></div><div><dt>重复跳过</dt><dd>${count(run.duplicates)}</dd></div></dl>`:''}
    </div>${run?.error?'<p class="sc-warning">'+esc(run.error)+'</p>':''}${error?'<p class="sc-warning">'+esc(error)+'</p>':''}</div>${submissions(recent)}`;
}
