// A browsable handbook for the approved standards, preserving the author's tables and wording.
import {matchesRubricCategory} from './round-editor.js';

let lastSelection = null;

export function handbookMarkup(current, {escape, renderTable, renderTextTables, preferredCategory, answerId, note, suggestions}) {
  const sections = [], intro = [];
  let section;
  for (const line of String(current.body || '').split(/\r?\n/)) {
    const heading = line.trim().match(/^##\s+(.+)$/);
    if (heading) {
      section = {name:heading[1], lines:[], count:0};
      sections.push(section);
    } else {
      (section ? section.lines : intro).push(line);
    }
  }
  if (!sections.length) sections.push({name:current.title || '现行细则', lines:intro.splice(0), count:0});
  function render(section) {
    const parts = [{name:'', lines:[]}];
    for (const line of section.lines) {
      const heading = line.trim().match(/^###\s+(.+)$/);
      if (heading) parts.push({name:heading[1], lines:[]});
      else parts.at(-1).lines.push(line);
    }
    return parts.map(part => {
      const body = renderTextTables(part.lines,
        text => `<p class="hb-paragraph">${escape(text)}</p>`,
        (headers, rows) => {
          section.count += rows.length;
          return renderTable(headers, rows, part.name || section.name);
        });
      return (part.name ? `<h3 class="hb-subhead">${escape(part.name)}</h3>` : '') + body;
    }).join('');
  }
  for (const topic of sections) topic.html = render(topic);
  const groupKey = current.id + '/' + (answerId || '');
  const prior = lastSelection?.key === groupKey ? lastSelection.index : -1;
  const first = prior >= 0 && prior < sections.length ? prior
    : Math.max(0, sections.findIndex(s => matchesRubricCategory(s.name, preferredCategory)));
  const navigation = sections.map((s, i) => `<button type="button" data-hb-open="${i}" aria-pressed="${i === first}">
    <span>${escape(s.name)}</span>${s.count ? `<small>${s.count} 项</small>` : ''}</button>`).join('');
  const mobileChoices = sections.map((s, i) => `<option value="${i}" ${i === first ? 'selected' : ''}>${escape(s.name)}</option>`).join('');
  const panels = sections.map((s, i) => `<article class="hb-chapter" data-hb-chapter="${i}" ${i === first ? '' : 'hidden'}>
    <header><h2>${escape(s.name)}</h2>${s.count ? `<small>${s.count} 项观察标准</small>` : ''}</header>${s.html}</article>`).join('');
  return `<section class="hb-manual" data-hb-key="${escape(groupKey)}">
    <div class="hb-top"><h1>评分细则</h1><button type="button" class="fb-textbtn" data-rb="refresh">刷新</button></div>
    <div class="hb-meta"><span>现行准则</span><span>V${escape(current.id)}</span></div>
    ${intro.some(line => line.trim()) ? render({name:current.title,lines:intro,count:0}) : ''}
    ${note}
    <div class="hb-layout">
      <aside class="hb-index"><h2>准则目录</h2><div class="hb-buttons">${navigation}</div>
        <label class="hb-mobile">准则分类<select data-hb-select>${mobileChoices}</select></label></aside>
      <div class="hb-reader">${panels}</div>
    </div>${suggestions}</section>`;
}

export function bindHandbook(screen) {
  const manual = screen.querySelector('.hb-manual');
  if (!manual) return;
  const select = manual.querySelector('[data-hb-select]');
  function show(index) {
    select.value = String(index);
    for (const b of manual.querySelectorAll('[data-hb-open]')) {
      b.setAttribute('aria-pressed', b.dataset.hbOpen === String(index));
    }
    for (const chapter of manual.querySelectorAll('[data-hb-chapter]')) chapter.hidden = chapter.dataset.hbChapter !== String(index);
    lastSelection = {key:manual.dataset.hbKey, index};
  }
  select.onchange = () => show(Number(select.value));
  manual.querySelector('.hb-buttons').onclick = event => {
    const button = event.target.closest('[data-hb-open]');
    if (button) show(Number(button.dataset.hbOpen));
  };
}

