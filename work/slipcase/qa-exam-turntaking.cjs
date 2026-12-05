'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const pageMarkup = `<!doctype html><html lang="zh"><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/screen.css"><link rel="stylesheet" href="/exam-room.css">
<style>#phone,#phone.er-landscape{width:100%;height:100%;position:absolute;inset:0;border:0;border-radius:0;transform:none}.sr-only{position:absolute;clip-path:inset(50%)}</style>
<div id="phone"><section id="exam-room" hidden></section></div><script src="/exam-room.js"></script>
<script>
const first = {id:'one',title:'接待安排',paragraphs:['第一项安排。','第二项安排。']};
const second = {id:'two',title:'到站时间',paragraphs:['团队提前到站。']};
const results={revealed:[],checks:[],finished:[],exits:0,creates:0,permissions:0};
const evidence=()=>({version:1,quietStatus:'unavailable',transcriptStatus:'unavailable',durationMs:0,events:[]});
window.createRecordingEvidence=evidence;
const exam=createExamRoom({
  host:document.querySelector('#exam-room'),onReveal:q=>results.revealed.push(q.id),onExit:()=>results.exits++,
  onCheckpoint:async answers=>{
    results.checks.push(answers.map(a=>a.questionId));
    if(window.failCheckpoint) {window.failCheckpoint=false;throw Error('first write failed');}
    window.saved=answers;
  },
  onFinish:async answers=>results.finished.push(answers.map(a=>({id:a.questionId,text:a.transcript,
    bytes:a.audio?.size||0,mime:a.audio?.type,interrupted:a.interrupted===true,duration:a.duration})))
});
function nativeMic() {
  window.practiceRecorder={
    authorize:async()=>{results.permissions++;if(window.denied) throw Error('请允许麦克风');},
    create:interrupt=>{
      results.creates++;
      const handle={state:'starting'};
      handle.ready=new Promise(resolve=>{window.startCapture=()=>{handle.state='recording';resolve();};});
      handle.stop=async()=>{handle.state='inactive';return new Blob(window.empty ? []:['original recorded audio'],{type:'audio/mp4'});};
      window.interrupt=interrupt;return handle;
    }
  };
}
</script></html>`;

async function run() {
  const server=http.createServer((req,res)=>{
    const file=req.url.slice(1);
    if (['screen.css','exam-room.js','exam-room.css'].includes(file)) {
      res.setHeader('Content-Type',file.endsWith('.css') ? 'text/css' : 'text/javascript');
      res.end(fs.readFileSync(path.join(__dirname,file)));
    } else if (file==='reading.mp4') {
      res.setHeader('Content-Type','video/mp4');
      fs.createReadStream(path.join(__dirname,'art/readings/peak-parking.mp4')).pipe(res);
    } else if (file==='') {
      res.setHeader('Content-Type','text/html; charset=UTF-8');res.end(pageMarkup);
    } else {res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  try {
    const context=await browser.newContext({permissions:['microphone'],reducedMotion:'reduce'});
    const page=await context.newPage();
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const phase=name=>page.locator('#exam-room[data-state="'+name+'"]').waitFor({state:'attached'});
    const press=act=>page.locator('#exam-room [data-act="'+act+'"]:visible').click();
    const visibleControl=async act=>{
      const hit=await page.locator('[data-act="'+act+'"]:visible').evaluate(button=>{
        const r=button.getBoundingClientRect();
        return r.height>=40 && r.top>=0 && r.bottom<=innerHeight+1 &&
          r.left>=0 && r.right<=innerWidth+1 && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      });
      assert.ok(hit,'The '+act+' control must fit and accept taps');
    };
    await page.goto(url);
    await page.clock.install();
    await page.evaluate(()=>{nativeMic();window.denied=true;exam.open({mode:'practice',questions:[first]});});
    await press('sit');await phase('ready');
    assert.equal(await page.evaluate(()=>results.permissions),0);
    await page.clock.fastForward(25_000);
    assert.match(await page.locator('.er-clock').innerText(),/03:35/);
    for(const [width,height] of [[320,568],[390,844],[844,390],[1024,768],[1440,900]]) {
      await page.setViewportSize({width,height});await visibleControl('answer');
    }
    await press('answer');await phase('arming');
    assert.match(await page.locator('.er-message').innerText(),/麦克风/);
    await page.clock.fastForward(30_000);
    await page.evaluate(()=>{window.denied=false;});
    await press('retry-audio');
    await page.evaluate(()=>window.startCapture());await phase('answer');
    assert.equal(await page.evaluate(()=>results.creates),1);
    assert.match(await page.locator('.er-clock').innerText(),/03:3[45]/);
    assert.match(await page.locator('.er-answer-method').innerText(),/正在录音/);
    await page.setViewportSize({width:844,height:390});await visibleControl('finish');
    await page.clock.fastForward(2500);
    assert.match(await page.locator('.er-recorded-duration').innerText(),/00:02/);
    await page.evaluate(()=>{document.querySelector('[data-act=finish]').click();document.querySelector('[data-act=finish]')?.click();});
    await phase('closed');
    assert.equal(await page.evaluate(()=>results.finished.length),1);
    assert.ok(await page.evaluate(()=>results.finished[0][0].bytes>0));
    console.log('Practice: explicit start, permission retry, elapsed time, five screen sizes, one original recording.');

    await page.reload();
    await page.evaluate(()=>{nativeMic();window.practiceQuestionAssets={one:{film:'/missing.mp4'}};exam.open({mode:'practice',questions:[first]});});
    await phase('reading');
    await page.getByRole('button',{name:'看题纸继续'}).click();await phase('ready');
    assert.equal(await page.locator('.er-reading-media').count(),0);
    assert.equal(await page.evaluate(()=>results.creates),0);
    await press('answer');await page.evaluate(()=>window.startCapture());await phase('answer');
    await page.evaluate(()=>{window.empty=true;});await press('finish');await phase('arming');
    assert.match(await page.locator('.er-message').innerText(),/没有保存到声音/);
    assert.equal(await page.evaluate(()=>results.finished.length),0);
    await press('retry-audio');await page.evaluate(()=>{window.empty=false;window.startCapture();});await phase('answer');
    await page.evaluate(()=>window.interrupt());await phase('closed');
    assert.ok(await page.evaluate(()=>results.finished[0][0].interrupted && results.finished[0][0].bytes>0));
    console.log('Missing video, empty capture and native interruption recover with the correct state.');

    const film=await context.newPage();
    await film.goto(url);
    await film.evaluate(()=>{
      nativeMic();
      window.practiceQuestionAssets={one:{film:'/reading.mp4',speechEnd:1.5}};
      const begin=document.createElement('button');
      begin.id='start-film';
      begin.onclick=()=>{begin.remove();exam.open({mode:'practice',questions:[first]});};
      document.body.append(begin);
    });
    await film.locator('#start-film').evaluate(button=>Object.assign(button.style,{position:'fixed',zIndex:99,width:'80px',height:'80px'}));
    await film.locator('#start-film').click();
    await film.waitForFunction(()=>document.querySelector('.er-reading-media')?.currentTime>0.1);
    await film.locator('#exam-room[data-state=ready]').waitFor();
    assert.equal(await film.locator('video.er-reading-media').count(),0);
    assert.equal(await film.evaluate(()=>results.creates),0);
    console.log('Actual question video stopped at the examiner’s last cue; microphone still off.');
    await film.close();

    await page.reload();
    await page.evaluate(()=>{nativeMic();window.failCheckpoint=true;exam.open({mode:'mock',questions:[first,second]});});
    await press('type');await press('sit');await phase('prepare');
    await page.clock.fastForward(56_000);
    assert.match(await page.locator('.er-stage-label').innerText(),/4 秒后开始作答/);
    await page.clock.fastForward(4000);await phase('answer');
    assert.equal(await page.locator('.er-clock').innerText(),'03:00');
    await page.evaluate(()=>{
      Object.defineProperty(visualViewport,'height',{configurable:true,value:240});
      visualViewport.dispatchEvent(new Event('resize'));
    });
    const finishBottom=await page.locator('[data-act=finish]').evaluate(b=>b.getBoundingClientRect().bottom);
    assert.ok(finishBottom<=240,'Soft keyboard must leave the submit button visible');
    await page.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'));});
    await page.getByRole('textbox',{name:'完整作答'}).fill('第一题的回答');
    await press('finish');await phase('save-error');
    assert.deepEqual(await page.evaluate(()=>results.revealed),['one']);
    await press('retry-save');await phase('prepare');
    assert.deepEqual(await page.evaluate(()=>results.checks),[['one'],['one']]);
    await press('exit');await press('quit');await phase('closed');
    await page.evaluate(()=>exam.open({mode:'mock',questions:[first,second],completedAnswers:window.saved}));
    await press('type');await press('sit');await phase('prepare');
    assert.match(await page.locator('.er-paper').innerText(),/02 \/ 02/);
    await press('answer');await phase('answer');
    await page.getByRole('textbox',{name:'完整作答'}).fill('第二题的回答');
    await press('finish');await phase('closed');
    assert.deepEqual(await page.evaluate(()=>results.finished[0].map(a=>a.text)),['第一题的回答','第二题的回答']);
    console.log('Mock: countdown, per-question save, storage failure retry, resume and both answers preserved.');

    // Use Chrome’s MediaRecorder and media container for the browser path.
    const real=await context.newPage();real.on('pageerror',e=>errors.push(e.message));await real.goto(url);
    await real.evaluate(()=>exam.open({mode:'practice',questions:[first]}));
    await real.locator('[data-act=sit]').click();await real.locator('[data-act=answer]').click();
    await real.locator('#exam-room[data-state=answer]').waitFor();
    await real.waitForTimeout(1100);
    await real.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await real.locator('#exam-room[data-state=closed]').waitFor({state:'attached'});
    const captured=await real.evaluate(()=>results.finished[0][0]);
    assert.ok(captured.bytes>100 && captured.mime.startsWith('audio/') && captured.interrupted);
    const bridge=await context.newPage();
    await bridge.goto(url);
    await bridge.evaluate(()=>{
      window.windowReplies={reads:0,releases:0};
      window.fetch=async()=>{
        if (++windowReplies.reads===1) throw Error('short local read');
        return new Response(new Blob(['original AAC bytes'],{type:'audio/mp4'}));
      };
      window.PracticeDevice={microphone:(action,call,take)=>queueMicrotask(()=>{
        if(action==='release') windowReplies.releases++;
        window.practiceMicReply(call,action!=='release',take);
      })};
    });
    await bridge.addScriptTag({path:path.resolve(__dirname,'../../android/runtime.js')});
    const transfer=await bridge.evaluate(async()=>{
      configurePractice({});
      const take=practiceRecorder.create(()=>{});
      await take.ready;
      const [first,second]=await Promise.all([take.stop(),take.stop()]);
      return [await first.text(),first===second,windowReplies.reads,windowReplies.releases];
    });
    assert.deepEqual(transfer,['original AAC bytes',true,2,1]);
    assert.deepEqual(errors,[]);
    console.log('Android bridge retained the same original on transient local read and cache cleanup failure.');
    console.log('Browser microphone: original audio saved on backgrounding ('+captured.mime+', '+captured.bytes+' bytes).');
  } finally {await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
