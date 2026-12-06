import { Body, Controller, Get, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { pool } from '../../../packages/db/src';
import { type User, HttpError, uuid } from '../../../packages/application/src/core';
import { authorizeUpload, confirmUpload, getUpload } from '../../../packages/application/src/processing';
import { authorizeLocalPut, digest, storage } from '../../../packages/storage/src';

@Controller()
export class MediaController {
  @Post('sessions/:id/uploads')
  issue(@Req() req: Request & { user: User }, @Param('id') id: string, @Body() b: any) {
    return authorizeUpload(req.user, id, b);
  }
  @Post('uploads/:id/confirm')
  confirm(@Req() req: Request & { user: User }, @Param('id') id: string, @Body() body: any) {
    return confirmUpload(req.user, id, body);
  }
  @Get('uploads/:id')
  state(@Req() req: Request & { user: User }, @Param('id') id: string) {
    return getUpload(req.user, id);
  }
  @Put('media-put/:id')
  async put(
    @Req() req: Request,
    @Param('id') id: string,
    @Query('expires') expires: string,
    @Query('sig') sig: string,
  ) {
    uuid(id);
    const store = await authorizeLocalPut(id, Number(expires), sig).catch(() => {
      throw new HttpError(403, '上传链接已失效');
    });
    const u = (await pool.query('SELECT * FROM upload_sessions WHERE id=$1', [id])).rows[0];
    if (!u || u.status === 'invalid' || Number(expires) > +u.expires_at)
      throw new HttpError(409, '本次上传已结束');
    const expected = Number(u.byte_length);
    if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== u.content_type)
      throw new HttpError(415, '文件格式与授权不符');
    if (req.headers['content-length'] && Number(req.headers['content-length']) !== expected)
      throw new HttpError(422, '长度与授权不符');
    let bytes: Buffer;
    if (Buffer.isBuffer(req.body)) {
      bytes = req.body;
    } else {
      let length = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > expected) throw new HttpError(413, '超过授权大小');
        chunks.push(Buffer.from(chunk));
      }
      bytes = Buffer.concat(chunks);
    }
    if (bytes.length !== expected || (u.expected_hash && digest(bytes) !== u.expected_hash))
      throw new HttpError(422, '录音未收完整或校验值不符');
    if (Date.now() > Number(expires)) throw new HttpError(410, '文件到达时本次上传已过期');
    try {
      await store.put(u.object_key, bytes, u.content_type);
    } catch (e) {
      if ((e as Error).message.includes('替换')) throw new HttpError(409, '录音身份已被不同文件使用');
      throw e;
    }
    return { stored: true };
  }
  @Get('attempts/:id/audio')
  async audio(@Req() req: Request & { user: User }, @Param('id') id: string, @Res() res: Response) {
    const r = (
      await pool.query(
        'SELECT m.object_ref,m.content_type,m.sha256 FROM attempts a JOIN attempt_media l ON l.attempt_id=a.id JOIN media_assets m ON m.id=l.asset_id WHERE a.id=$1 AND a.account_id=$2',
        [uuid(id), req.user.id],
      )
    ).rows[0];
    if (!r) throw new HttpError(404, '没有这份录音或没有访问权限');
    const backend = await storage();
    if (backend.playbackUrl) {
      res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
      res.redirect(307, await backend.playbackUrl(r.object_ref, r.content_type));
      return;
    }
    const bytes = await backend.get(r.object_ref);
    if (digest(bytes) !== r.sha256) throw new HttpError(409, '该录音版本校验未通过');
    res.set({
      'Content-Type': r.content_type,
      'Cache-Control': 'private, no-store',
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
    });
    const header = req.headers.range;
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
}
