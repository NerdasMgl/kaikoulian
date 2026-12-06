// Seals a private recovery tar. Authentication is verified before any plaintext is extracted.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
const [mode, keyFile, source, dest] = process.argv.slice(2);
if (
  !['seal', 'open'].includes(mode) ||
  ![keyFile, source, dest].every((p) => p && path.isAbsolute(p)) ||
  source === dest
)
  throw Error('Usage: seal|open <private absolute key> <input> <new output>');
if (
  await stat(dest)
    .then(() => true)
    .catch((e) => {
      if (e.code === 'ENOENT') return false;
      throw e;
    })
)
  throw Error('Destination already exists');
const magic = Buffer.from('KKLMB1');
if (mode === 'seal') {
  await mkdir(path.dirname(keyFile), { recursive: true, mode: 0o700 });
  try {
    await writeFile(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
}
if (((await stat(keyFile)).mode & 0o077) !== 0) throw Error('Recovery key must be private');
const key = await readFile(keyFile);
if (key.length !== 32) throw Error('Invalid recovery key');
const temp = dest + '.' + randomBytes(10).toString('hex');
try {
  if (mode === 'seal') {
    const nonce = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(magic);
    await writeFile(temp, Buffer.concat([magic, nonce]), { flag: 'wx', mode: 0o600 });
    await pipeline(createReadStream(source), cipher, createWriteStream(temp, { flags: 'a' }));
    await appendFile(temp, cipher.getAuthTag());
  } else {
    const header = Buffer.alloc(18),
      tag = Buffer.alloc(16),
      f = await open(source, 'r'),
      n = (await f.stat()).size;
    try {
      if (n <= 34) throw Error('Truncated sealed backup');
      await f.read(header, 0, 18, 0);
      await f.read(tag, 0, 16, n - 16);
    } finally {
      await f.close();
    }
    if (!header.subarray(0, 6).equals(magic)) throw Error('Unknown archive format');
    const cipher = createDecipheriv('aes-256-gcm', key, header.subarray(6));
    cipher.setAAD(magic);
    cipher.setAuthTag(tag);
    await pipeline(
      createReadStream(source, { start: 18, end: n - 17 }),
      cipher,
      createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
    );
  }
  await rename(temp, dest);
} finally {
  await rm(temp, { force: true });
}
