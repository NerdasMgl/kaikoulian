'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';

async function run() {
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const page = await browser.newPage({ viewport: {width: 440, height: 860} });
    await page.goto(entry);
    await page.locator('[data-topic="events"]').click();
    assert.match(await page.locator('#q-body').innerText(), /村跑/);
    await page.locator('#answer-btn').click();
    await page.locator('#exam-room[data-state="reading"]').waitFor();
    await page.locator('#exam-room [data-act="exit"]').click();

    // Drag before the browser has delivered the asynchronous Back event.
    await page.locator('#exam-room [data-act="quit"]').evaluate(button => {
      button.click();
      const slider = document.getElementById('page-slider');
      slider.value = '19';
      slider.dispatchEvent(new Event('input', {bubbles: true}));
      slider.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await page.waitForFunction(() => {
      const selected = window.shelfLibrary.current();
      return !window.originalPractice.active && selected?.index === 18 &&
        location.hash === '#org/events/' + selected.question.id;
    });
    assert.equal(await page.locator('#folio-int').innerText(), '019');
    assert.equal(await page.locator('#topic-name').innerText(), '活动组织');
    await page.locator('#back-shelf').click();
    await page.locator('#shelf-screen').waitFor();
    console.log('Verified immediate page turn after returning from practice.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
