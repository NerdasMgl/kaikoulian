import assert from 'node:assert/strict';
import test from 'node:test';
import {autosaver, resumePoint} from '../static/expert.js';

test('submitting a draft waits for every pending write, including changes during an upload', async () => {
  let release;
  const gate = new Promise((done) => {
    release = done;
  });
  const writes = [];
  const writer = autosaver(async (patch, version) => {
    writes.push([patch, version]);
    if (writes.length === 1) await gate;
    return {version: String(writes.length)};
  });
  writer.queue({text: '之前的文字'}, 60000);
  const first = writer.flush();
  writer.queue({text: '最终的文字', voice: '录音'}, 60000);
  const second = writer.flush();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(writes, [
    [{text: '之前的文字'}, ''],
    [{text: '最终的文字', voice: '录音'}, '1'],
  ]);
  assert.equal(writer.version(), '2');
  assert.equal(writer.pending(), false);
});

test('a temporary network failure retains the whole draft for a retry', async () => {
  let attempts = 0;
  const writer = autosaver(async (patch, version) => {
    assert.equal(version, 'first');
    assert.deepEqual(patch, {text: '文字', voice: '语音'});
    if (!attempts++) throw Error('offline');
    return {version: 'second'};
  }, 'first');
  writer.queue({text: '文字', voice: '语音'}, 60000);
  await assert.rejects(writer.flush(), /offline/);
  assert.equal(writer.pending(), true);
  await writer.flush();
  assert.equal(writer.pending(), false);
});

test('resume prioritizes this expert’s saved draft and advances after submission', () => {
  const question = {
    id: 10,
    answers: [
      {id: 1, reviews: [{role: 'uploader'}]},
      {id: 2, reviews: []},
      {id: 3, reviews: [], draft: {text: '未完成'}},
    ],
  };
  const data = {role: 'uploader', workspace: {answer_id: 1}, questions: [question]};
  assert.equal(resumePoint(data).a.id, 3);
  question.answers[2].draft = null;
  assert.equal(resumePoint(data).a.id, 2);
  question.answers[1].reviews.push({role: 'uploader'});
  assert.equal(resumePoint(data).a.id, 3);
});

test('insecure transport, unsupported embedded clients and capable browsers have distinct recording states', async () => {
  const {microphoneHint} = await import('../static/expert.js');
  const client = (secure, agent, capable) => ({
    isSecureContext: secure,
    navigator: {userAgent: agent, mediaDevices: capable ? {getUserMedia() {}} : {}},
    MediaRecorder: capable ? class {} : undefined,
  });
  assert.match(microphoneHint(client(false, 'Safari', false)), /HTTPS/);
  assert.match(microphoneHint(client(true, 'MicroMessenger/8', false)), /微信/);
  assert.match(microphoneHint(client(true, 'Safari', false)), /浏览器/);
  assert.equal(microphoneHint(client(true, 'MicroMessenger/8', true)), '');
});

test('an interrupted recorder includes the final chunk even without a MIME feature probe', async (t) => {
  const {createRecorder} = await import('../static/expert.js');
  const toggle = Object.assign(new EventTarget(), {classList: {add() {}, remove() {}}});
  const status = {textContent: ''};
  const track = Object.assign(new EventTarget(), {stop() {}});
  let instance;
  class Recorder {
    constructor() { instance = this; this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable({data: new Blob(['final'])});
        this.onstop();
      });
    }
  }
  const navigator = {mediaDevices: {getUserMedia: async () => ({
    getTracks: () => [track], getAudioTracks: () => [track],
  })}};
  for (const [key, value] of Object.entries({navigator, window:{isSecureContext:true,navigator,MediaRecorder:Recorder}, document:new EventTarget(),MediaRecorder:Recorder})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, configurable:true});
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  let finish;
  const result = new Promise(resolve => { finish = resolve; });
  const cleanup = createRecorder({toggle, status, active:()=>true, onBusy() {}, onError:assert.fail,
    receive:(blob,name,reason)=>finish({blob,name,reason})});
  try {
    toggle.dispatchEvent(new Event('click'));
    await new Promise(resolve => setImmediate(resolve));
    instance.ondataavailable({data:new Blob(['first'])});
    instance.onerror({error:{name:'UnknownError'}});
    const {blob,name,reason} = await result;
    assert.equal(await blob.text(),'firstfinal');
    assert.match(name,/\.m4a$/);
    assert.match(reason,/中断/);
  } finally {cleanup();}
});

test('cancelled permission requests and discarded recorder chunks never become a student answer', async (t) => {
  const {createRecorder} = await import('../static/expert.js');
  const toggle = Object.assign(new EventTarget(), {classList: {add() {}, remove() {}}});
  const cancel = new EventTarget(), status = {}, requests = [], recorders = [], received = [];
  class Recorder {
    constructor() { recorders.push(this); this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable({data: new Blob(['final'])});
        this.onstop();
      });
    }
  }
  const mediaDevices = {getUserMedia: () => new Promise(resolve => requests.push(resolve))};
  const navigator = {mediaDevices};
  for (const [key, value] of Object.entries({window: {isSecureContext:true, navigator, MediaRecorder: Recorder},
    navigator, document:new EventTarget(), MediaRecorder:Recorder})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, configurable:true});
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  function grant(index) {
    const track = Object.assign(new EventTarget(), {stopped: false, stop() { this.stopped = true; }});
    requests[index]({getTracks: () => [track], getAudioTracks: () => [track]});
    return track;
  }
  let cancelled = 0;
  const cleanup = createRecorder({toggle, cancel, status, active:()=>true, onBusy() {}, onError:assert.fail,
    onCancel:()=>cancelled++, receive:blob=>received.push(blob)});
  try {
    toggle.dispatchEvent(new Event('click'));
    cancel.dispatchEvent(new Event('click'));
    toggle.dispatchEvent(new Event('click'));
    const current = grant(1), obsolete = grant(0);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(recorders.length, 1);
    assert.equal(obsolete.stopped, true);
    assert.equal(current.stopped, false);
    recorders[0].ondataavailable({data:new Blob(['accidental recording'])});
    cancel.dispatchEvent(new Event('click'));
    toggle.dispatchEvent(new Event('click'));
    grant(2);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, 2);
    assert.equal(current.stopped, true);
    assert.equal(received.length, 0);
    recorders[1].ondataavailable({data:new Blob(['actual answer'])});
    toggle.dispatchEvent(new Event('click'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(received.length, 1);
    assert.equal(await received[0].text(), 'actual answerfinal');
  } finally { cleanup(); }
});
