'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';
const questions = [
  ['xj0437', '计划组织', '调查研究', '我会先核实现有服务清单，再分片入户了解居民对育儿和养老服务的具体需求。'],
  ['xj1000', '综合分析', '社会现象', '保障粮食安全既要守住耕地，也要重视农户收益和生产服务。'],
  ['xj1002', '人际关系', '群众沟通', '我会分别听取骑手、物业和居民的意见，商量双方都能接受的通行办法。'],
  ['xj0999', '应急应变', '突发事件处置', '我会先确认险情和人员位置，优先组织需要帮助的群众转移，逐户核对是否安全到达。']
];

async function openCard(page, id, category, topic) {
  await page.goto(entry);
  await page.getByRole('button', {name:category, exact:true}).click();
  const folder = page.getByRole('button', {name:topic, exact:true});
  await page.locator('#phone[data-page="1"][data-settled="true"]').waitFor();
  assert.ok(await folder.isVisible(), 'The topic must be immediately available in its pocket: ' + topic);
  await folder.click();
  await page.locator('#phone[data-settled="true"]').waitFor();
  await page.getByRole('combobox', {name:'按题号选题'}).selectOption(id);
  await page.locator('#reader-title').waitFor();
  assert.equal(await page.locator('#reader-title').innerText(), category + Number(id.slice(2)));
}

async function checkTable(container) {
  if (!await container.evaluate(details => details.open)) await container.locator('summary').click();
  await container.locator('table').waitFor({state:'visible'});
  assert.deepEqual(await container.locator('th').allTextContents(), ['服务项目','居民需求度','社区覆盖率','居民满意度']);
  assert.equal(await container.locator('tbody tr').count(),4);
  assert.deepEqual(await container.locator('tbody tr').nth(2).locator('td').allTextContents(),
    ['育儿服务','高（80%）','低（25%）','低（25%）']);
}

async function run() {
  const browser = await chromium.launch({channel:'chrome', args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  try {
    const context = await browser.newContext({permissions:['microphone'], reducedMotion:'reduce'});
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors = [], evaluations = [];
    let recordings = 0;
    page.on('pageerror', e => errors.push(e.message));
    // Exercise real MediaRecorder and IndexedDB, intercept every service request.
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/health') return route.fulfill({json:{service:'slipcase-shanghai'}});
      if (url.pathname === '/api/transcribe') {
        assert.ok(route.request().postDataBuffer()?.length > 100);
        recordings++;
        const text = questions[0][3];
        return route.fulfill({json:{text, segments:[{start:0,end:0.5,text}]}});
      }
      if (url.pathname === '/evaluate') {
        assert.equal(url.port, '45473');
        evaluations.push(route.request().postDataJSON());
        return route.fulfill({status:400, json:{code:'unsupported_question',error:'题库中没有这道题的评分标准。'}});
      }
      if (url.origin !== new URL(entry).origin) {
        errors.push('Unmocked service request: ' + url.href);
        return route.abort();
      }
      return route.continue();
    });
    for (const [id, category, topic, answer] of questions) {
      const voice = id === 'xj0437';
      await openCard(page,id,category,topic);
      if (voice) await checkTable(page.locator('#reader-material'));
      await page.getByRole('button',{name:'开始面试',exact:true}).click();
      await page.getByRole('button',{name:voice ? '录音作答' : '文字作答',exact:true}).click();
      await page.getByRole('button',{name:'进入考场',exact:true}).click();
      await page.locator('#exam-room[data-state=ready]').waitFor();
      await page.getByRole('button',{name: voice ? '开始录音' : '开始文字作答',exact:true}).click();
      await page.locator('#exam-room[data-state=answer]').waitFor();
      if (voice) {
        await checkTable(page.locator('.er-material'));
        assert.equal(await page.locator('.er-answer-method').innerText(),'正在录音');
        await page.waitForTimeout(800);
      } else {
        await page.getByRole('textbox',{name:'完整作答'}).fill(answer);
      }
      await page.getByRole('button',{name:'完成作答',exact:true}).click();
      await page.locator('.pr-coach[data-coach-state="self-review"]').waitFor();
      assert.match(await page.locator('.pr-coach').innerText(), /在线服务尚未同步本题的评分标准/);
      await page.getByRole('button',{name:'对照四项标准'}).click();
      const sheet=page.getByRole('dialog',{name:'题型自评标准',exact:true});
      const criteria=await page.evaluate(id => window.practiceQuestionAssets[id].criteria,id);
      assert.equal(criteria.length,4);
      for (const [i,criterion] of criteria.entries()) {
        const standard=sheet.locator('.pr-standard').nth(i);
        assert.equal(await standard.locator('summary').innerText(),criterion.label);
        await standard.locator('summary').click();
        assert.deepEqual(await standard.locator('dt').allInnerTexts(),['0 档','1 档','2 档','3 档']);
        assert.deepEqual(await standard.locator('dd').allInnerTexts(),Object.values(criterion.levels));
      }
      const original = sheet.locator('.pr-disclosure');
      await original.locator('summary').click();
      assert.ok((await original.innerText()).includes(answer));
      if (voice) await original.locator('audio[controls]').waitFor();
      await sheet.getByRole('button',{name:'关闭',exact:true}).click();
      console.log(id + ' ' + category + ' passed');
    }
    await page.reload();
    const attempts = await page.evaluate(async () => {
      const sessions = await window.createPracticeStore(window.ginkgoCatalog).list();
      return sessions.flatMap(s => s.attempts.map(a => ({
        id:a.questionId, transcript:a.transcript, input:a.input, bytes:a.audio?.size || 0, prompt:a.prompt
      })));
    });
    assert.deepEqual(attempts.map(a => a.id),questions.map(q => q[0]));
    assert.deepEqual(attempts.map(a => a.transcript),questions.map(q => q[3]));
    assert.deepEqual(attempts.map(a => a.input),['audio','text','text','text']);
    assert.ok(attempts[0].bytes>100 && attempts[0].prompt.includes('育儿服务'));
    assert.deepEqual(evaluations.map(e => [e.questionId,e.transcript]),questions.map(q => [q[0],q[3]]));
    assert.equal(recordings,1);
    assert.deepEqual(errors,[]);
    console.log('Saved all four attempts after reload, including the original audio and table.');
  } finally { await browser.close(); }
}

run().catch(error => {console.error(error); process.exitCode=1;});
