'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';
const nativeInsets = fs.readFileSync(path.resolve(__dirname, '../../ios/Kaikoulian/DeviceLayout.js'), 'utf8');
const profiles = [
  {name:'13 Pro safe area', width:390, height:763, native:true},
  {name:'Pro Max safe area', width:440, height:850, native:true},
  {name:'desktop phone preview', width:609, height:687, native:false}
];

async function auditTopic(topicId) {
  const topic = window.ginkgoCatalog.flatMap(c => c.topics).find(t => t.id === topicId);
  const read = document.querySelector('#page-reading');
  const slider = document.querySelector('#page-slider');
  const lower = document.querySelector('.page-right');
  const upper = document.querySelector('.page-left');
  const answer = document.querySelector('#answer-btn');
  const text = document.querySelector('#q-body');
  const title = document.querySelector('#q-title');
  const report = {pages:topic.questions.length, tables:0, lists:0, items:0, shortestSize:Infinity, largestSize:0, failures:[]};
  const expectedLists = {xj0944:[6], xj0837:[2], xj0924:[5,2], xj0903:[5], xj0974:[5]};
  const ink = node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return Array.from(range.getClientRects()).filter(r => r.width > 0 && r.height > 0);
  };
  const fits = (r, box) => r.left >= box.left - 1 && r.right <= box.right + 1 &&
    r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  const overlaps = (a,b) => Math.min(a.right,b.right) > Math.max(a.left,b.left) + 1 &&
    Math.min(a.bottom,b.bottom) > Math.max(a.top,b.top) + 1;
  const sans = node => /pingfang|heiti|sans|hei|gothic|黑体/i.test(getComputedStyle(node).fontFamily);

  for (let i = 0; i < topic.questions.length; i++) {
    const question = topic.questions[i];
    slider.value = String(i + 1);
    slider.dispatchEvent(new Event('input', {bubbles:true}));
    await new Promise(requestAnimationFrame);
    const faults = [];
    const upperBox = upper.getBoundingClientRect(), lowerBox = lower.getBoundingClientRect();
    const readBox = read.getBoundingClientRect(), button = answer.getBoundingClientRect();
    if (document.getElementById('folio-int').textContent !== String(i+1).padStart(3,'0') ||
        text.textContent !== question.paragraphs.join('')) faults.push('question mismatch');
    const lists = Array.from(text.querySelectorAll('.question-list'));
    report.lists += lists.length;
    report.items += lists.reduce((sum,list) => sum + list.childElementCount,0);
    if (expectedLists[question.id] && String(lists.map(list => list.childElementCount)) !==
        String(expectedLists[question.id])) faults.push('incorrect item count');
    for (const list of lists) {
      let priorBottom = -Infinity;
      for (const item of list.children) {
        const badge = item.querySelector('.question-marker'), rest = item.querySelector('.question-item-text');
        if (!badge || !rest) {faults.push('missing marker or item text');continue;}
        const marker = ink(badge)[0], rows = ink(rest), itemBox = item.getBoundingClientRect();
        if (!marker || !rows.length || !badge.textContent.trim() || itemBox.top < priorBottom - 1 ||
            rows.some(r => r.left < marker.right - 1) ||
            rows.some(r => Math.abs(r.left - rows[0].left) > 1.5)) faults.push('numbered rows or hanging indent');
        priorBottom = itemBox.bottom;
      }
    }
    const printNodes = Array.from(text.querySelectorAll('p,.question-marker,.question-item-text'));
    const lines = printNodes.flatMap(ink);
    if (!title.hidden) lines.push(...ink(title));
    if (!lines.length || lines.some(r => !fits(r, readBox) || !fits(r, lowerBox) ||
        r.bottom > button.top + 1)) faults.push('question text clipped or under button');
    if (read.scrollHeight > read.clientHeight + 1 || read.scrollWidth > read.clientWidth + 1) faults.push('scroll overflow');
    if (!fits(button,lowerBox) || !button.width || !button.height) faults.push('answer button clipped');
    const print = getComputedStyle(text);
    if (!printNodes.every(sans) || (!title.hidden && !sans(title))) faults.push('question not in sans serif');
    const size = parseFloat(print.fontSize);
    report.shortestSize = Math.min(report.shortestSize,size);
    report.largestSize = Math.max(report.largestSize,size);

    const source = document.querySelector('#page-running');
    const origin = question.source?.label || (typeof question.source === 'string' ? question.source : '');
    const label = source.querySelector('#source-name:not([hidden]), summary');
    const sourceInk = source.hidden ? [] : ink(label);
    if (origin && (source.hidden || label.textContent !== origin || !sourceInk.length ||
        sourceInk.some(r => !fits(r,lowerBox) || r.bottom > button.top + 1 ||
          lines.some(line => line.bottom > r.top + 1)))) faults.push('source text or footer placement');
    if (!origin && !source.hidden) faults.push('empty source footer');
    const number = document.querySelector('.folio-center').getBoundingClientRect();
    if (sourceInk.some(r => overlaps(r,number))) faults.push('source on top of folio number');
    if (upper.querySelector('.reader-marker:not([hidden])')) faults.push('reader bookmark visible');
    if (question.material?.rows?.length) {
      report.tables += 1;
      const content = document.querySelector('#material-inner'), cells = Array.from(content.querySelectorAll('th, td'));
      if (!cells.every(sans)) faults.push('material cells not in sans serif');
      const expected = question.material.columns.concat(...question.material.rows);
      if (cells.length !== expected.length || cells.some((c,k) => c.textContent !== String(expected[k])) ||
          (question.material.note && !content.textContent.includes(question.material.note))) faults.push('material text missing');
      const rows = cells.concat(Array.from(content.querySelectorAll('p'))).flatMap(ink);
      if (!rows.length || rows.some(r => !fits(r,upperBox) || overlaps(r,number) ||
          sourceInk.some(s => overlaps(r,s)))) faults.push('material not fully visible on upper page');
    }
    if (question.source?.note) {
      const details = source.querySelector('details');
      details.open = true;
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const note = details.querySelector('#source-inner'), noteInk = ink(note);
      const prompt = printNodes.flatMap(ink), footerBox = source.getBoundingClientRect();
      if (note.textContent !== question.source.note || !noteInk.length ||
          noteInk.some(r=>!fits(r,lowerBox) || r.bottom > button.top+1) ||
          prompt.some(r=>!fits(r,read.getBoundingClientRect()) || r.bottom > footerBox.top+1)) {
        faults.push('expanded source note clipped or overlapping question');
      }
      details.open = false;
    }
    if (faults.length && report.failures.length < 4) {
      const outside = lines.find(r => !fits(r,readBox));
      report.failures.push({id:question.id,page:i+1, faults, size, available:read.clientHeight,
        fitted:read.scrollHeight, badEdge:outside && [
          readBox.left-outside.left, outside.right-readBox.right, readBox.top-outside.top, outside.bottom-readBox.bottom
        ].map(Math.round)});
    }
  }
  slider.dispatchEvent(new Event('change', {bubbles:true}));
  return report;
}

async function audit(browser, profile) {
  const page = await browser.newPage({viewport:{width:profile.width,height:profile.height},
    deviceScaleFactor:2,hasTouch:true,isMobile:profile.native,reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    if (profile.native) await page.addInitScript({content:'window.webkit={messageHandlers:{orientation:{postMessage(){}}}};\n' + nativeInsets});
    await page.goto(entry);
    const topicIds = await page.locator('button[data-topic]').evaluateAll(books => books.map(b => b.dataset.topic));
    assert.equal(topicIds.length,25);
    const results = [];
    for (const id of topicIds) {
      await page.locator('button[data-topic="'+id+'"]').click();
      await page.locator('#book-app[data-screen=reader]:not([aria-busy])').waitFor();
      results.push(await page.evaluate(auditTopic,id));
      await page.locator('#back-shelf').click();
      await page.locator('#shelf-screen').waitFor();
    }
    const count = results.reduce((n,r) => n+r.pages,0), tables = results.reduce((n,r) => n+r.tables,0);
    assert.equal(count,1052);
    assert.equal(tables,3);
    const lists = results.reduce((sum,r)=>sum+r.lists,0), items = results.reduce((sum,r)=>sum+r.items,0);
    assert.equal(lists,83);
    assert.equal(items,276);
    console.log(profile.name, count, 'placements,', tables, 'tables,', lists, 'numbered lists with', items, 'items; body font range',
      Math.min(...results.map(r=>r.shortestSize)), 'to', Math.max(...results.map(r=>r.largestSize)), 'px');
    const failures = results.flatMap(r => r.failures);
    assert.deepEqual(errors,[]);
    assert.equal(failures.length,0,profile.name+' layout failures: '+JSON.stringify(failures.slice(0,12)));
    console.log(profile.name + ': all question text, table text and controls fit.');
  } finally {
    await page.context().close();
  }
}

(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const requested = process.argv[3];
    for (const profile of profiles.filter(p => !requested || p.name.includes(requested))) await audit(browser,profile);
  } finally {await browser.close();}
})().catch(error => {console.error(error);process.exitCode=1;});
