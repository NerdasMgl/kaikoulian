/* Real Chrome capture check for an isolated, dedicated HTTPS review desk.
   node expert_capture_smoke.cjs --base https://host/trial --links /private/roles.json
   The input JSON contains { "uploader": "<private entry URL>" }. Credentials aren't printed. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {parseArgs} = require('node:util');

const {values: options} = parseArgs({options: {
  base: {type: 'string'}, links: {type: 'string'}, mic: {type: 'string'},
  headed: {type: 'boolean'}, 'localhost-spki': {type: 'string'},
  'allow-existing-test-data': {type: 'boolean'},
}});
function playwright() {
  try { return require('playwright'); } catch {
    return require(path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
  }
}
function wavSeconds(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.toString('ascii', 8, 12), 'WAVE');
  let rate, bytes;
  for (let i = 12; i + 8 <= data.length;) {
    const type = data.toString('ascii', i, i + 4), n = data.readUInt32LE(i + 4);
    if (type === 'fmt ') rate = data.readUInt32LE(i + 16);
    if (type === 'data') bytes = n;
    i += 8 + n + n % 2;
  }
  const duration = bytes / rate;
  assert.ok(duration >= 2 && duration <= 45, 'Use a 2–45s Mandarin PCM WAV');
  return duration;
}
async function play(audio) {
  await audio.waitFor({state: 'visible'});
  await audio.evaluate(el => new Promise((resolve, reject) => {
    let timeout;
    function end() {
      el.pause();
      clearTimeout(timeout);
      el.removeEventListener('timeupdate', progress);
      el.removeEventListener('error', fail);
    }
    const start = el.currentTime || 0;
    function progress() {
      if (el.currentTime - start < 0.55) return;
      end();
      resolve();
    }
    function fail() { end(); reject(new Error('Audio element failed to decode or play')); }
    el.addEventListener('timeupdate', progress);
    el.addEventListener('error', fail);
    timeout = setTimeout(fail, 12000);
    el.play().catch(fail);
  }));
  return Math.round((await audio.evaluate(el => el.currentTime)) * 1000);
}
function diagnose(error) {
  console.error(String(error.message || error).replace(/\/enter\/[^\s"'?#()]+/g, '/enter/[private]'));
  process.exitCode = 1;
}
async function main() {
  assert.ok(options.base && options.links, 'Required: --base https://host/trial --links /private/test-roles.json');
  const base = new URL(options.base.replace(/\/+$/, '') + '/');
  const entry = new URL(JSON.parse(fs.readFileSync(options.links, 'utf8')).uploader);
  assert.equal(base.protocol, 'https:', 'Test requires HTTPS');
  assert.equal(entry.origin, base.origin, 'Entry belongs to a different origin');
  assert.ok(entry.pathname.startsWith(base.pathname + 'enter/'), 'Entry belongs to a different mount');
  assert.ok(!base.search && !base.hash && !base.username && !base.password);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-capture-'));
  let browser;
  try {
    const wav = options.mic ? path.resolve(options.mic) : path.join(tmp, 'student.wav');
    if (!options.mic) execFileSync('/usr/bin/say', [
      '-v', 'Tingting', '-r', '195', '-o', wav, '--file-format=WAVE', '--data-format=LEI16@44100',
      '我会先了解居民的阅读需求，再联系社区图书馆，组织志愿者开展读书活动。',
    ]);
    const duration = wavSeconds(wav);
    const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-audio-capture=' + wav];
    if (options['localhost-spki']) {
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'Local certificate exceptions require loopback');
      const spki = fs.readFileSync(options['localhost-spki'], 'utf8').trim();
      assert.match(spki, /^[A-Za-z0-9+/]{43}=$/);
      args.push('--ignore-certificate-errors-spki-list=' + spki);
    }
    browser = await playwright().chromium.launch({channel: 'chrome', headless: !options.headed, args});
    const context = await browser.newContext({locale: 'zh-CN', viewport: {width: 1180, height: 860}});
    await context.grantPermissions(['microphone'], {origin: base.origin});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.name + ': ' + e.message));
    page.setDefaultTimeout(25000);
    const id = crypto.randomBytes(4).toString('hex').toUpperCase();
    const student = '验收考生-' + id;
    const tag = '【页面验收 ' + id + '】';

    const fixture = await context.newPage();
    const png = await fixture.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1080; c.height = 310;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#151515'; ctx.font = '48px sans-serif';
      ctx.fillText('社区准备举办读书活动。', 54, 110);
      ctx.fillText('请说明活动的组织步骤。', 54, 205);
      return c.toDataURL('image/png').split(',')[1];
    });
    await fixture.close();

    let phase = '访问专家入口';
    const step = value => { phase = value; console.error('检查 ' + value); };
    const post = (suffix, timeout = 30000) => page.waitForResponse(r =>
      r.url() === new URL(suffix, base).href && r.request().method() === 'POST', {timeout});
    const state = () => page.evaluate(async url => {
      const r = await fetch(url, {headers: {'X-Desk-Role': 'uploader'}, cache: 'no-store'});
      if (!r.ok) throw new Error('读取工作台 HTTP ' + r.status);
      return r.json();
    }, new URL('api/state', base).href);
    try {
      await page.goto(entry.href, {waitUntil: 'domcontentloaded'});
      await page.locator('#workspace').waitFor({state: 'visible'});
      assert.equal(new URL(page.url()).origin, base.origin);
      assert.equal(new URL(page.url()).pathname, base.pathname + 'uploader');
      const capabilities = await page.evaluate(() => ({
        secure: isSecureContext && location.protocol === 'https:',
        microphone: typeof navigator.mediaDevices?.getUserMedia === 'function',
        recorder: typeof MediaRecorder === 'function',
      }));
      assert.ok(Object.values(capabilities).every(Boolean), 'HTTPS, getUserMedia and MediaRecorder required');
      const before = await state();
      assert.equal(before.role, 'uploader');
      if (!options['allow-existing-test-data'])
        assert.ok(before.questions.every(q => q.body.includes('【页面验收 ')), 'Unrecognized preexisting data. Verify this is the isolated trial before using --allow-existing-test-data.');

      step('拍题上传与服务端中文识别');
      await page.locator('#studio-nav [data-route=work]').click();
      await page.locator('#expert-work [data-exp=entry]').click();
      await page.locator('#import-form select[name=category]').selectOption('计划组织');
      const photo = page.locator('#question-photo');
      assert.equal(await photo.getAttribute('capture'), 'environment');
      const ocrResponse = post('api/questions/ocr', 95000);
      await photo.setInputFiles({name: '社区阅读题.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')});
      const ocr = await ocrResponse;
      assert.ok(ocr.ok(), 'OCR HTTP ' + ocr.status());
      const raw = (await ocr.json()).text || '';
      const recognized = raw.replace(/\s/g, '');
      assert.ok(recognized.includes('读书活动') && recognized.includes('组织步骤'), 'OCR did not recognize both Chinese question phrases');
      const body = page.locator('#single-body');
      await page.waitForFunction(expected => document.querySelector('#single-body')?.value.replace(/\s/g, '') === expected, recognized);
      await body.fill((await body.inputValue()) + '\n' + tag);
      const savedQuestion = post('api/questions');
      await page.getByRole('button', {name: '保存题目', exact: true}).click();
      const qs = await savedQuestion;
      assert.ok(qs.ok(), 'Question HTTP ' + qs.status());
      const qid = (await qs.json()).ids[0];
      const q = (await state()).questions.find(q => q.id === qid);
      assert.equal(q.category, '计划组织');
      assert.ok(q.body.includes(tag) && q.body.replace(/\s/g, '').includes('组织步骤'));

      step('学生代号、网页麦克风开始和停止');
      await page.locator('#expert-question-' + qid).getByRole('button', {name:'录入作答',exact:true}).click();
      await page.getByRole('textbox', {name: '学生姓名或代号'}).fill(student);
      const record = page.locator('#answer-record');
      await record.click();
      await page.locator('#answer-record.record-on').waitFor();
      await page.waitForTimeout(Math.ceil(duration * 1000) + 400);
      const savedAnswer = post('api/questions/' + qid + '/answers', 60000);
      await record.click();
      const as = await savedAnswer;
      assert.ok(as.ok(), 'Student audio upload HTTP ' + as.status());
      const aid = (await as.json()).id;
      assert.ok(Number.isInteger(aid));
      await page.locator('#answer-record-status').filter({hasText: '原声已保存'}).waitFor();

      step('原页面试听和查看自动转写');
      const previewMs = await play(page.locator('#answer-preview audio'));
      await page.waitForFunction(() => {
        const txt = document.querySelector('#answer-transcription p')?.textContent || '';
        return ['居民', '阅读', '图书馆', '志愿者', '读书'].filter(word => txt.includes(word)).length >= 2;
      }, null, {timeout: 160000});
      const a = (await state()).questions.find(item => item.id === qid).answers.find(item => item.id === aid);
      assert.equal(a.student, student);
      assert.equal(a.transcript_status, 'ready');
      assert.equal(Boolean(a.transcript_checked), false);
      const rendered = (await page.locator('#answer-transcription p').innerText()).trim();
      assert.equal(rendered, a.transcript.trim());
      const audioURL = new URL(a.audio_url, base);
      assert.equal(audioURL.origin, base.origin);
      assert.equal(audioURL.pathname, base.pathname + 'media/uploader/answer/' + aid);
      step('服务器保存的原声与持久化复核');
      await page.getByRole('button', {name:'完成', exact:true}).click();
      await page.locator('#upload-form').waitFor({state:'hidden'});
      await page.reload();
      const row = page.locator('#expert-question-' + qid);
      await page.locator('.rk-heading').waitFor();
      const answerChoice = row.locator('[data-record-answer]');
      if (await answerChoice.count()) await answerChoice.selectOption(String(aid));
      await row.locator('.rk-recorded strong').filter({hasText:student}).waitFor();
      const serverAudio = row.locator('audio.player').filter({visible:true}).first();
      assert.equal(await serverAudio.evaluate(el => el.src), audioURL.href);
      const range = await page.evaluate(async url => {
        const r = await fetch(url, {headers: {Range: 'bytes=0-127'}, cache:'no-store'});
        return {status:r.status, mime:r.headers.get('Content-Type'), length:(await r.arrayBuffer()).byteLength};
      }, audioURL.href);
      assert.ok([200,206].includes(range.status) && /^(audio|video)\//i.test(range.mime) && range.length >= 128,
        'Saved audio HTTP/MIME/size validation failed');
      const persistedMs = await play(serverAudio);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ok:true, secureContext:capabilities.secure, ocrHTTP:ocr.status(),
        category:q.category, questionId:qid, answerId:aid, recordingUploadHTTP:as.status(),
        source:'Chrome synthetic Mandarin microphone', recordedSeconds:Number(duration.toFixed(2)),
        inDialogPlaybackMs:previewMs, serverPlaybackMs:persistedMs, mediaHTTP:range.status, mime:range.mime,
        serverASR:rendered, savedAfterReload:true}));
    } catch (error) { throw new Error(phase + '：' + error.message); }
  } finally {
    if (browser) await browser.close();
    fs.rmSync(tmp, {recursive:true, force:true});
  }
}
main().catch(diagnose);
