'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const searchPaths = [__dirname];
const npxCache = path.join(os.homedir(), '.npm', '_npx');
if (fs.existsSync(npxCache)) {
  searchPaths.push(...fs.readdirSync(npxCache).map(key => path.join(npxCache, key)));
}
const packageFile = require.resolve('playwright/package.json', {paths:searchPaths});
const {chromium} = require(path.dirname(packageFile));
const core = require.resolve('playwright-core/package.json', {paths: [path.dirname(packageFile)]});
const {PNG} = require(path.join(path.dirname(core), 'lib/utilsBundle'));
const url = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';
const dist = (p,q) => Math.hypot(p.x-q.x, p.y-q.y);
const span = numbers => Math.max(...numbers) - Math.min(...numbers);

async function measureSetup(page) {
  await page.evaluate(() => {
    const el = selector => document.querySelector(selector);
    const box = element => {
      const r = element.getBoundingClientRect();
      return {x:r.x+r.width/2, y:r.y+r.height/2};
    };
    // Three invisible points map tab motion back into the tray's coordinate
    // system, independently of any scale, tilt and rotation of the entire tray.
    const points = [[0,0], [300,0], [0,300]].map(([x,y]) => {
      const marker = document.createElement('i');
      marker.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
      marker.style.left = x+'px'; marker.style.top = y+'px';
      el('.dw-case').append(marker);
      return marker;
    });
    const tabs = [...document.querySelectorAll('.dw-folder-tab')];
    function sample() {
      const [o,a,b] = points.map(box);
      const ax=a.x-o.x, ay=a.y-o.y, bx=b.x-o.x, by=b.y-o.y, det=ax*by-ay*bx;
      function local(p) {
        const x=p.x-o.x, y=p.y-o.y;
        return {x:300*(x*by-y*bx)/det, y:300*(ax*y-ay*x)/det};
      }
      const card = el('.sd-card');
      const origin = el('.dw-shake-source .sd-registration');
      return {
        at:performance.now(), camera:box(el('.dw-camera')), header:box(el('#view-title')),
        tray:box(el('.dw-case')), angle:Math.atan2(ay,ax), tabs:tabs.map(box),
        local:tabs.map(tab=>local(box(tab))), state:el('#shake-draw-layer').dataset.state,
        inPocket:!!card?.closest('.dw-folder'), flying:card?.parentElement===el('#shake-draw-layer'),
        paper:card?box(card):null, registration:origin?box(origin):null,
        chosen:card?.dataset.question
      };
    }
    let recording = false;
    window.shakeQA = {
      sample, start() {
        recording=true;
        this.frames=[];
        const tick=() => {
          if(!recording)return;
          this.frames.push(sample());requestAnimationFrame(tick);
        };
        tick();
      }, stop() {recording=false;return this.frames;}
    };
  });
}

async function assertInitiallyCovered(page) {
  const rect = await page.locator('.sd-card').boundingBox();
  assert.ok(rect?.width>50);
  const clip = {x:Math.floor(rect.x)-2,y:Math.floor(rect.y)-2,
    width:Math.ceil(rect.width)+4,height:Math.ceil(rect.height)+4};
  // A bright diagnostic ink stays behind the same physical clip and boards.
  // Counting colored pixels avoids false positives from text antialiasing.
  const ink=await page.addStyleTag({content:`
    .sd-card{background:#ff00ce !important;border-color:#ff00ce !important;box-shadow:none !important}
    .sd-card>*{visibility:hidden !important}
  `});
  const pixels=PNG.sync.read(await page.screenshot({clip})).data;
  await ink.evaluate(el=>el.remove());
  let exposed=0;
  for(let p=0;p<pixels.length;p+=4) {
    if(pixels[p]>pixels[p+1]+70 && pixels[p+2]>pixels[p+1]+45)exposed++;
  }
  assert.ok(exposed<12,`paper visible on first shake frame (${exposed} pixels)`);
}

async function scenario(page) {
  const freshState=()=>page.evaluate(()=>window.shakeQA.sample());
  const before=await freshState();
  await page.evaluate(()=>window.shakeQA.start());
  const shake=page.getByRole('button',{name:'摇一摇',exact:true});
  await shake.click();
  const initial=await freshState();
  assert.ok(initial.inPocket && !initial.flying);
  await assertInitiallyCovered(page);
  await page.locator('#shake-draw-layer[data-state="landed"]').waitFor({state:'attached'});
  const frames=await page.evaluate(()=>window.shakeQA.stop());
  const sounds=await page.evaluate(()=>window.shakeSounds);
  assert.equal(sounds.length,2,'expected a shake followed by a single landing sound');
  assert.ok(sounds[0].duration>sounds[1].duration);
  assert.ok(Math.abs(sounds[1].when-sounds[0].when-1410)<45,'landing sound missed the paper');
  const firstAir=frames.findIndex(frame=>frame.flying);
  assert.ok(firstAir>3,'the paper was never registered in its folder before release');
  const inPocket=frames.slice(0,firstAir).filter(frame=>frame.inPocket);
  const inAir=frames.slice(firstAir).filter(frame=>frame.state==='drawing');
  const minX=Math.min(...inPocket.map(f=>f.tray.x-before.tray.x));
  const maxX=Math.max(...inPocket.map(f=>f.tray.x-before.tray.x));
  const angleSpan=span(inPocket.map(f=>f.angle))*180/Math.PI;
  assert.ok(minX < -2 && maxX > 2 && angleSpan>2,
    'the whole tray must swing in both directions before release: '+JSON.stringify({minX,maxX,angleSpan}));
  const localTravel=[], screenTravel=[];
  for(let i=0;i<before.tabs.length;i++) {
    const deltas=inPocket.map(f=>f.tabs[i].x-before.tabs[i].x);
    screenTravel.push(span(deltas));
    assert.ok(Math.min(...deltas)<-.8 && Math.max(...deltas)>.8,'folder '+i+' did not swing with the tray');
    localTravel.push(Math.max(...inPocket.map(f=>dist(f.local[i],before.local[i]))));
  }
  assert.ok(localTravel.filter(travel=>travel>1).length>before.tabs.length/2,
    'the files appear glued to the tray '+JSON.stringify(localTravel));
  assert.ok(Math.max(...frames.map(f=>dist(f.camera,before.camera)))<.1,'camera shook');
  assert.ok(Math.max(...frames.map(f=>dist(f.header,before.header)))<.1,'header shook');
  assert.ok(inAir.length>3 && span(inAir.map(f=>f.tray.x))>1,'tray stopped instantly on release');
  assert.ok(span(inAir.map(f=>f.paper.y))>65,'paper did not fall');
  const lastBound=frames[firstAir-1], release=frames[firstAir];
  const handoff=dist(lastBound.paper,release.paper);
  const beforeLip=frames[firstAir-2].paper, afterLip=frames[firstAir+1].paper;
  const vx=lastBound.paper.x-beforeLip.x, vy=lastBound.paper.y-beforeLip.y;
  const wx=afterLip.x-release.paper.x, wy=afterLip.y-release.paper.y;
  assert.ok(vx*wx+vy*wy>0,'paper changed direction as soon as it left the slot');
  assert.ok(dist(release.tray,lastBound.tray)>.5,'release happened from a stationary tray');
  assert.ok(dist(release.paper,release.registration)<12,'release missed the moving folder');
  assert.ok(release.chosen===initial.chosen && handoff<30,'wrong or discontinuous card at release: '+handoff);
  const landed=await freshState();
  assert.equal(landed.state,'landed');
  assert.ok(dist(landed.tray,before.tray)<.1);
  const card=page.locator('#shake-draw-layer .sd-card');
  const title=await card.locator('.sd-card__title').innerText();
  const paperRect=await card.boundingBox(),caseRect=await page.locator('.dw-case').boundingBox();
  assert.ok(paperRect.y>=caseRect.y+caseRect.height-1,'card did not land below case');
  await card.click();
  await page.locator('#reader[data-flight-state="reading"]').waitFor();
  assert.equal(await page.locator('#reader-title').innerText(),title);
  await page.evaluate(()=>window.shakeQA.start());
  await page.getByRole('button',{name:'收回题卡',exact:true}).click();
  await page.locator('#shake-draw-layer[data-state="idle"]').waitFor({state:'attached'});
  const returning=await page.evaluate(()=>window.shakeQA.stop());
  assert.ok(returning.some(f=>f.state==='refiling'));
  assert.ok(returning.every(f=>dist(f.tray,before.tray)<.15),'putting the paper away shook the tray again');
  assert.equal((await freshState()).state,'idle');
  assert.equal(await page.locator('.sd-card').count(),0);
  await shake.click();
  assert.equal((await freshState()).state,'drawing');
  await page.evaluate(()=>{location.hash='org';});
  await page.locator('#phone[data-page="1"][data-settled="true"]').waitFor();
  assert.equal(await page.locator('.sd-card').count(),0,'leaving during a shake retained loose paper');
  await page.evaluate(()=>{location.hash='';});
  await page.locator('#phone[data-page="0"][data-settled="true"]').waitFor();
  const home=await freshState();
  assert.ok(dist(home.tray,before.tray)<.1 && home.tabs.every((p,i)=>dist(p,before.tabs[i])<.2),
    'cancelled shake left the tray or folders out of place '+JSON.stringify({home:home.tray,initial:before.tray,furthest:Math.max(...home.tabs.map((p,i)=>dist(p,before.tabs[i])))}));
  console.log(JSON.stringify({folders:before.tabs.length,firstAirMs:Math.round(release.at-inPocket[0].at),
    trayTravelPx:+(maxX-minX).toFixed(1),rotationDegrees:+angleSpan.toFixed(1),
    leastFolderTravelPx:+Math.min(...screenTravel).toFixed(1),
    maxRelativeFolderTravel:+Math.max(...localTravel).toFixed(1),handoffPx:+handoff.toFixed(1)}));
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome'});
  try {
    const errors=[];
    const page=await browser.newPage({viewport:{width:1040,height:910}});
    page.on('pageerror',err=>errors.push(String(err)));
    await page.addInitScript(()=>{
      window.shakeSounds=[];
      const start=AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start=function(when){
        if(this.buffer?.duration>.1) {
          window.shakeSounds.push({duration:this.buffer.duration,
            when:performance.now()+((when || this.context.currentTime)-this.context.currentTime)*1000});
        }
        return start.apply(this,arguments);
      };
    });
    await page.goto(url,{waitUntil:'networkidle'});
    await measureSetup(page);await scenario(page);
    await page.emulateMedia({reducedMotion:'reduce'});
    const initial=await page.evaluate(()=>window.shakeQA.sample());
    await page.evaluate(()=>{window.shakeSounds=[];});
    await page.evaluate(()=>window.shakeQA.start());
    await page.getByRole('button',{name:'摇一摇',exact:true}).click();
    await page.locator('#shake-draw-layer[data-state="landed"]').waitFor({state:'attached'});
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    const frames=await page.evaluate(()=>window.shakeQA.stop());
    assert.equal(frames.at(-1).state,'landed');
    assert.ok(frames.every(frame=>dist(frame.tray,initial.tray)<.2),'shake runs with reduced motion');
    assert.equal(await page.evaluate(()=>window.shakeSounds.length),1,'reduced motion played the rocking sound');
    await page.getByRole('button',{name:'关闭题匣音效'}).click();
    await page.getByRole('button',{name:'摇一摇',exact:true}).click();
    await page.locator('#shake-draw-layer[data-state="landed"]').waitFor({state:'attached'});
    assert.equal(await page.evaluate(()=>window.shakeSounds.length),1,'muted drawing emitted sound');
    assert.deepEqual(errors,[]);
    console.log('PASS: contained start, whole tray and loose folders, release, landing, reader, quiet refile, cancellation and reduced motion.');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
