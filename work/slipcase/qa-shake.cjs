'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';

async function targetOnNextShuffle(page, index) {
  return page.evaluate(index => {
    const catalog = window.ginkgoCatalog;
    const category = catalog.find(c => c.id === 'org');
    const topic = category.topics.find(t => t.id === 'events');
    const question = topic.questions.at(index);
    const ids = [...new Set(catalog.flatMap(c => c.topics.flatMap(t => t.questions.map(q => q.id))))];
    // The first swap chooses the last ticket, which is the first one drawn.
    const normal = Math.random;
    Math.random = () => {
      Math.random = normal;
      return (ids.indexOf(question.id) + 0.5) / ids.length;
    };
    return {hash: '#' + [category.id, topic.id, question.id].join('/'),
      number: topic.questions.indexOf(question) + 1, paragraphs: question.paragraphs};
  }, index);
}

async function assertLanding(page, target) {
  await page.waitForFunction(hash => location.hash === hash &&
    !document.getElementById('book-app').hasAttribute('aria-busy'), target.hash);
  assert.equal(await page.locator('#topic-name').textContent(), '活动组织');
  assert.equal(Number(await page.locator('#folio-int').textContent()), target.number);
  assert.equal(Number(await page.locator('#page-slider').inputValue()), target.number);
  assert.deepEqual(await page.locator('#q-body p').allTextContents(), target.paragraphs);
  assert.equal(await page.locator('#answer-btn').isEnabled(), true);
}

async function run() {
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:3,hasTouch:true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const shake = page.locator('#draw-book');
    await page.goto(entry);
    const last = await targetOnNextShuffle(page, -1);
    await page.evaluate(() => {
      const root = document.getElementById('book-app');
      const title = document.querySelector('.shelf-title');
      const frames = [];
      window.drawFrames = frames;
      function sample() {
        const phase = root.dataset.drawPhase;
        if (phase) {
          const cabinet = root.querySelector('.sd-cabinet');
          const left = root.querySelector('#book-cover .page-left').getBoundingClientRect();
          const right = root.querySelector('#book-cover .page-right').getBoundingClientRect();
          const q = root.querySelector('#q-body > p');
          const spines = phase === 'shake' ? [...root.querySelectorAll('.sr-book')] : [];
          if (phase === 'descend') window.sheetInFlight = q;
          frames.push({phase, time:performance.now(), cabinet:cabinet && getComputedStyle(cabinet).transform,
            spines:spines.length, poses:new Set(spines.map(s => getComputedStyle(s).transform)).size,
            title:title.getBoundingClientRect().x, folio:root.querySelector('#folio-int').textContent,
            centerY:(left.top+left.bottom+right.top+right.bottom)/4,
            leftWidth:left.width, rightWidth:right.width, rightHeight:right.height,
            upperCenterY:left.y+left.height/2, lowerCenterY:right.y+right.height/2,
            open:root.querySelector('#book-cover').dataset.open === 'true',
            sameSheet:q===window.sheetInFlight, answer:root.querySelector('#answer-btn')
              .checkVisibility({opacityProperty:true,visibilityProperty:true})});
        }
        if (!frames.length || root.hasAttribute('aria-busy')) requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    await shake.click();
    assert.equal(await page.locator('#book-app').getAttribute('aria-busy'), 'true');
    const address = await page.evaluate(() => history.state.drawTarget);
    await shake.evaluate(button => { button.click(); button.click(); });
    assert.equal(address, last.hash.slice(1));
    assert.equal(await page.evaluate(() => history.state.drawTarget), address);
    await assertLanding(page, last);
    const frames = await page.evaluate(() => window.drawFrames);
    const order = [...new Set(frames.map(f => f.phase))].filter(p => p !== 'ready');
    assert.deepEqual(order, ['shake','release','unfold','descend','land','hold','approach']);
    const swing = frames.filter(f => f.phase === 'shake');
    assert.ok(swing.some(f => f.spines === 25 && f.poses >= 20), 'individual books did not rock independently');
    assert.ok(new Set(swing.map(f => f.cabinet)).size > 2, 'bookcase remained stationary');
    assert.ok(Math.max(...swing.map(f => f.title)) - Math.min(...swing.map(f => f.title)) < 1,
      'header moved with the bookcase');
    const descend = frames.find(f => f.phase === 'descend');
    const land = frames.find(f => f.phase === 'land');
    assert.ok(land.time-descend.time > 175 && land.centerY > descend.centerY+8,
      'open book should still fall a visible distance before contact');
    for (const f of frames.filter(f => ['descend','land','hold','approach'].includes(f.phase))) {
      assert.ok(f.open && f.upperCenterY < f.lowerCenterY && Math.min(f.leftWidth,f.rightWidth) > 18,
        'the upper number page and lower question page must both be open before contact');
      assert.equal(Number(f.folio), last.number, 'wrong folio visible after opening in midair');
      assert.ok(f.sameSheet, 'the printed question was replaced after opening');
      if (f.phase !== 'approach') assert.equal(f.answer, false, 'answer control appeared on the ground');
    }
    const hold = frames.find(f => f.phase === 'hold');
    const approach = frames.filter(f => f.phase === 'approach');
    assert.ok(approach[0].time-hold.time > 300, 'the camera moved immediately after landing');
    assert.ok(approach.at(-1).time-approach[0].time > 900, 'the camera did not approach slowly');
    const close = approach.at(-1);
    assert.ok(close.rightWidth > hold.rightWidth*1.2 &&
      close.rightWidth*close.rightHeight > hold.rightWidth*hold.rightHeight*2,
      'the foreshortened page did not enlarge and face the reader');
    assert.ok(await page.evaluate(() => document.querySelector('#q-body > p') === window.sheetInFlight),
      'the question was typeset again when the reader became interactive');
    const upper = await page.locator('#book-cover .page-left').boundingBox();
    const lower = await page.locator('#book-cover .page-right').boundingBox();
    assert.ok(Math.abs(upper.height - lower.height) < 2 && Math.abs(upper.width - lower.width) < 2 &&
      Math.abs(upper.x - lower.x) < 2 && Math.abs(upper.y + upper.height - lower.y) < 3,
      'the settled spread must have two equal pages meeting along the horizontal spine');

    // Return to the shelf. Cancel the next draw before the book opens; Forward
    // must restore that draw's question without making another random selection.
    await page.locator('#back-shelf').click();
    await page.waitForFunction(() => !location.hash || location.hash === '#shelf');
    await shake.click();
    const cancelled = await page.evaluate(() => history.state.drawTarget);
    assert.notEqual(cancelled, address);
    await page.goBack();
    await page.locator('#shelf-screen').waitFor();
    await page.waitForFunction(() => !document.getElementById('book-app').hasAttribute('aria-busy'));
    await page.goForward();
    await page.waitForFunction(hash => location.hash === '#' + hash, cancelled);
    assert.equal(await page.locator('#reader-screen').isVisible(), true);
    await page.locator('#back-shelf').click();
    await page.waitForFunction(() => !location.hash || location.hash === '#shelf');

    // A fresh picker can exercise the opposite boundary and the browser
    // accelerometer entry without depending on actual hardware in this test.
    await page.addInitScript(() => {
      Object.defineProperty(window, 'DeviceMotionEvent', {value: class extends Event {}});
    });
    await page.reload();
    const first = await targetOnNextShuffle(page, 0);
    await page.evaluate(async () => {
      for (const x of [18, -18]) {
        const event = new Event('devicemotion');
        Object.defineProperty(event, 'acceleration', {value:{x,y:0,z:0}});
        window.dispatchEvent(event);
        if (x > 0) await new Promise(resolve => setTimeout(resolve, 70));
      }
    });
    await assertLanding(page, first);
    await page.locator('#back-shelf').click();
    await page.waitForFunction(() => !location.hash || location.hash === '#shelf');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.reload();
    const quiet = await targetOnNextShuffle(page, 8);
    await shake.click();
    await assertLanding(page, quiet);
    assert.deepEqual(errors, []);
    console.log('Verified shake and click, exact first and last questions, repeated shakes, Back/Forward and reduced motion.');
  } finally {
    await browser.close();
  }
}

run().catch(error => {console.error(error);process.exitCode = 1;});
