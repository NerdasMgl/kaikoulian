// Keep the printed markers and the original question text in the DOM. Screen
// readers and the animated paper faces use the same list as the resting page.
(() => {
  'use strict';

  const numeral = /[0-9]+|[A-J一二三四五六七八九十]/u;
  const chineseDigits = '一二三四五六七八九十';
  const markerPattern = /[（(](?:[0-9０-９]{1,2}|[一二三四五六七八九十])[）)]|[①-⑩]|(?:方案|观点|问题|任务)(?:[0-9０-９]{1,2}|[一二三四五六七八九十])[：:，、]|第[一二三四五六七八九十](?:则)?[，、：:]|[一二三四五六七八九十](?:、|是)|[A-JＡ-Ｊ][.．、：:]|[0-9０-９]{1,2}[.．、)）](?![0-9０-９])/gu;
  const sentenceStart = /(?:[。！？!?][”’」"]?)(?=(?:请|你(?:会|怎么|怎么办|如何|是|倾向)|选择一个角色|若由你|如果你|假如你|作为|面对这种情况|该活动交给你|今天你约))/u;

  function listGroups(text, paragraphEnds) {
    const groups = [];
    const pending = new Map();
    for (const match of text.matchAll(markerPattern)) {
      const raw = match[0], normalized = raw.normalize('NFKC');
      const digits = normalized.match(numeral)[0];
      const chinese = chineseDigits.indexOf(digits);
      const value = chinese >= 0 ? chinese + 1 : /^[A-J]$/.test(digits)
        ? digits.charCodeAt(0) - 64 : Number(digits);
      const family = normalized.replace(digits, '#');
      const current = {start:match.index, end:match.index + raw.length, value, family};
      const group = pending.get(family);
      if (group && value === group.at(-1).value + 1) {
        group.push(current);
        if (group.length === 2) groups.push(group);
        continue;
      }
      pending.delete(family);
      // "形式单一、内容重复" and references in ordinary prose are not headings.
      if (value === 1 && (!current.start || paragraphEnds.includes(current.start) ||
          /[：:；;。！？!?\s]/u.test(text[current.start - 1]))) pending.set(family,[current]);
    }
    // If an example inside an item also has numbered markers, keep the outer list.
    groups.sort((a,b) => a[0].start - b[0].start);
    let lastMarkerEnd = 0;
    return groups.filter(group => {
      if (group[0].start < lastMarkerEnd) return false;
      lastMarkerEnd = group.at(-1).end;
      return true;
    });
  }

  window.renderQuestionBody = function renderQuestionBody(container, paragraphs) {
    const lines = window.questionDialogueParagraphs(paragraphs);
    const out = document.createDocumentFragment();
    const text = lines.join('');
    let offset = 0;
    const ends = lines.map(line => offset += line.length);
    const groups = listGroups(text, ends);

    function fragments(start, stop) {
      const pieces = [];
      for (const end of ends) {
        if (end <= start) continue;
        if (end >= stop) break;
        pieces.push(text.slice(start,end));
        start = end;
      }
      if (stop > start) pieces.push(text.slice(start,stop));
      return pieces;
    }
    function paragraphsIn(start,stop) {
      for (const piece of fragments(start,stop)) {
        const paragraph = document.createElement('p');
        paragraph.textContent = piece;
        out.append(paragraph);
      }
    }

    let cursor = 0;
    for (const [index, group] of groups.entries()) {
      const first = group[0], last = group.at(-1);
      paragraphsIn(cursor, first.start);
      let stop = Math.min(ends.find(end => end > last.end) ?? text.length,
                          groups[index + 1]?.[0].start ?? text.length);
      // Last statements often share a paragraph with an unnumbered instruction.
      // For numbered subquestions the instruction is part of the numbered item.
      if (!/^(?:请|你该|你会如何)/u.test(text.slice(first.end,group[1].start))) {
        const tail = text.slice(last.end,stop);
        const endOfStatement = sentenceStart.exec(tail);
        if (endOfStatement) stop = last.end + endOfStatement.index + endOfStatement[0].length;
      }
      const list = document.createElement('ol');
      list.className = 'question-list';
      list.setAttribute('role','list');
      for (const [j, mark] of group.entries()) {
        const item = document.createElement('li');
        const label = document.createElement('span');
        label.className = 'question-marker';
        label.textContent = text.slice(mark.start,mark.end);
        const body = document.createElement('span');
        body.className = 'question-item-text';
        for (const [k, piece] of fragments(mark.end, group[j + 1]?.start ?? stop).entries()) {
          if (k) body.append(document.createElement('br'));
          body.append(piece);
        }
        item.append(label,body);
        list.append(item);
      }
      out.append(list);
      cursor = stop;
    }
    paragraphsIn(cursor,text.length);
    container.replaceChildren(out);
  };
})();
// Some transcribed exchanges span the source's paragraph boundaries. Preserve
// every character, including a closing quotation mark on the following line.
window.questionDialogueParagraphs = function questionDialogueParagraphs(paragraphs) {
  const text = paragraphs.join('');
  if (!/[：:]/u.test(text)) return paragraphs;
  const name = String.raw`[老小大]\p{Script=Han}`;
  const voice = `(?:老同志|年轻人|领导|业务科|信息科|村民)?${name}`;
  const speakers = [
    `${voice}(?:态度坚决|立刻表示反对|对${name}说)?`,
    `(?:过了几天，)?(?:科长|领导)问${name}`,
    '第[一二三四五六]个村民说', '部门负责人', '领导', '(?:村民)?[甲乙丙丁]'
  ];
  const labels = new RegExp('(?:' + speakers.join('|') + ')[：:]', 'gu');
  const turns = Array.from(text.matchAll(labels)).filter(match => {
    const pos = match.index;
    return pos === 0 || /[。！？!?；;：:）)”」]/u.test(text[pos - 1]) ||
      text.slice(0, pos).endsWith(match[0].slice(0,-1));
  });
  if (new Set(turns.map(turn => turn[0])).size < 2) return paragraphs;

  const breaks = new Set([0, text.length, ...turns.map(turn => turn.index)]);
  let end = 0;
  for (const paragraph of paragraphs) {
    end += paragraph.length;
    let split = end;
    while (split < text.length && /[”’」]/u.test(text[split])) split++;
    breaks.add(split);
  }
  const lastSpeaker = turns.at(-1);
  const tail = text.slice(lastSpeaker.index + lastSpeaker[0].length);
  // Stop attributing the interviewer's question or the narrator's conclusion
  // to the final speaker. Skip the interiors of direct quotations.
  let inQuote = false;
  for (let i = 0; i < tail.length; i++) {
    const ch = tail[i];
    if (ch === '“') inQuote = true;
    if (ch === '”') inQuote = false;
    if (!inQuote && /[。！？?”]/u.test(ch) &&
        /^(?:请(?:你|分析|现场)|作为项目负责人|针对上述|你认为|你作为|你是项目的负责人|如果让你|结果领导)/u.test(tail.slice(i + 1))) {
      breaks.add(lastSpeaker.index + lastSpeaker[0].length + i + 1);
      break;
    }
  }
  const starts = [...breaks].sort((a,b) => a - b);
  return starts.slice(1).map((stop, i) => text.slice(starts[i], stop));
};

window.readerQuestionTitle = function readerQuestionTitle(question) {
  return /^(综合分析|人际关系|应急应变|计划组织)\s*\d+$/u.test(question.title) ? '' : question.title || '';
};
