import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  coaching,
  reference,
  reconstruction,
  verifyFinalFeedback,
} from '../../../packages/domain/src/coaching';
import { ranges } from '../../../apps/worker/src/stages';
const t = {
  id: 't1',
  text: '😀先问。先问。然后走。',
  segments: [
    { text: '😀先问。', startMs: 10, endMs: 100 },
    { text: '先问。然后走。', startMs: 200, endMs: 510 },
  ],
  reliability: 'complete',
};
const provenance = { transcriptVersionId: t.id };
const raw = {
  status: 'ready',
  overall: '先询问，再行动。',
  strengths: [
    {
      id: 's',
      title: '先问',
      detail: '先问清楚',
      why: '弄清需求',
      evidence: [{ quote: '先问。', occurrence: 2 }],
    },
  ],
  gaps: [],
  actions: [{ id: 'a', text: '删去重复', findingIds: ['s'] }],
  patches: [
    {
      id: 'p',
      quote: '先问。',
      occurrence: 2,
      operation: 'delete',
      replacementText: '',
      reason: '意思重复',
      actionIds: ['a'],
    },
  ],
};
test('重复汉字、emoji、不同版本、段级回放', () => {
  assert.deepEqual(reference(t, { quote: '先问。', occurrence: 2 }), {
    transcriptVersionId: 't1',
    start: 4,
    end: 7,
    quote: '先问。',
    timing: 'segment',
    startMs: 200,
    endMs: 510,
  });
  assert.throws(() => reference(t, { quote: '先问。' }));
  assert.throws(() => reference(t, { quote: '并未说过的句子' }));
  assert.equal(reference({ ...t, segments: [] }, { quote: '😀' }).timing, 'text');
  const report = coaching(t, raw, provenance);
  verifyFinalFeedback(t, report);
  assert.throws(() => verifyFinalFeedback({ ...t, id: 't2' }, report));
  assert.equal(report.rewrite!.text, '😀先问。然后走。');
  assert.equal(report.rewrite!.changes[0].operation, 'delete');
});
test('纯删、纯增、替换和理由均能还原全文；拒绝重叠', () => {
  const patches = [
    {
      id: 'a',
      sourceStart: 1,
      sourceEnd: 2,
      sourceQuote: '乙',
      replacementText: '😀',
      actionIds: ['x'],
      reason: '调整',
    },
    {
      id: 'b',
      sourceStart: 2,
      sourceEnd: 2,
      sourceQuote: '',
      replacementText: '新',
      actionIds: ['x'],
      reason: '补充',
    },
  ];
  const r = reconstruction('甲乙丙', patches);
  assert.equal(r.text, '甲😀新丙');
  assert.deepEqual(
    r.changes.map((c) => c.operation),
    ['replace', 'insert'],
  );
  assert.throws(() => reconstruction('甲乙丙', [patches[0], patches[0]]));
  const ok = coaching(t, { ...raw, patches: [] }, provenance);
  assert.equal(ok.rewrite!.text, t.text);
  assert.deepEqual(ok.rewrite!.changes, []);
  assert.throws(() => coaching(t, { ...raw, overall: '评分为89分' }, provenance));
  const short = coaching(
    t,
    { status: 'input_insufficient', reason: '原话只有开场白', nextStep: '录一段自己的处理办法' },
    provenance,
  );
  assert.equal(short.status, 'input_insufficient');
  assert.equal(short.rewrite, undefined);
});
test('先思考两分钟再开录，音频时间轴只从真实开录时开始', () => {
  const zero = Date.parse('2026-12-06T00:00:00.000Z');
  const r = ranges(
    [
      { kind: 'answer_start', position_ms: 0, item_id: 'a' },
      { kind: 'answer_end', position_ms: 605000, item_id: 'a' },
      { kind: 'answer_start', position_ms: 610000, item_id: 'b' },
    ],
    {
      recording_at: new Date(zero + 120000),
      stopped_at: new Date(zero + 910000),
      deadline_at: new Date(zero + 900000),
    },
    900000,
  );
  assert.deepEqual(r, [
    { itemId: 'a', startMs: 0, endMs: 605000 },
    { itemId: 'b', startMs: 610000, endMs: 780000 },
  ]);
});
test('片段、未经复核或缺失时标只给有来源的判断', () => {
  const unsupported = {
    id: 'g',
    title: '遗漏',
    detail: '通读后缺少收尾',
    why: '无人确认',
    evidence: [],
    absenceBasis: '从头到尾核对了三个动作',
  };
  for (const reliability of ['partial', 'unknown', 'asr_unconfirmed']) {
    assert.throws(() => coaching({ ...t, reliability }, { ...raw, gaps: [unsupported] }, provenance));
    assert.throws(() =>
      coaching(
        { ...t, reliability },
        { ...raw, gaps: [{ ...unsupported, evidence: [{ quote: '😀' }] }] },
        provenance,
      ),
    );
  }
  assert.throws(() => coaching(t, { ...raw, gaps: [{ ...unsupported, absenceBasis: '' }] }, provenance));
  assert.equal(
    reference({ ...t, segments: [{ text: t.text, startMs: 10, endMs: 10 }] }, { quote: '😀' }).timing,
    'text',
  );
  const whole = coaching(
    t,
    { ...raw, gaps: [unsupported], actions: [{ ...raw.actions[0], findingIds: ['s', 'g'] }] },
    provenance,
  );
  assert.equal(whole.gaps![0].absenceBasis, unsupported.absenceBasis);
  assert.deepEqual(whole.gaps![0].evidence, []);
  for (const grade of ['80分', '等级A', 'B档', '⭐'])
    assert.throws(() => coaching(t, { ...raw, overall: grade }, provenance));
  assert.equal(
    reference({ ...t, text: '哈哈哈', segments: [] }, { quote: '哈哈', occurrence: 2 }).start,
    1,
  );
  assert.throws(() =>
    coaching(
      t,
      { ...raw, actions: [], patches: [{ ...raw.patches[0], actionIds: ['bad'] }] },
      provenance,
    ),
  );
});
test('OSS 协议夹具：重复 PUT、同秒版本和跨页均绑定首个精确版本，签名限定文件长度', async () => {
  const { OssStore } = await import('../../../packages/storage/src/index');
  let signed: any[] = [];
  const key = 'audio/fixture',
    objectName = 'meeting/one/' + key;
  const fixture = {
    head: async (_name: string, opt: { versionId?: string }) => ({
      res: {
        headers: {
          'x-oss-version-id': opt.versionId || 'new',
          'content-length': '22',
          'last-modified': '2026-12-06T04:00:00.000Z',
        },
      },
    }),
    listObjectVersions: async (q: { versionIdMarker?: string }) =>
      q.versionIdMarker
        ? {
            objects: [
              { name: objectName, versionId: 'first', lastModified: '2026-12-06T04:00:00.123Z' },
            ],
            isTruncated: false,
          }
        : {
            objects: [{ name: objectName, versionId: 'new', lastModified: '2026-12-06T04:00:05.500Z' }],
            isTruncated: true,
            nextKeyMarker: objectName,
            nextVersionIdMarker: 'new',
          },
    signatureUrlV4: async (...args: any[]) => {
      signed = args;
      return 'fixture-put';
    },
  };
  const backend = new OssStore(fixture, 'fixture-bucket', 'meeting/one');
  const first = await backend.firstUpload(key);
  assert.equal(first!.versionId, 'first');
  assert.equal(first!.createdAt, '2026-12-06T04:00:00.123Z');
  const auth = await backend.upload(key, 'identity', 'audio/wav', 22, new Date(Date.now() + 60000));
  assert.equal(auth.putUrl, 'fixture-put');
  assert.equal(signed[2].headers['content-length'], '22');
  assert.ok(signed[4].includes('content-length'));
  assert.equal(signed[3], objectName);
});

test('已交付的实际报告仍按对应版本及原话逐项核对并可还原', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const mode of ['single', 'mock']) {
    const file = JSON.parse(
      await readFile('meeting/evidence/processing/' + mode + '-report.json', 'utf8'),
    );
    assert.equal(file.items.length, mode === 'single' ? 1 : 3);
    for (const item of file.items) verifyFinalFeedback(item.transcript, item.report);
  }
});

test('技术标点修订保留所有听到的词、否定词和原有时间范围', async () => {
  const { normalizeTranscriptPunctuation, playbackContentType } = await import(
    '../../../packages/application/src/media-tools'
  );
  const segments = [{ text: '我不会，，我不做，。', startMs: 100, endMs: 800 }];
  const corrected = normalizeTranscriptPunctuation(segments);
  assert.equal(corrected!.text, '我不会，我不做。');
  assert.equal(segments[0].text, '我不会，，我不做，。');
  assert.equal(corrected!.segments[0].endMs, 800);
  assert.equal(normalizeTranscriptPunctuation(corrected!.segments), null);
  assert.equal(
    playbackContentType(Buffer.from('RIFFxxxxWAVE'), 'application/octet-stream'),
    'audio/wav',
  );
});
