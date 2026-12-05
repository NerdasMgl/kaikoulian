'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';
const shots = process.env.FOLIO_QA_SHOTS;
const pockets = {
  analysis: [['social','viewpoint'], ['quote','cartoon'], ['policy','governance'], ['technology']],
  people: [['collaboration','residents'], ['leader','coordination'], ['family'], ['communication']],
  urgent: [['onsite','public-response'], ['multitask'], ['incident'], ['enforcement']],
  org: [['research','events'], ['outreach','rectification'], ['option','training'], ['meeting']]
};
const deck = '[role="listbox"][aria-label="题卡"][aria-disabled="false"]';
const settled = (page,level) => page.locator('#phone[data-page="'+level+'"][data-settled="true"]').waitFor();

// Tap the printed type itself. A visible button elsewhere on an obscured
// folder is insufficient, especially where one tab is behind another.
async function tapLabel(page,folder) {
  const point = await folder.evaluate(el => {
    const control = el.querySelector('.dw-topic-hit');
    const target = control.getBoundingClientRect();
    const center = document.elementFromPoint(target.x+target.width/2,target.y+target.height/2);
    if (!control.contains(center)) throw Error(el.dataset.topic+' button center selects a different folder');
    const range = document.createRange();
    range.selectNodeContents(el.querySelector('.dw-folder-tab'));
    const r = range.getBoundingClientRect();
    const x = Math.round(r.x+r.width/2), y = Math.round(r.y+r.height/2);
    const hit = document.elementFromPoint(x,y);
    if (!control.contains(hit)) {
      throw Error(el.dataset.topic+' printed tab is obscured by '+(hit?.closest('[data-topic]')?.dataset.topic || hit?.className));
    }
    return {x,y};
  });
  await page.touchscreen.tap(point.x,point.y);
}

async function run() {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    // Insets belong to iOS. The WKWebView receives the iPhone 13 Pro safe area.
    const page = await browser.newPage({viewport:{width:390,height:763},isMobile:true,hasTouch:true,
      deviceScaleFactor:2,reducedMotion:'reduce'});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    const layout = fs.readFileSync(path.resolve(__dirname,'../../ios/Kaikoulian/DeviceLayout.js'),'utf8');
    await page.addInitScript({content:'window.webkit={messageHandlers:{orientation:{postMessage(){}}}};\n'+layout});
    const save = async name => {
      if (!shots) return;
      fs.mkdirSync(shots,{recursive:true});
      await page.screenshot({path:path.join(shots,'phone-'+name+'.png')});
    };
    await page.goto(entry);
    await settled(page,0);
    await page.locator('#service-settings').waitFor();
    assert.equal(await page.locator('.dw-well').count(),4);
    assert.equal(await page.locator('.dw-pocket').count(),16);
    assert.equal(await page.locator('.dw-folder').count(),25);
    await save('home');
    for (const [id,groups] of Object.entries(pockets)) {
      const well=page.locator('.dw-well[data-category="'+id+'"]');
      await well.locator('.dw-category-hit').tap();
      await settled(page,1);
      assert.equal(await well.locator('.dw-pocket').count(),4);
      if (id==='org') await save('org');
      for (const [index,topics] of groups.entries()) {
        const pocket=well.locator('.dw-pocket[data-pocket="'+index+'"]');
        const tags=await pocket.locator('.dw-folder').evaluateAll(els=>els.map(el=>[el.dataset.topic,el.dataset.depth]));
        assert.deepEqual(tags,topics.map((topic,depth)=>[topic,String(depth)]));
        if (topics.length===2) {
          const tabs=await pocket.locator('.dw-folder-tab').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().y));
          assert.ok(tabs[1]>tabs[0],id+' pocket '+index+' must show the rear tab above the front one');
        }
        for (const topic of topics) {
          const folder=pocket.locator('.dw-folder[data-topic="'+topic+'"]');
          const original=await folder.elementHandle();
          await tapLabel(page,folder);
          await settled(page,2);
          assert.equal(new URL(page.url()).hash,'#'+id+'/'+topic);
          const list=page.locator(deck);
          const question=await list.evaluate(el=>window.ginkgoQuestions.get(el.dataset.selectedId).title);
          if (id==='org' && topic==='events') await save('events');
          await list.locator('[role=option]:not([hidden])').tap();
          await page.locator('#reader[data-flight-state="reading"]').waitFor();
          assert.equal(await page.locator('#reader-title').innerText(),question);
          await page.locator('#close-reader').tap();
          await page.locator('#reader').waitFor({state:'hidden'});
          await page.locator('#back-up').tap();
          await settled(page,1);
          assert.ok(await folder.evaluate((node,original)=>node===original,original));
          await original.dispose();
        }
      }
      await page.locator('#back-up').tap();
      await settled(page,0);
    }
    for (const [category,groups] of Object.entries(pockets)) {
      for (const topic of groups.flat()) {
        await page.goto(entry+'#'+category+'/'+topic);
        await settled(page,2);
        const actual=await page.locator(deck).evaluate(el=>el.closest('.dw-folder').dataset.topic);
        assert.equal(actual,topic);
      }
    }
    const legacy=new URL(entry);
    legacy.searchParams.set('fresh','1');
    legacy.hash='career/role/village-notebook';
    await page.goto(legacy.href);
    await page.locator('#reader[data-flight-state="reading"]').waitFor();
    assert.equal(await page.locator('#reader-title').innerText(),'接过前任的工作笔记');
    await page.locator('#close-reader').tap();
    await page.locator('#reader').waitFor({state:'hidden'});
    assert.equal(new URL(page.url()).hash,'#analysis/viewpoint');
    assert.deepEqual(errors,[]);
    console.log('Verified 16 pockets, all 25 printed tabs and deep links, same-folder read/return and a legacy question URL on a 390×763 device surface.');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
