'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const entry = process.argv[2] || 'http://127.0.0.1:45389/slipcase/';

async function checkFilm(page, expectedPath) {
  await page.waitForFunction(path => {
    const film = document.querySelector('#exam-room video.er-reading-media');
    return document.querySelector('#exam-room').dataset.state === 'reading'
      && film?.currentSrc.endsWith('/' + path) && !film.paused && !film.muted && film.volume > 0
      && film.currentTime > 0.25 && film.getVideoPlaybackQuality().totalVideoFrames > 1
      && film.webkitAudioDecodedByteCount > 0;
  }, expectedPath);
  assert.equal(await page.getByRole('button', {name: '进入考场', exact: true}).count(), 0);
}

async function run() {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  });
  try {
    const context = await browser.newContext({permissions: ['microphone'], reducedMotion: 'reduce'});
    const page = await context.newPage();
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    await page.goto(entry);
    // The UI uses the shipped catalog, question film, rubric, annotated example,
    // and MediaRecorder. Keep only external transcription and paid reviews isolated.
    const questionId = 'peak-parking';
    const {address, assets, rubric, study} = await page.evaluate(async id => {
      const assets = window.practiceQuestionAssets[id];
      for (const category of window.ginkgoCatalog) {
        const topic = category.topics.find(topic => topic.questions.some(q => q.id === id));
        if (topic) {
          const [rubric, study] = await Promise.all([assets.rubric, assets.study].map(async path => (await fetch(path)).json()));
          return {address: '#' + [category.id,topic.id,id].join('/'), assets, rubric, study};
        }
      }
      throw new Error('Missing practice question');
    }, questionId);
    const speech = '我会按时段核对景区和居民区的车位周转，再了解周边商户同期的经营情况。';
    let transcriptions = 0, requests = 0, evaluations = 0;
    await context.route('**/api/transcribe', async route => {
      assert.ok(route.request().postDataBuffer()?.length > 0, 'A real recording must be submitted');
      transcriptions++;
      await route.fulfill({json: {text: speech, segments: [{start: 0, end: 0.7, text: speech}]}});
    });
    await context.route('**/evaluate', async route => {
      const payload = route.request().postDataJSON();
      assert.equal(payload.questionId, questionId);
      assert.equal(payload.rubricVersion, rubric.version);
      assert.equal(payload.transcript, speech);
      if (++requests <= 2) {
        await route.fulfill({status:429,json:{code:'busy',error:'正在处理其他作答，请稍后重试。'}});
        return;
      }
      evaluations++;
      const criteria = rubric.criteria.map(({id}, i) => ({
        id, level: i === 0 ? 3 : i === 1 ? 1 : null,
        reason: i === 0 ? '分时核对：指出了核对车位的办法。' : '对照不足：可以说明选择对照区域的理由。',
        quote: i === 0 ? '按时段核对景区和居民区的车位周转' : i === 1 ? '周边商户同期的经营情况' : ''
      }));
      await route.fulfill({json: {
        questionId, rubricVersion: rubric.version, provider: 'DeepSeek', model: 'isolated-fixture',
        summary: '能落到实地，但对照还有改进空间。', nextPracticeGoal: '下一遍说明如何验证。',
        nextPracticeCriterionId: criteria[1].id, criteria
      }});
    });
    await page.goto(entry + address);
    const filmRequest = page.waitForRequest(req => new URL(req.url()).pathname.endsWith('/' + assets.film));
    await page.getByRole('button', {name: '开始面试', exact: true}).click();
    await filmRequest;
    await checkFilm(page, assets.film);
    const duration = await page.locator('.er-reading-media').evaluate(film => film.duration);
    assert.ok(Math.abs(duration - assets.waitEnd) < 0.4);
    await page.locator('.er-reading-media').evaluate((film, cue) => { film.currentTime = cue - 0.4; }, assets.speechEnd);
    await page.locator('#exam-room[data-state=ready]').waitFor();
    await page.getByRole('button', {name:'开始录音',exact:true}).click();
    await page.locator('#exam-room[data-state=answer]').waitFor();
    assert.equal(await page.locator('.er-answer-method').innerText(), '正在录音');
    assert.match(await page.locator('.er-content').innerText(), /一万个车位/);
    await page.waitForTimeout(750);
    await page.getByRole('button', {name: '完成作答', exact: true}).click();
    await page.waitForSelector('.pr-coach[data-coach-state="ready"]');
    assert.match(await page.locator('.pr-strength').innerText(), /分时核对/);
    assert.match(await page.locator('.pr-improve').innerText(), /对照不足/);
    assert.equal(transcriptions, 1);
    assert.equal(requests, 3);
    assert.equal(evaluations, 1);
    const reviews = await page.evaluate(async () => {
      const stored = await window.createPracticeStore(window.ginkgoCatalog).list();
      return stored.flatMap(session => session.attempts.flatMap(attempt => attempt.coachingReviews || []));
    });
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0].questionId, questionId);
    await page.getByRole('button', {name: '答题范例', exact: true}).click();
    const example = page.getByRole('dialog', {name: '答题范例', exact: true});
    assert.equal(await example.locator('audio').getAttribute('src'), assets.exampleAudio);
    await example.locator('audio').evaluate(async audio => { await audio.play(); audio.pause(); });
    const note = study.annotations[0];
    await example.getByRole('button', {name: note.quote, exact: true}).click();
    assert.ok((await example.locator('.pr-example-note').innerText()).includes(note.why));
    await example.getByRole('button', {name: '关闭', exact: true}).click();
    await page.getByRole('button', {name: '录音与逐字稿', exact: true}).click();
    const record = page.getByRole('dialog', {name: '录音与逐字稿'});
    assert.ok((await record.innerText()).includes(speech));
    assert.equal(await record.locator('audio').count(), 1);
    await record.getByRole('button', {name: '整题再答一次', exact: true}).click();
    await checkFilm(page, assets.film);
    await page.locator('[data-act="exit"]').click();
    await page.locator('[data-act="quit"]').click();
    await page.getByRole('button', {name: '录音与逐字稿', exact: true}).click();
    await record.getByRole('button', {name: '成长记录', exact: true}).click();
    await page.getByRole('button', {name: '能力变化', exact: true}).click();
    assert.match(await page.locator('#practice-journal').innerText(), /DeepSeek 点评/);
    const village = await context.newPage();
    await village.goto(entry + '#org/events/village-run');
    const villageFilm = await village.evaluate(() => window.practiceQuestionAssets['village-run'].film);
    await village.getByRole('button', {name: '开始面试', exact: true}).click();
    await checkFilm(village, villageFilm);
    assert.deepEqual(failures, []);
    console.log('Single-tap audible playback for parking and village-run, repeat practice, recording, transcript, feedback, annotation and growth passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
