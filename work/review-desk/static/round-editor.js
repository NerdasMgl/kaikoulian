// Keep untouched sections and formatting verbatim when editing a single observation.
function parse(body) {
  const sections = [];
  let current = {prefix: '', name: '细则正文', text: ''};
  let category = '';
  for (const line of String(body).match(/[^\n]*\n|[^\n]+$/g) || []) {
    const heading = line.trim().match(/^(##|###)\s+(.+)$/);
    if (!heading) {
      current.text += line;
      continue;
    }
    sections.push(current);
    if (heading[1] === '##') category = heading[2];
    current = {prefix: line, name: heading[1] === '###' ? [category, heading[2]].filter(Boolean).join(' · ') : category, text: ''};
  }
  sections.push(current);
  return sections;
}

function observationTable(text) {
  const lines = text.trim().split('\n');
  if (lines.length < 3 || !/^\|\s*观察项\s*\|\s*观察要点\s*\|$/.test(lines[0].trim()) ||
      !/^\|\s*:?-{3,}:?\s*\|\s*:?-{3,}:?\s*\|$/.test(lines[1].trim())) return null;
  const rows = [];
  for (const line of lines.slice(2)) {
    const cells = line.trim().match(/^\|\s*((?:\\\||[^|])*)\|\s*((?:\\\||[^|])*)\|$/);
    if (!cells) return null;
    rows.push(cells.slice(1).map(s => s.trim().replace(/\\\|/g, '|')));
  }
  return rows;
}

export function matchesRubricCategory(heading, category) {
  const section = heading.split(' · ')[0];
  if (section === category) return true;
  if (category === '综合分析') return section === '社会现象' || section === '观点态度';
  return section === '人际关系与应急应变' && (category === '人际关系' || category === '应急应变');
}

export function createRoundEditor(round, category, esc) {
  let sections = parse(round.body);
  let showFull = false;
  let section = sections.findIndex(s => s.text.trim() && matchesRubricCategory(s.name, category));
  if (section < 0) section = Math.max(0, sections.findIndex(s => s.text.trim()));
  const editor = {title: round.title, revision: round.revision, dirty: false};
  editor.body = () => sections.map(s => s.prefix + s.text).join('');
  function rememberRows(form) {
    const rows = [...form.querySelectorAll('[data-observation]')];
    if (!rows.length) return;
    const cell = (row, name) => row.querySelector('[name=' + name + ']').value.trim().replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
    sections[section].text = '\n| 观察项 | 观察要点 |\n| --- | --- |\n' +
      rows.map(row => '| ' + cell(row, 'item') + ' | ' + cell(row, 'criterion') + ' |').join('\n') + '\n\n';
  }
  editor.input = (field, form) => {
    if (field.name === 'title') editor.title = field.value;
    else if (field.name === 'body') sections = parse(field.value);
    else if (field.name === 'section_text') sections[section].text = '\n' + field.value + '\n\n';
    else if (field.name === 'item' || field.name === 'criterion') rememberRows(form);
    else return;
    editor.dirty = true;
  };
  editor.select = n => { section = Number(n); };
  editor.toggleFull = () => {
    showFull = !showFull;
    if (!sections[section]?.text.trim()) section = Math.max(0, sections.findIndex(s => s.text.trim()));
  };
  const rowMarkup = ([item, criterion]) => `<div data-observation class="round-observation"><label class="field">观察项<input type="text" name="item" value="${esc(item)}" required aria-label="观察项"></label><label class="field">观察要点<textarea name="criterion" rows="2" required aria-label="观察要点">${esc(criterion)}</textarea></label><button type="button" class="link-button" data-round="remove-item" aria-label="移除此观察项">移除</button></div>`;
  editor.add = form => {
    const container = form.querySelector('[data-observations]');
    container.insertAdjacentHTML('beforeend', rowMarkup(['', '']));
    rememberRows(form); editor.dirty = true;
    container.lastElementChild.querySelector('input').focus();
  };
  editor.remove = (row, form) => {
    if (form.querySelectorAll('[data-observation]').length === 1) return false;
    row.remove(); rememberRows(form); editor.dirty = true; return true;
  };
  editor.markup = () => {
    let fields;
    if (showFull) {
      fields = `<label class="field">细则全文<textarea name="body" rows="16" required>${esc(editor.body())}</textarea></label>`;
    } else {
      const choices = sections.map((s, i) => (i === section || s.text.trim()) ?
        `<option value="${i}" ${i === section ? 'selected' : ''}>${esc(s.name)}</option>` : '').join('');
      const text = sections[section].text;
      const rows = observationTable(text);
      fields = `<label class="field">编辑部分<select name="section">${choices}</select></label>` +
        (rows ? `<div data-observations>${rows.map(rowMarkup).join('')}</div><div><button type="button" class="link-button" data-round="add-item">＋ 添加观察项</button></div>` :
          `<label class="field">观察要点<textarea name="section_text" rows="7">${esc(text.trim())}</textarea></label>`);
    }
    return `<label class="field">本轮名称<input type="text" name="title" required maxlength="120" value="${esc(editor.title)}"></label>
      ${fields}<div class="action-row"><button class="button primary" type="submit">保存细则</button>
      <button type="button" class="link-button" data-round="toggle-full">${showFull ? '按题型编辑' : '编辑全文'}</button>
      <button type="button" class="link-button" data-round="close-editor">取消</button></div>`;
  };
  return editor;
}
