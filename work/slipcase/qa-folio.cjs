'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let chromium;
try {
  ({chromium} = require('playwright'));
} catch {
  ({chromium} = require('/Users/brason/.npm/_npx/31e32ef8478fbf80/node_modules/playwright'));
}

const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';
const shots = process.env.FOLIO_QA_SHOTS;
const wait = (page, ms) => page.waitForTimeout(ms);
const source = {
  well: '.dw-well[data-category="org"]',
  folder: '.dw-well[data-category="org"] .dw-folder[data-topic="events"]',
  list: '[role="listbox"][aria-label="题卡"]:not([aria-disabled="true"])'
};

async function monitorAudio(page) {
  await page.addInitScript(() => {
    window.notches = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(when) {
      if (this.buffer?.length > 1) {
        const slot = document.querySelector('[role=listbox][data-selected-index]:not([aria-disabled="true"])');
        const selected = slot?.dataset.selectedIndex;
        const rect = el => el?.getBoundingClientRect().toJSON();
        const needle = rect(slot?.querySelector('.fc-needle'));
        const label = rect(slot?.querySelector('.fc-number[data-index="' + selected + '"]'));
        window.notches.push({index: Number(selected), state: this.context.state, at: performance.now(),
          title: slot?.dataset.selectedId, needle, label, duration: this.buffer.duration});
      }
      return start.apply(this, arguments);
    };
  });
}

// Compare the ink of the actual label against its unobstructed rendering.
// A geometry-only check misses an opaque tray lip painted over the lettering.
async function assertTabLegible(page, folderSelector) {
  const bundle = path.dirname(require.resolve('playwright-core/package.json', {
    paths: [__dirname, '/Users/brason/.npm/_npx/31e32ef8478fbf80/node_modules']
  }));
  const {PNG} = require(path.join(bundle, 'lib/utilsBundle'));
  const tabSelector = folderSelector+' .dw-folder-tab';
  const bounds=await page.locator(tabSelector).boundingBox();
  const clip={x:Math.floor(bounds.x),y:Math.floor(bounds.y),width:Math.ceil(bounds.width)+1,height:Math.ceil(bounds.height)+1};
  const pixels=async()=>PNG.sync.read(await page.screenshot({clip})).data;
  const ink=async()=>{
    const printed=await pixels();
    const mask=await page.addStyleTag({content:tabSelector+'{color:transparent!important;text-shadow:none!important}'});
    const blank=await pixels();
    await mask.evaluate(el=>el.remove());
    let count=0;
    for(let i=0;i<printed.length;i+=4)if(blank[i]+blank[i+1]+blank[i+2]-printed[i]-printed[i+1]-printed[i+2]>100)count++;
    return count;
  };
  const actual=await ink();
  const folder=page.locator(folderSelector);
  await folder.evaluate(node=>node.classList.add('qa-ink-target'));
  const clear=await page.addStyleTag({content:`
    .dw-file-plane:not(:has(.qa-ink-target)),.dw-divider,.dw-name-plate{visibility:hidden!important}
    .dw-file-plane:has(.qa-ink-target),.dw-pocket:has(.qa-ink-target){clip-path:none!important}
  `});
  const theoretical=await ink();
  await clear.evaluate(el=>el.remove());
  await folder.evaluate(node=>node.classList.remove('qa-ink-target'));
  assert(theoretical>120);
  console.log('Unobstructed clay tab ink', (100*actual/theoretical).toFixed(1)+'%');
  assert(actual>=theoretical*.98,'tray lip hides part of the standing clay topic label');
}

async function main(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => {
    if (request.failure().errorText !== 'net::ERR_ABORTED') errors.push(request.url() + ' ' + request.failure().errorText);
  });
  page.on('response', response => {if (response.status() >= 400) errors.push(response.url() + ' ' + response.status());});
  const btn = name => page.getByRole('button', {name, exact: true});
  const phone = page.locator('#phone');
  const list = page.locator(source.list);
  const note = () => page.evaluate(() => window.notches.slice());
  const current = () => list.evaluate(el => Number(el.dataset.selectedIndex));
  const settle = async index => {
    await page.waitForFunction(({selector, index}) => {
      const box = document.querySelector(selector);
      return box && Number(box.dataset.selectedIndex) === index && (!box.dataset.turning || box.dataset.turning === 'false');
    }, {selector: source.list, index}, {timeout: 4500});
    await wait(page, 48);
  };
  const shot = async name => {
    if (!shots) return;
    fs.mkdirSync(shots, {recursive: true});
    await phone.screenshot({path: path.join(shots, name + '.png')});
  };
  const sleepUntilPage = n => page.waitForFunction(n => document.querySelector('#phone').dataset.page === String(n), n);
  const cameraSettled = () => page.waitForFunction(() => document.querySelector('#phone').dataset.settled==='true');
  const geo = () => page.evaluate(() => {
    const {well, folder} = window.homeRefs;
    const tag = folder.querySelector('.dw-folder-tab');
    const neighbor = well.querySelector('.dw-folder[data-topic="research"] .dw-folder-tab');
    const box = el => {
      const {x,y,width,height} = el.getBoundingClientRect();
      return {x,y,width,height};
    };
    return {well:box(well),folder:box(folder),tag:box(tag),neighbor:box(neighbor)};
  });
  const sameNodes = () => page.evaluate(({well,folder}) =>
    document.querySelector(well) === window.homeRefs.well && document.querySelector(folder) === window.homeRefs.folder, source);

  // Browser-originated input can only begin in a part of the paper that is
  // actually visible above the neighboring folders and front cover.
  const pointOnPaper = () => list.evaluate(el => {
    const b = el.getBoundingClientRect();
    for (const fy of [.46,.32,.24,.55,.64,.15,.74,.08,.88]) {
      for (const fx of [.55,.35,.72,.20,.84]) {
        const x=b.left+b.width*fx, y=b.top+b.height*fy;
        const hit=document.elementFromPoint(x,y);
        if (hit && el.contains(hit)) return {x,y,width:b.width,height:b.height};
      }
    }
    throw new Error('No screen pixel of the card deck accepts input: '+JSON.stringify(b.toJSON()));
  });
  const expectNotch = async (action, index, muted=false) => {
    const previous = (await note()).length;
    await action();
    await settle(index);
    const actual = (await note()).slice(previous);
    assert.equal(actual.length, muted ? 0 : 1, 'difference in audible AudioBufferSource starts: '+JSON.stringify(actual));
    for (const ev of actual) {
      assert.equal(ev.index, index, 'audio dispatched for wrong visible title');
      assert.equal(ev.state, 'running');
      assert(ev.duration > .02 && ev.duration < .05);
    }
    return actual[0];
  };

  await page.goto(entry);
  assert.equal(await page.evaluate(() => typeof createDeskWorld + ' ' + typeof createFolioCards), 'function function',
    'This URL serves the earlier prototype');
  await page.evaluate(({well,folder}) => {
    window.homeRefs = {well:document.querySelector(well), folder:document.querySelector(folder)};
    if (!window.homeRefs.well || !window.homeRefs.folder) throw new Error('the overview did not yet contain the selected folder');
  }, source);
  // fit() animates the phone to the desktop viewport scale on first load.
  // Compare the camera after the outer frame settles in both measurements.
  await phone.evaluate(async el => {
    await new Promise(requestAnimationFrame);
    const transitions = [...el.getAnimations(), ...el.parentElement.getAnimations()];
    await Promise.all(transitions.map(animation => animation.finished));
  });
  await shot('01-case');
  const home = await geo();
  await page.evaluate(() => {
    window.cameraFrames=[];
    const until=performance.now()+1550;
    function sample(t) {
      const b=window.homeRefs.well.getBoundingClientRect();
      window.cameraFrames.push({t,x:b.x,y:b.y,w:b.width,h:b.height});
      if(t<until)requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await btn('计划组织').click();
  await sleepUntilPage(1);
  await wait(page,300);
  await shot('02-case-zooming');
  await cameraSettled();
  await shot('03-org');
  const near = await geo();
  const camera = await page.evaluate(() => window.cameraFrames);
  assert(await sameNodes(), 'camera replaced the selected real well or folder');
  assert(near.well.width > home.well.width*1.4, 'category did not zoom to a closer view');
  const middleWidths = camera.filter(f => f.w>home.well.width*1.07 && f.w<near.well.width*.96);
  assert(new Set(middleWidths.map(f=>f.w.toFixed(1))).size>4,'zoom did not show enough intermediate scales');
  console.log('Persistent well widths', {overview:home.well.width,near:near.well.width,frames:middleWidths.length});

  await btn('活动组织').click();
  await sleepUntilPage(2); await wait(page,340); await shot('04-lifting');
  await cameraSettled();await settle(0);await shot('05-card-01');
  assert(await sameNodes(), 'opening the topic replaced its physical folder');
  const raised = await geo();
  const relativeClearance = g => (g.neighbor.y-g.tag.y)/g.well.width;
  assert(relativeClearance(raised)>relativeClearance(near)+.025,
    'topic tab did not lift relative to the second folder in its pocket: '+JSON.stringify({near,raised}));
  assert.equal((await note()).length,0, 'camera or opening a folder emitted a click');
  const fixedTab=raised.tag;
  const fixedNeedle=await list.locator('.fc-needle').boundingBox();
  assert(fixedNeedle?.width>0, 'first card has no visible registration mark');
  assert.equal(await list.getAttribute('aria-orientation'), 'horizontal');
  const dragPaper = async (direction, captureMiddle=false) => {
    const grip = await pointOnPaper();
    const dx = (direction === 'left' ? -1 : 1) * grip.width * .46;
    await page.mouse.move(grip.x,grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x+dx*.6,grip.y,{steps:7});
    if (captureMiddle) {
      await wait(page,75);
      await shot(direction === 'left' ? '06-moving-left' : '08-moving-right');
    }
    await page.mouse.move(grip.x+dx,grip.y,{steps:6});
    await page.mouse.up();
  };
  const first=await expectNotch(()=>dragPaper('left',true),1);
  await shot('07-card-02');
  await assertTabLegible(page,source.folder);
  const after=await geo();
  assert(Math.abs(after.tag.y-fixedTab.y)<1 && Math.abs(after.tag.x-fixedTab.x)<1,'terra-cotta tab moved as the paper slid');
  const nowNeedle=await list.locator('.fc-needle').boundingBox();
  assert(nowNeedle && nowNeedle.width>0,'red pointer disappeared');
  assert(Math.hypot(nowNeedle.x-fixedNeedle.x,nowNeedle.y-fixedNeedle.y)<1,
    'the marker moved with the paper');
  if (first.needle && first.label) {
    const delta=Math.abs(first.needle.y+first.needle.height/2-first.label.y-first.label.height/2);
    assert(delta<Math.max(5,first.label.height*.52),'paper number and pointer were not aligned when audio started: '+delta);
  }
  const touch = await pointOnPaper(); await page.mouse.click(touch.x,touch.y);
  await page.locator('#reader-title').waitFor({state:'visible'});
  assert.equal(await page.locator('#reader-title').innerText(),'社区里的儿童节');
  await page.keyboard.press('Escape');
  await page.locator('#reader').waitFor({state:'hidden'});

  // Reversing a horizontal drag, or pushing a filed card down further,
  // should leave the same card aligned without opening the reader.
  const testUnchanged = async (path) => {
    const before = (await note()).length;
    const grip = await pointOnPaper();
    await page.mouse.move(grip.x,grip.y);
    await page.mouse.down();
    for (const [x,y] of path) {
      await page.mouse.move(grip.x+x*grip.width,grip.y+y*grip.width,{steps:6});
      await wait(page,70);
    }
    await page.mouse.up();
    await wait(page,450);
    assert.equal(await current(),1,'uncommitted gesture changed the front card');
    assert.equal((await note()).length,before,'uncommitted gesture produced a detent sound');
    assert.equal(await page.locator('#reader').isVisible(),false,'drag opened the question');
  };
  await testUnchanged([[-.22,.01],[0,0]]);
  await testUnchanged([[.025,.27]]);
  // Pull the aligned card partway out. Release from that exact pose, then
  // put the paper back and check its place in the horizontal deck.
  const grip = await pointOnPaper();
  await page.mouse.move(grip.x,grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x,grip.y-38,{steps:8});
  const progress = Number(await page.locator('#reader').getAttribute('data-flight-progress'));
  assert(progress > 0 && progress < 1,'upward pull did not move the paper');
  await page.mouse.move(grip.x,grip.y-158,{steps:9});
  await page.mouse.up();
  await page.locator('#reader[data-flight-state="reading"]').waitFor();
  assert.equal(await page.locator('#reader-title').innerText(),'社区里的儿童节');
  const heading = await page.locator('#reader-title').boundingBox();
  const x = heading.x+heading.width/2, y = heading.y+heading.height/2;
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x,y+170,{steps:12});await page.mouse.up();
  await page.locator('#reader').waitFor({state:'hidden'});
  assert.equal(await current(),1,'returned paper changed its slot');
  // Left advances the queue by one, including across the final card.
  const lastCard = await list.locator('[role=option]').count() - 1;
  await expectNotch(()=>dragPaper('left'),2);
  await expectNotch(()=>dragPaper('right',true),1);
  await expectNotch(()=>dragPaper('right'),0);
  await expectNotch(()=>dragPaper('right'),lastCard);
  await expectNotch(()=>dragPaper('left'),0);

  // Native horizontal wheel events from a trackpad and keyboard entries.
  const wheelAt = await pointOnPaper();
  await page.mouse.move(wheelAt.x,wheelAt.y);
  await expectNotch(async()=>{
    for (const dx of [78,46,22,8]) {
      await page.mouse.wheel(dx,0);
      await wait(page,24);
    }
  },1);
  await expectNotch(()=>page.mouse.wheel(-100,0),0);
  await list.focus();
  await expectNotch(()=>page.keyboard.press('ArrowRight'),1);
  await expectNotch(()=>page.keyboard.press('ArrowLeft'),0);
  await btn('关闭拨卡声').click();await list.focus();
  await expectNotch(()=>page.keyboard.press('ArrowRight'),1,true);
  await btn('开启拨卡声').click();await list.focus();
  await expectNotch(()=>page.keyboard.press('ArrowRight'),2);
  assert.equal((await note()).length,11,'extra audible events after static settling');
  await btn('返回计划组织').click();await sleepUntilPage(1);await cameraSettled();
  assert(await sameNodes(),'return replaced original folder');
  await btn('活动组织').click();await sleepUntilPage(2);await cameraSettled();await settle(2);
  await btn('返回计划组织').click();await sleepUntilPage(1);await cameraSettled();
  await btn('返回题匣').click();await sleepUntilPage(0);await cameraSettled();
  assert(await sameNodes(),'return to overview rebuilt the well');
  const back=await geo();assert(Math.abs(back.well.width-home.well.width)<1,'home camera failed to restore');
  await btn('摇一摇').click();
  const falling = page.locator('.dw-shake-source .sd-card');
  await falling.waitFor({state:'attached'});
  const questionId = await falling.getAttribute('data-question');
  const landed = page.locator('#shake-draw-layer[data-state="landed"] .sd-card');
  await landed.waitFor();
  assert.equal(await landed.getAttribute('data-question'),questionId);
  const drawnTitle = await landed.locator('.sd-card__title').innerText();
  await landed.click();
  await page.locator('#reader[data-flight-state="reading"][data-origin="fallen"]').waitFor();
  assert.equal(await page.locator('#reader-title').innerText(),drawnTitle);
  await btn('收回题卡').click();
  await page.locator('#shake-draw-layer[data-state="idle"]').waitFor({state:'attached'});
  assert.equal(await page.locator('.sd-card').count(),0,'drawn paper remained after refiling');
  await page.goto(entry+'#org/events');await page.reload();await list.waitFor();await wait(page,950);
  assert.equal(await current(),0,'initial direct opening should show first card');
  // A two-question deck has the same next and previous
  // logical neighbour. Both gestures must still cycle exactly once.
  await page.goto(entry+'#analysis/technology');
  await cameraSettled(); await settle(0);
  assert.equal(await list.locator('[role=option]').count(),2);
  await list.focus();
  await expectNotch(()=>dragPaper('right'),1);
  await expectNotch(()=>dragPaper('left'),0);
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled', {enabled:true,maxTouchPoints:1});
  await expectNotch(async()=>{
    const p = await pointOnPaper();
    await client.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x:p.x,y:p.y}]});
    for (let step=1;step<=8;step++) {
      await client.send('Input.dispatchTouchEvent', {type:'touchMove',
        touchPoints:[{x:p.x-p.width*.48*step/8,y:p.y}]});
    }
    await client.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
  },1);
  await client.detach();
  assert.deepEqual(errors,[]);
  console.log('Verified horizontal drag in both directions, 01→02→03→01 and 01→03, cancellation, downward push on a filed card, trackpad, keyboard, one tick per landing, mute, reader and navigation.');
}

(async () => {
  const browser=await chromium.launch({channel:'chrome',args:['--autoplay-policy=user-gesture-required','--mute-audio']});
  try {
    const page=await browser.newPage({viewport:{width:1070,height:910},deviceScaleFactor:1});
    await monitorAudio(page);await main(page);
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
