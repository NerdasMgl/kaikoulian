import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareQuestionPhoto} from '../static/question-photo.js';

function cameraPhoto(brand) {
  return new File(['\0\0\0\x20ftyp' + brand + '\0\0\0\0' + brand], '题目.' + brand, {type: ''});
}

test('JPEG with its former HEIC name and PNG pass through byte-for-byte', async () => {
  for (const bytes of [[255, 216, 255], [137, 80, 78, 71, 13, 10, 26, 10]]) {
    const f = new File([Uint8Array.from(bytes)], '相机.HEIC', {type: 'image/heic'});
    assert.equal(await prepareQuestionPhoto(f, null), f);
  }
});

test('undecodable HEIC remains available to the server', async () => {
  const f = cameraPhoto('heic');
  const image = {decode: async () => { throw Error('unsupported'); }};
  assert.equal(await prepareQuestionPhoto(f, image), f);
});

test('HEIF and AVIF convert at bounded resolution with the displayed orientation', async t => {
  const fakeContext = {fillRect() {}, drawImage() {}};
  let sampled, canvas;
  const initial = globalThis.document;
  t.after(() => {
    if (initial === undefined) delete globalThis.document;
    else globalThis.document = initial;
  });
  globalThis.document = {createElement(name) {
    assert.equal(name, 'canvas');
    canvas = {getContext: () => fakeContext, toBlob(callback, mime) {
      sampled = [canvas.width, canvas.height];
      callback(new Blob([Uint8Array.of(255, 216, 255)], {type: mime}));
    }};
    return canvas;
  }};
  for (const brand of ['heic', 'mif1', 'avif']) {
    const f = cameraPhoto(brand);
    const result = await prepareQuestionPhoto(f, {decode: async () => {}, naturalWidth: 3024, naturalHeight: 4032});
    assert.equal(result.type, 'image/jpeg');
    assert.equal(result.name, '题目.jpg');
    assert.deepEqual(sampled, [2400, 3200]);
    assert.deepEqual([canvas.width, canvas.height], [0, 0]);
  }
});
