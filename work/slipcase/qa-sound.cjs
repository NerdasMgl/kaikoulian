const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let chromium;
try { ({chromium} = require('playwright')); }
catch { ({chromium} = require('/Users/brason/.npm/_npx/31e32ef8478fbf80/node_modules/playwright')); }
const source = fs.readFileSync(path.join(__dirname, 'sound.js'), 'utf8');
const url = 'http://127.0.0.1:45389/slipcase-sound-test';

async function test(browser, fallback) {
  const page = await browser.newPage();
  try {
    await page.addInitScript(({fallback}) => {
      window.soundReport = {blocks: [], starts: [], plays: []};
      if (fallback) {
        Object.defineProperty(window, 'AudioContext', {value: undefined});
        Object.defineProperty(window, 'webkitAudioContext', {value: undefined});
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function() {
          window.soundReport.plays.push({volume: this.volume, src: this.src});
          return play.call(this);
        };
        return;
      }
      const RealAudio = window.AudioContext;
      window.AudioContext = class extends RealAudio {
        constructor(options) {
          super(options);
          window.qaContext = this;
          // Tap the actual connected signal while connecting only silence to
          // the physical output. Running this check never sounds the speakers.
          // The detent lasts 40 ms. Keep a full click in the render buffer
          // while the main thread dispatches Web Audio's analysis callback.
          const tap = this.createScriptProcessor(2048, 1, 1);
          const physicalOut = this.destination;
          tap.onaudioprocess = event => {
            const samples = event.inputBuffer.getChannelData(0);
            let energy = 0, peak = 0;
            for (const v of samples) { energy += v * v; peak = Math.max(peak, Math.abs(v)); }
            window.soundReport.blocks.push({peak, energy, n: samples.length});
          };
          tap.connect(physicalOut);
          const connect = AudioNode.prototype.connect;
          AudioNode.prototype.connect = function(dest, ...rest) {
            return connect.call(this, dest === physicalOut ? tap : dest, ...rest);
          };
        }
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(when = 0) {
        if (this.buffer.length > 1) window.soundReport.starts.push({at: when, length: this.buffer.duration});
        return start.call(this, when);
      };
    }, {fallback});
    await page.route(url, route => route.fulfill({
      contentType: 'text/html',
      body: '<button id="arm">Open</button><button id="tick">Click</button><script>' + source +
        '\nconst s=createDetentSound(); arm.onpointerdown=()=>s.unlock(); tick.onclick=()=>s.tick()</script>'
    }));
    await page.goto(url);
    await page.locator('#arm').click();
    await page.waitForTimeout(130);
    const emissions = () => page.evaluate(() => soundReport.starts.length + soundReport.plays.filter(p => p.volume > 0).length);
    assert.equal(await emissions(), 0, 'opening a file emitted an audible click');
    if (!fallback) {
      assert.equal(await page.evaluate(() => qaContext.state), 'running');
      assert(await page.evaluate(() => soundReport.blocks.every(v => v.peak === 0)));
    }
    await page.locator('#tick').click();
    if (!fallback) {
      await page.waitForFunction(() => soundReport.blocks.some(block => block.peak > 0.0001));
      await page.waitForTimeout(140);
    }
    assert.equal(await emissions(), 1, 'one detent must sound once');
    if (!fallback) {
      const signal = await page.evaluate(() => {
        const audible = soundReport.blocks.filter(b => b.peak > 0.0001);
        return {peak: Math.max(...audible.map(b => b.peak)),
          rms: Math.sqrt(audible.reduce((n, b) => n + b.energy, 0) / audible.reduce((n, b) => n + b.n, 0)),
          span: soundReport.starts[0].length};
      });
      assert(signal.peak > 0.2 && signal.peak < 0.8 && signal.rms > 0.025, JSON.stringify(signal));
      assert(signal.span > 0.02 && signal.span < 0.05);
      console.log('One detent at the audio output:', signal);
    } else {
      const wav = await page.evaluate(async () => {
        const play = soundReport.plays.find(p => p.volume > 0);
        const a = new DataView(await (await fetch(play.src)).arrayBuffer());
        let peak = 0;
        for (let i = 44; i<a.byteLength; i+=2) peak = Math.max(peak, Math.abs(a.getInt16(i, true)) / 32768);
        return {rate: a.getUint32(24, true), bytes: a.byteLength, peak};
      });
      assert.equal(wav.rate, 44100); assert(wav.peak > 0.2); console.log('Media fallback:', wav);
    }
    await page.evaluate(() => { s.tick(); s.tick(); s.tick(); });
    assert.equal(await emissions(), 4);
    if (!fallback) {
      const starts = await page.evaluate(() => soundReport.starts.slice(-3).map(s => s.at));
      assert(starts[1] - starts[0] >= 0.009 && starts[2] - starts[1] >= 0.009);
    }
    await page.evaluate(() => { s.setMuted(true); s.tick(); s.tick(); });
    assert.equal(await emissions(), 4);
    await page.evaluate(() => { s.setMuted(false); s.tick(); s.dispose(); s.tick(); });
    assert.equal(await emissions(), 5);
  } finally { await page.close(); }
}

async function integrated(browser, entry) {
  const page = await browser.newPage({viewport: {width: 1100, height: 940}});
  try {
    await page.addInitScript(() => {
      const events = window.cardSoundLog = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(when = 0) {
        if (this.buffer?.length > 1) {
          const list = document.querySelector('[role=listbox][data-detent-index][aria-disabled="false"]');
          events.push({index: list ? Number(list.dataset.detentIndex) : null, when, state: this.context.state});
        }
        return start.call(this, when);
      };
    });
    await page.goto(entry);
    await page.getByRole('button', {name: '计划组织', exact:true}).click();
    await page.getByRole('button', {name: /调查研究/}).first().click();
    const host = page.locator('#phone[data-settled="true"] [role=listbox][aria-disabled="false"][aria-label="题卡"]');
    await host.waitFor();
    const current = () => host.evaluate(h => Number(h.dataset.detentIndex));
    const waitForCard = index => page.waitForFunction(index => {
      const slot = document.querySelector('[role=listbox][aria-disabled="false"]');
      return Number(slot?.dataset.detentIndex) === index && slot.dataset.turning === 'false';
    }, index, {timeout:5000});
    const initial = await current();
    let previous = initial, count = 0;
    assert.equal(await page.evaluate(() => cardSoundLog.length), 0, 'navigation emitted sound');
    const b = await host.boundingBox();
    await page.mouse.move(b.x+b.width*.5,b.y+b.height*.57);
    assert(await host.evaluate(el => el.matches(':hover')),
      'the settled card deck must receive the wheel gesture');
    for (const delta of [125, 190, -125, -190]) {
      await page.mouse.wheel(0, delta);
      const index = previous + Math.sign(delta);
      await waitForCard(index);
      const events = (await page.evaluate(() => cardSoundLog)).slice(count);
      const expected = Array.from({length: Math.abs(index-previous)}, (_, k) => previous + Math.sign(index-previous)*(k+1));
      assert.deepEqual(events.map(e=>e.index), expected, JSON.stringify({delta, previous, index, events}));
      assert(events.every(e=>e.state==='running'));
      count += events.length; previous = index;
    }
    assert(count>=4, 'test did not cross enough cards');
    console.log('Actual picker wheels', {initial, final: previous, realSoundStarts: count});
    const toggle = page.locator('#sound-switch');
    const lastCard = await host.locator('[role=option]').count() - 1;
    await toggle.click();
    await host.focus();
    await page.keyboard.press('End'); await waitForCard(lastCard);
    assert.equal(await current(), lastCard);
    assert.equal(await page.evaluate(() => cardSoundLog.length), count, 'mute leaked detents');
    await toggle.click(); await host.focus();
    await page.keyboard.press('ArrowDown'); await waitForCard(0);
    assert.equal(await current(), 0);
    assert.equal(await page.evaluate(() => cardSoundLog.length), count+1, 'wrapping to the first card should tick once');
    await page.keyboard.press('ArrowUp'); await waitForCard(lastCard);
    assert.equal(await current(), lastCard);
    assert.equal(await page.evaluate(() => cardSoundLog.length), count+2, 'wrapping to the last card should tick once');
    console.log('Mute toggle, last-card navigation and unmute passed.');
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({channel: 'chrome', args: ['--autoplay-policy=user-gesture-required']});
  try {
    await test(browser, false); await test(browser, true);
    if (process.argv[2]) await integrated(browser, process.argv[2]);
  }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
