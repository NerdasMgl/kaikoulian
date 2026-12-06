import type { Response } from 'express';

export function sendAudio(res: Response, bytes: Buffer, type: string, range?: string) {
  res.set({
    'Content-Type': type,
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  });
  const header = range;
  if (!header) {
    res.status(200).send(bytes);
    return;
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (!m[1] && !m[2])) {
    res
      .status(416)
      .set('Content-Range', 'bytes */' + bytes.length)
      .end();
    return;
  }
  const start = m[1] ? Number(m[1]) : Math.max(0, bytes.length - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(bytes.length - 1, Number(m[2])) : bytes.length - 1;
  if (
    start > end ||
    start >= bytes.length ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end)
  ) {
    res
      .status(416)
      .set('Content-Range', 'bytes */' + bytes.length)
      .end();
    return;
  }
  res
    .set('Content-Range', `bytes ${start}-${end}/${bytes.length}`)
    .status(206)
    .send(bytes.subarray(start, end + 1));
}
