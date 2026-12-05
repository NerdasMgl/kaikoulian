'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';

async function swipe(session, x, from, to, cancel = false) {
  const send = (type, y) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: y === undefined ? [] : [{x, y, radiusX:3, radiusY:3}]
  });
  await send('touchStart', from);
  for (let i = 1; i <= 10; i++) await send('touchMove', from + (to - from) * i / 10);
  await send(cancel ? 'touchCancel' : 'touchEnd');
}

async function run() {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:390, height:844}, isMobile:true, hasTouch:true});
    const touch = await page.context().newCDPSession(page);
    await page.goto(entry + '#org/events/childrens-day');
    const settled = n => page.waitForFunction(n =>
      +document.getElementById('folio-int').textContent === n &&
      +document.getElementById('page-slider').value === n &&
      document.getElementById('flip-canvas').style.visibility === 'hidden', n);
    await settled(2);
    const book = await page.locator('#page-surface').boundingBox();
    const margin = book.x + book.width * .88;
    const bottom = book.y + book.height * .94, top = book.y + book.height * .06;
    // The child under the finger initially owns implicit pointer capture. Moving
    // capture to the spread must not cancel that swipe when the child loses it.
    await swipe(touch, margin, bottom, top, true);
    await settled(2);
    await swipe(touch, margin, bottom, top);
    await settled(3);
    assert.equal(await page.locator('#q-title').textContent(), '和居民一起种花');
    await swipe(touch, margin, top, bottom);
    await settled(2);

    const longest = await page.evaluate(() => {
      const pages = ginkgoCatalog.flatMap(c => c.topics.flatMap(t => t.questions.map((q,i) =>
        ({hash:[c.id,t.id,q.id].join('/'), length:q.paragraphs.join('').length, number:i+1, count:t.questions.length}))));
      return pages.reduce((a,b) => a.length >= b.length ? a : b);
    });
    await page.goto(entry + '#' + longest.hash);
    await settled(longest.number);
    const reading = page.locator('#page-reading');
    await page.waitForFunction(() => {
      const frame=document.querySelector('#page-reading');
      return frame.scrollHeight <= frame.clientHeight + 1 && !frame.hasAttribute('data-scrollable');
    });
    const box = await reading.boundingBox(), surface = await page.locator('#page-surface').boundingBox();
    assert.ok(longest.number < longest.count,'test page must have a successor');
    // When the entire prompt fits, its own printed paragraphs are a valid place to start a turn.
    await swipe(touch,box.x + box.width / 2,box.y + box.height * .78,surface.y + surface.height * .08);
    await settled(longest.number+1);
    console.log('Verified vertical touch turns in both directions, cancellation and a turn from the fully visible longest question.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
