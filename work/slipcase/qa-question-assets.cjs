'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const entry = path.resolve(process.argv[2] || path.join(__dirname, '../../outputs/slipcase'));
const context = vm.createContext({window: {}});

const page = fs.readFileSync(path.join(entry, 'index.html'), 'utf8');
const catalogScripts = ['catalog.js', 'question-assets.js', 'practice-bank-data.js', 'practice-bank.js'];
const installedScripts = Array.from(page.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g), match => match[1]);
assert.deepEqual(installedScripts.filter(script => catalogScripts.includes(script)), catalogScripts);
for (const script of catalogScripts) {
  vm.runInContext(fs.readFileSync(path.join(entry, script), 'utf8'), context);
}
const {ginkgoQuestions, ginkgoCatalog, practiceQuestionAssets, practiceBank} = context.window;
const imported = new Map(practiceBank.questions.map(q => [q.id, q]));
assert.equal(imported.size, practiceBank.questions.length, 'Duplicate imported question IDs');
const serverBank = JSON.parse(fs.readFileSync(path.join(__dirname, 'coaching/practice-bank.json'), 'utf8'));
assert.equal(JSON.stringify(practiceBank), JSON.stringify(serverBank), 'App and review service have different question banks');
const routes = ginkgoCatalog.flatMap(category => category.topics.flatMap(topic => topic.questions.map(q => q.id)));
const unlisted = Object.keys(practiceQuestionAssets).filter(id => !ginkgoQuestions.has(id));
assert.deepEqual(unlisted, [], 'Asset registry contains a removed question');
assert.equal(new Set(routes).size, ginkgoQuestions.size, 'Some questions cannot be opened in the question box');
for (const category of ginkgoCatalog) {
  const ids = new Set();
  assert.equal(new Set(category.topics.map(t => t.id)).size, category.topics.length);
  for (const topic of category.topics) {
    assert.equal(topic.count, topic.questions.length);
    for (const question of topic.questions) {
      assert.equal(question, ginkgoQuestions.get(question.id));
      assert.ok(question.categories.includes(category.id));
      ids.add(question.id);
    }
  }
  assert.equal(category.count, ids.size);
}
assert.equal(routes.filter(id => imported.has(id)).length, imported.size, 'Imported questions must have one route each');
const films = new Set();
const voices = new Set();
const missing = [];

function mp4Boxes(bytes) {
  const boxes = [];
  for (let start = 0; start + 8 <= bytes.length;) {
    const type = bytes.toString('ascii', start + 4, start + 8);
    let size = bytes.readUInt32BE(start), header = 8;
    if (size === 1) {
      size = Number(bytes.readBigUInt64BE(start + 8));
      header = 16;
    }
    if (size === 0) size = bytes.length - start;
    assert.ok(size >= header && start + size <= bytes.length, 'Truncated MP4 box ' + type);
    boxes.push({type, bytes: bytes.subarray(start + header, start + size)});
    start += size;
  }
  return boxes;
}

function mediaTracks(file) {
  const boxes = mp4Boxes(fs.readFileSync(path.join(entry, file)));
  assert.ok(boxes.some(b => b.type === 'mdat' && b.bytes.length > 0), 'Empty media data in ' + file);
  const moov = boxes.find(b => b.type === 'moov');
  assert.ok(moov, 'Media index missing in ' + file);
  const movie = mp4Boxes(moov.bytes);
  const mvhd = movie.find(b => b.type === 'mvhd').bytes;
  const extended = mvhd[0] === 1;
  const timescale = mvhd.readUInt32BE(extended ? 20 : 12);
  const duration = (extended ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16)) / timescale;
  const handlers = movie.filter(b => b.type === 'trak').map(track => {
    const mdia = mp4Boxes(track.bytes).find(b => b.type === 'mdia');
    const handler = mp4Boxes(mdia.bytes).find(b => b.type === 'hdlr');
    return handler.bytes.toString('ascii', 8, 12);
  });
  return {duration, handlers};
}

for (const [id, question] of ginkgoQuestions) {
  try {
    const a = practiceQuestionAssets[id];
    assert.ok(a, 'No assets');
    if (imported.has(id)) {
      const [category] = question.categories;
      assert.equal(a.template, category);
      assert.equal(a.version, id + '.' + practiceBank.rubrics.version);
      assert.equal(a.criteria, practiceBank.rubrics.templates[category]);
      assert.equal(new Set(a.criteria.map(c => c.id)).size, 4);
      for (const item of a.criteria) {
        assert.ok(item.label && item.description);
        for (const level of [0, 1, 2, 3]) assert.ok(item.levels[level]?.trim());
      }
      assert.ok(question.title?.trim() && question.source.label?.trim());
      assert.ok(question.paragraphs.length && question.paragraphs.every(p => p.trim()));
      if (question.material) {
        const {columns, rows} = question.material;
        assert.ok(columns.length && rows.length && rows.every(row => row.length === columns.length));
      }
      continue;
    }
    for (const key of ['film', 'exampleAudio', 'rubric', 'study', 'poster']) {
      assert.ok(typeof a[key] === 'string' && a[key].length, 'Missing ' + key);
      assert.ok(fs.statSync(path.join(entry, a[key])).size > 0, key + ' empty');
    }
    assert.ok(a.speechEnd > 0 && a.speechEnd <= a.waitStart && a.waitStart < a.waitEnd, 'Reading or waiting cues invalid');
    assert.ok(!films.has(a.film) && !voices.has(a.exampleAudio), 'Film or example narration belongs to multiple questions');
    const film = mediaTracks(a.film);
    assert.ok(film.handlers.includes('vide') && film.handlers.includes('soun'), 'Missing examiner video or audio track');
    assert.ok(Math.abs(film.duration - a.waitEnd) < 0.5, 'Interview duration disagrees with waiting loop');
    const narration = mediaTracks(a.exampleAudio);
    assert.ok(narration.duration > 0 && narration.handlers.includes('soun'), 'Invalid example audio');
    films.add(a.film);
    voices.add(a.exampleAudio);
    const rubric = JSON.parse(fs.readFileSync(path.join(entry, a.rubric), 'utf8'));
    assert.equal(rubric.questionId, id);
    assert.equal(rubric.version, a.version);
    assert.equal(rubric.title, question.title);
    assert.ok(rubric.criteria?.length && a.criteria.length === rubric.criteria.length);
    assert.equal(new Set(rubric.criteria.map(c => c.id)).size, rubric.criteria.length, 'Duplicate rubric criterion');
    rubric.criteria.forEach((criterion, i) => {
      assert.equal(a.criteria[i].id, criterion.id);
      assert.equal(a.criteria[i].label, criterion.label);
      for (const level of [0, 1, 2, 3]) assert.ok(criterion.levels[level]?.trim(), 'Missing rubric level ' + level);
    });
    const study = JSON.parse(fs.readFileSync(path.join(entry, a.study), 'utf8'));
    assert.ok(study.exampleParagraphs?.length > 0 && study.annotations?.length > 0, 'Example text or annotations missing');
    for (const note of study.annotations) {
      assert.ok(note.quote && note.why && note.dimension && study.exampleParagraphs[note.paragraph]?.includes(note.quote),
        'Annotation does not reference the displayed answer');
    }
  } catch (error) {
    missing.push(id + ': ' + error.message);
  }
}
assert.deepEqual(missing, [], 'Incomplete questions:\n' + missing.join('\n'));
console.log(ginkgoQuestions.size + ' distinct questions, ' + routes.length + ' category entries, ' +
  imported.size + ' paper questions, ' +
  films.size + ' interview films and ' + voices.size + ' spoken examples verified.');
