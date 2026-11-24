'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';

async function idle(page, number) {
  await page.waitForFunction(n => {
    const app = document.getElementById('book-app');
    return app.dataset.screen === 'reader' && !app.hasAttribute('aria-busy') &&
      +document.getElementById('folio-int').textContent === n &&
      document.getElementById('flip-canvas').style.visibility === 'hidden';
  }, number);
}
async function run() {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:390, height:844}, hasTouch:true});
    const book = page.locator('[data-topic="social"]');
    await page.goto(entry);
    const leaf = page.locator('#shelf-buttons [data-topic] > .shelf-leaf:not([hidden])');
    assert.equal(await page.locator('#bookmark').count(), 0);
    const covers = [];
    async function take(n) {
      await book.click();
      await page.waitForFunction(() => document.querySelector('[data-take-phase="open"] .sd-upper-leaf'));
      assert.equal(+await page.locator('#folio-int').textContent(), n);
      assert.notEqual(await page.locator('#flip-canvas').evaluate(el => getComputedStyle(el).visibility), 'visible');
      const duration = await page.locator('.sd-upper-leaf').evaluate(el =>
        el.getAnimations().find(a => a.effect.getKeyframes().some(frame => frame.transform))?.effect.getTiming().duration);
      covers.push(duration);
      await idle(page,n);
    }

    await take(1);
    const track = await page.locator('.rail-track').boundingBox();
    const range = page.locator('#page-slider');
    const count = Number(await range.getAttribute('max'));
    const x = track.x + track.width / 2, y = n => track.y + (n-1) / (count-1) * track.height;
    await page.mouse.move(x, y(1)); await page.mouse.down();
    for (const n of [18, 160, 97, 100]) {
      await page.mouse.move(x, y(n));
      assert.match(await page.locator('.rail-number').textContent(), new RegExp(String(n).padStart(3,'0')));
      assert.equal(+await page.locator('#folio-int').textContent(), n);
    }
    await page.mouse.up(); await idle(page,100);
    const destination = await page.evaluate(() => location.hash);
    await page.locator('#back-shelf').click();
    await book.waitFor();
    assert.equal(await leaf.count(), 1);
    assert.equal(await leaf.evaluate(el => el.parentElement.dataset.topic), 'social');
    const leafAt100 = await leaf.evaluate(el => el.getBoundingClientRect().x);
    await take(100);
    assert.equal(covers[0], 800);
    assert.equal(covers[1], covers[0]);
    assert.equal(await page.evaluate(() => location.hash), destination);

    // Navigating away while the cover opens can never record an intervening page.
    await page.locator('#back-shelf').click();
    await book.click();
    await page.waitForFunction(() => document.querySelector('[data-take-phase="open"]'));
    await page.goBack(); await book.waitFor();
    await page.goForward(); await idle(page,100);
    assert.equal(await page.evaluate(() => location.hash), destination);
    // Even an immediate return to the shelf must keep the finger's final
    // choice, while the last moving sheet is still settling onto the stack.
    await range.evaluate(el => {
      el.value='119';
      el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));
      document.getElementById('back-shelf').click();
    });
    await book.waitFor();
    assert.notEqual(await leaf.evaluate(el => el.getBoundingClientRect().x), leafAt100);
    await page.emulateMedia({reducedMotion:'reduce'});
    await book.click(); await idle(page,119);
    assert.equal(await page.locator('[data-take-phase],.sd-upper-leaf').count(), 0);
    await page.locator('#back-shelf').click();
    await page.locator('[data-topic="events"]').click(); await idle(page,1);
    await page.locator('#back-shelf').click(); await book.waitFor();
    assert.equal(await leaf.count(), 1);
    assert.equal(await leaf.evaluate(el => el.parentElement.dataset.topic), 'events');
    await page.reload(); await book.waitFor();
    assert.equal(await leaf.evaluate(el => el.parentElement.dataset.topic), 'events');
    await book.click(); await idle(page,119);
    console.log('Verified fixed cover revealing the saved page, one movable leaf, persistent per-book progress, navigation cancellation and reduced motion.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
