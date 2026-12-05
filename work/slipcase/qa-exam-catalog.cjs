'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const site=path.resolve(process.argv[2] || path.join(__dirname,'../../outputs/mobile-release/slipcase'));
const mime={html:'text/html; charset=UTF-8',js:'text/javascript',css:'text/css',webp:'image/webp',woff2:'font/woff2'};

async function run() {
  const server=http.createServer((req,res)=>{
    const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
    const file=path.resolve(site,name);
    if (!file.startsWith(site+path.sep) || !fs.statSync(file,{throwIfNoEntry:false})?.isFile()) {res.writeHead(404);res.end();return;}
    res.setHeader('Content-Type',mime[path.extname(file).slice(1)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  try {
    const context=await browser.newContext({permissions:['microphone'],reducedMotion:'reduce',viewport:{width:1024,height:768}});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
    const page=await context.newPage();page.setDefaultTimeout(8000);
    const failures=[];page.on('pageerror',e=>failures.push(e.message));
    await page.goto(origin);
    const qs=await page.evaluate(()=>[...window.ginkgoQuestions.values()].map(q=>({id:q.id,title:q.title})));
    assert.ok(qs.length>0);
    const times=[];
    const stage=name=>page.locator('#exam-room[data-state="'+name+'"]');
    const act=a=>page.locator('#exam-room [data-act="'+a+'"]:visible');
    for (const input of ['text','audio']) {
      for (const q of qs) {
        await page.goto(origin);
        const row=page.locator('.lh-row').filter({has:page.getByText(q.title,{exact:true})});
        await row.locator('summary').click();
        await row.getByRole('button',{name:'练习这道题'}).click();
        // Bundles with question films may enter reading without the seating screen.
        if (await stage('seat').count()) {
          if (input==='text') await act('type').click();
          await act('sit').click();
        }
        await page.waitForFunction(()=>['reading','ready'].includes(document.querySelector('#exam-room').dataset.state));
        if (await stage('reading').count()) await act('skip-reading').click();
        if (input==='text' && await act('choose-text').count()) await act('choose-text').click();
        else await act('answer').click();
        await stage('answer').waitFor();
        if (input==='text') await page.getByRole('textbox',{name:'完整作答'}).fill('针对'+q.title+'，我会先了解情况，再具体安排。');
        else await page.waitForTimeout(550);
        const start=Date.now();
        await act('finish').click();
        await page.locator('#practice-journal:visible').waitFor();
        times.push(Date.now()-start);
      }
    }
    await page.reload();
    const saved=await page.evaluate(async()=>{
      const sessions=await window.createPracticeStore(ginkgoCatalog).list();
      return sessions.flatMap(s=>s.attempts.map(a=>({id:a.questionId,input:a.input,bytes:a.audio?.size,text:a.transcript})));
    });
    assert.equal(saved.length,qs.length*2);
    for (const q of qs) {
      const answers=saved.filter(a=>a.id===q.id);
      assert.equal(answers.length,2);
      assert.ok(answers.some(a=>a.input==='text' && a.text.includes(q.title)));
      assert.ok(answers.some(a=>a.input==='audio' && a.bytes>100));
    }
    assert.deepEqual(failures,[]);
    times.sort((a,b)=>a-b);
    console.log(qs.length+' questions, '+saved.length+' recordings/text answers committed and present after reload. End-to-journal times (headless Chrome, ms) '+times.join(', '));
  } finally {await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
