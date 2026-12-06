import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface ObjectRef {
  bucket: string;
  key: string;
  versionId: string;
  byteLength: number;
  createdAt: string;
}
interface Store {
  backend: 'oss' | 'meeting-local';
  put(key: string, bytes: Buffer, contentType: string): Promise<ObjectRef>;
  get(ref: ObjectRef): Promise<Buffer>;
  playbackUrl?(ref: ObjectRef, contentType: string): Promise<string>;
  remove(ref: ObjectRef): Promise<void>;
  head(key: string, version?: string): Promise<ObjectRef | null>;
  firstUpload(key: string): Promise<ObjectRef | null>;
  upload(
    key: string,
    id: string,
    type: string,
    size: number,
    expires: Date,
  ): Promise<{ putUrl: string; headers: Record<string, string> }>;
}
function safeKey(k: string) {
  if (!/^[a-zA-Z0-9_/-]{1,200}$/.test(k) || k.includes('//') || k.startsWith('/') || k.endsWith('/'))
    throw Error('材料标识无效');
  return k;
}
function uniqueVersion(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw Error('版本标识无效');
  return id;
}
export const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
class LocalStore implements Store {
  readonly backend = 'meeting-local' as const;
  readonly bucket = 'meeting-local';
  constructor(
    readonly root: string,
    private secret: Buffer,
  ) {}
  private file(key: string, version: string) {
    return path.join(this.root, 'objects', safeKey(key), uniqueVersion(version));
  }
  async put(key: string, data: Buffer, _type: string): Promise<ObjectRef> {
    const version = randomUUID(),
      file = this.file(key, version);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(file, data, { flag: 'wx', mode: 0o600 });
    const pointer = path.join(path.dirname(file), 'version');
    try {
      await fs.link(file, pointer + '.immutable');
    } catch (err: any) {
      await fs.unlink(file);
      if (err.code !== 'EEXIST') throw err;
      const existing = await this.head(key);
      if (existing && digest(await this.get(existing)) === digest(data)) return existing;
      throw Error('同一对象不能替换为不同录音');
    }
    // Resolve via inode when another process catches an abrupt stop between links.
    return (await this.head(key, version))!;
  }
  async head(key: string, version?: string): Promise<ObjectRef | null> {
    const dir = path.join(this.root, 'objects', safeKey(key));
    try {
      if (!version) {
        const s = await fs.stat(path.join(dir, 'version.immutable'), { bigint: true });
        for (const n of await fs.readdir(dir)) {
          if (n === 'version.immutable') continue;
          if ((await fs.stat(this.file(key, n), { bigint: true })).ino === s.ino) {
            version = n;
            break;
          }
        }
        if (!version) throw Error('对象版本缺失');
      }
      const stat = await fs.stat(this.file(key, version));
      return {
        bucket: this.bucket,
        key,
        versionId: version,
        byteLength: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    } catch (e: any) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  firstUpload(key: string) {
    return this.head(key);
  }
  async get(ref: ObjectRef) {
    if (ref.bucket !== this.bucket) throw Error('材料不在此环境');
    return fs.readFile(this.file(ref.key, ref.versionId));
  }
  async remove(ref: ObjectRef) {
    if (ref.bucket !== this.bucket) throw Error('材料不在此环境');
    const current = await this.head(ref.key);
    if (current?.versionId === ref.versionId)
      await fs.unlink(path.join(path.dirname(this.file(ref.key, ref.versionId)), 'version.immutable'));
    await fs.rm(this.file(ref.key, ref.versionId), { force: true });
  }
  signature(id: string, expires: number) {
    return createHmac('sha256', this.secret)
      .update(id + '|' + expires)
      .digest('hex');
  }
  verify(id: string, expires: number, sig: string) {
    if (!Number.isSafeInteger(expires) || expires < Date.now() || !/^[a-f0-9]{64}$/.test(sig))
      return false;
    return timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(this.signature(id, expires), 'hex'));
  }
  async upload(_key: string, id: string, type: string, _size: number, expires: Date) {
    return {
      putUrl:
        '/api/media-put/' +
        id +
        '?expires=' +
        expires.getTime() +
        '&sig=' +
        this.signature(id, expires.getTime()),
      headers: { 'Content-Type': type },
    };
  }
}
function versioned(response: any) {
  const v = response.res.headers['x-oss-version-id'];
  if (!v || v === 'null') throw Error('OSS 未返回对象版本');
  return v as string;
}
export class OssStore implements Store {
  readonly backend = 'oss' as const;
  constructor(
    private client: any,
    private bucket: string,
    private prefix: string,
  ) {}
  private name(key: string) {
    return this.prefix + '/' + safeKey(key);
  }
  async head(key: string, version?: string): Promise<ObjectRef | null> {
    try {
      const h = await this.client.head(this.name(key), version ? { versionId: version } : {});
      const v = versioned(h);
      if (version && v !== version) throw Error('OSS 版本不符');
      return {
        bucket: this.bucket,
        key,
        versionId: v,
        byteLength: Number(h.res.headers['content-length']),
        createdAt: new Date(h.res.headers['last-modified']).toISOString(),
      };
    } catch (err: any) {
      if (err.status === 404) return null;
      throw err;
    }
  }
  async firstUpload(key: string): Promise<ObjectRef | null> {
    const current = await this.head(key);
    if (!current) return null;
    // A repeated signed PUT creates a new version in a versioned OSS bucket. The
    // first upload determines on-time arrival even if a duplicate finishes later.
    const name = this.name(key);
    let next: { keyMarker?: string; versionIdMarker?: string } = {};
    let oldest: { versionId: string; lastModified: string } | undefined;
    for (;;) {
      const page = await this.client.listObjectVersions({ prefix: name, maxKeys: 100, ...next });
      for (const v of page.objects ?? []) if (v.name === name) oldest = v;
      if (!page.isTruncated || page.nextKeyMarker !== name) break;
      if (!page.nextVersionIdMarker || page.nextVersionIdMarker === next.versionIdMarker)
        throw Error('OSS 对象版本分页异常');
      next = { keyMarker: page.nextKeyMarker, versionIdMarker: page.nextVersionIdMarker };
    }
    if (!oldest) throw Error('已保存录音的首个 OSS 版本暂未查到');
    const ref = await this.head(key, oldest.versionId);
    if (!ref) throw Error('录音的首个 OSS 版本已丢失');
    return { ...ref, createdAt: new Date(oldest.lastModified).toISOString() };
  }
  async playbackUrl(ref: ObjectRef, contentType: string) {
    if (ref.bucket !== this.bucket || !ref.versionId) throw Error('录音版本不在当前环境');
    return this.client.signatureUrlV4(
      'GET',
      900,
      { queries: { versionId: ref.versionId, 'response-content-type': contentType } },
      this.name(ref.key),
    );
  }
  async get(r: ObjectRef) {
    if (r.bucket !== this.bucket) throw Error('材料不在此环境');
    const data = await this.client.get(this.name(r.key), { versionId: r.versionId });
    if (versioned(data) !== r.versionId) throw Error('OSS 返回了其他版本');
    return Buffer.from(data.content);
  }
  async remove(r: ObjectRef) {
    if (r.bucket !== this.bucket) throw Error('材料不在此环境');
    await this.client.delete(this.name(r.key), { versionId: r.versionId });
  }
  async put(key: string, bytes: Buffer, type: string) {
    const result = await this.client.put(this.name(key), bytes, {
      headers: { 'Content-Type': type },
    });
    return (await this.head(key, versioned(result)))!;
  }
  async upload(key: string, id: string, type: string, size: number, expires: Date) {
    const headers = { 'Content-Type': type, 'x-oss-meta-upload-id': id };
    const seconds = Math.max(1, Math.floor((expires.getTime() - Date.now()) / 1000));
    // The browser/native HTTP stack sets Content-Length from the fixed-length file body.
    // Web JavaScript cannot manually set this header; it is nevertheless signed by OSS.
    const putUrl = await this.client.signatureUrlV4(
      'PUT',
      seconds,
      { headers: { ...headers, 'content-length': String(size) } },
      this.name(key),
      ['content-length'],
    );
    return { putUrl, headers };
  }
}
let active: Promise<Store> | null = null;
export function storage(): Promise<Store> {
  if (!active)
    active = init().catch((e) => {
      active = null;
      throw e;
    });
  return active;
}
async function init(): Promise<Store> {
  if (process.env.MEETING_STORAGE === 'local') {
    if (process.env.MEETING_ENV === 'production') throw Error('正式环境不接受会议本地材料存储');
    const configured = process.env.MEETING_OBJECT_DIR;
    if (!configured || !path.isAbsolute(configured)) throw Error('会议本地材料目录须使用独立绝对路径');
    await fs.mkdir(configured, { recursive: true, mode: 0o700 });
    const file = path.join(configured, '.ticket-key');
    const candidate = path.join(configured, randomUUID() + '.key');
    await fs.writeFile(candidate, randomBytes(48), { flag: 'wx', mode: 0o600 });
    try {
      await fs.link(candidate, file);
    } catch (e: any) {
      if (e.code !== 'EEXIST') throw e;
    } finally {
      await fs.unlink(candidate);
    }
    return new LocalStore(configured, await fs.readFile(file));
  }
  const bucket = process.env.MEETING_OSS_BUCKET,
    region = process.env.MEETING_OSS_REGION,
    prefix = process.env.MEETING_OSS_PREFIX;
  if (!bucket || !region || !prefix || !/^meeting\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(prefix))
    throw Error('需要配置独立的私有 OSS 桶、地域与会议前缀');
  const OSS = require('ali-oss');
  const client = new OSS({
    bucket,
    region,
    secure: true,
    authorizationV4: true,
    accessKeyId: process.env.MEETING_OSS_KEY_ID,
    accessKeySecret: process.env.MEETING_OSS_KEY_SECRET,
    stsToken: process.env.MEETING_OSS_STS_TOKEN,
  });
  const acl = await client.getBucketACL(bucket),
    version = await client.getBucketVersioning(bucket);
  if (acl.acl !== 'private' || version.versionStatus !== 'Enabled')
    throw Error('需要私有且已启用版本控制的 OSS 桶');
  return new OssStore(client, bucket, prefix);
}
export async function authorizeLocalPut(id: string, expires: number, sig: string) {
  const s = await storage();
  if (!(s instanceof LocalStore) || !s.verify(id, expires, sig)) throw Error('上传链接已过期或无效');
  return s;
}
