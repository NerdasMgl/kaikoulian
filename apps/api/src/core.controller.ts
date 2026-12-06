import { Body, Controller, Get, Param, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { isIP } from 'node:net';
import { pool, tx } from '../../../packages/db/src/index';
import {
  accountLogin,
  balance,
  changeNickname,
  changePassword,
  changeUsername,
  hash,
  HttpError,
  rulesId,
  uuid,
} from '../../../packages/application/src/core';
import {
  catalog,
  command,
  createSession,
  history,
  ruleSettings,
  view,
} from '../../../packages/application/src/practice';
import { bindLegacy, legacyDetail, legacyHistory } from '../../../packages/application/src/legacy';
const attempts = new Map<string, { n: number; expires: number }>();
function limitLogin(address: string) {
  const now = Date.now();
  if (attempts.size > 5000)
    for (const [k, v] of attempts) {
      if (v.expires <= now) attempts.delete(k);
    }
  let state = attempts.get(address);
  if (!state || state.expires < now) {
    state = { n: 0, expires: now + 60000 };
    attempts.set(address, state);
  }
  if (++state.n > 40) throw new HttpError(429, '尝试过于频繁，请稍后再试');
}
@Controller()
export class CoreController {
  @Get('health') async health() {
    await pool.query('select 1');
    return {
      ok: true,
      application: 'kaikoulian-meeting',
      ruleVersion: rulesId,
      environment: process.env.MEETING_ENV ?? 'unset',
    };
  }
  private async login(body: any, req: any, res: Response, register: boolean) {
    const peer = req.socket.remoteAddress,
      forward = req.headers['x-real-ip'];
    const trustedLocal = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer);
    const edge =
      process.env.MEETING_TRUST_LOOPBACK_EDGE === 'true' &&
      trustedLocal &&
      typeof forward === 'string' &&
      isIP(forward);
    limitLogin(edge ? forward : (peer ?? 'unknown'));
    const { user, token } = await accountLogin(body ?? {}, register);
    if (body.client === 'mobile') return { user, token };
    res.cookie('kkl_meeting', token, {
      httpOnly: true,
      secure: process.env.COOKIE_SECURE === 'true',
      sameSite: 'strict',
      path: '/',
      maxAge: 30 * 86400000,
    });
    return { user };
  }
  @Post('auth/register') register(
    @Body() b: any,
    @Req() req: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.login(b, req, res, true);
  }
  @Post('auth/login') signIn(@Body() b: any, @Req() req: any, @Res({ passthrough: true }) res: Response) {
    return this.login(b, req, res, false);
  }
  @Post('auth/logout') async logout(@Req() req: any, @Res({ passthrough: true }) res: Response) {
    await pool.query('delete from auth_sessions where token_hash=$1', [hash(req.meetingToken)]);
    res.clearCookie('kkl_meeting', {
      path: '/',
      sameSite: 'strict',
      secure: process.env.COOKIE_SECURE === 'true',
      httpOnly: true,
    });
    return { ok: true };
  }
  @Get('me') async me(@Req() req: any) {
    return { ...req.user, credits: await balance(pool, req.user.id) };
  }
  @Post('me/username') username(@Req() req:any,@Body() body:any) {
    return changeUsername(req.user.id,body?.username);
  }
  @Post('me/nickname') nickname(@Req() req: any, @Body() body: any) {
    return changeNickname(req.user.id, body?.nickname);
  }
  @Post('me/password') password(@Req() req: any, @Body() body: any) {
    limitLogin('account-password:' + req.user.id);
    return changePassword(req.user.id, req.meetingToken, body?.currentPassword, body?.newPassword);
  }
  @Get('credits') credits(@Req() req: any) {
    return tx(async (c) => ({
      ...(await balance(c, req.user.id)),
      entries: (
        await c.query(
          'select id,kind,reference,amount,reason,created_at as "createdAt" from credit_ledger where account_id=$1 order by created_at desc',
          [req.user.id],
        )
      ).rows,
      reservations: (
        await c.query(
          'select session_id as "sessionId",generation,amount,state,reason,created_at as "createdAt" from credit_reservations where account_id=$1 order by created_at desc',
          [req.user.id],
        )
      ).rows,
    }));
  }
  @Get('rules') async rules() {
    return { version: rulesId, ...(await ruleSettings(pool)) };
  }
  @Get('questions') list(@Req() req: any) {
    return catalog(req.user);
  }
  @Get('questions/:id') async question(@Req() req: any, @Param('id') id: string) {
    const q = (await catalog(req.user)).items.find((q) => q.id === id);
    if (!q) throw new HttpError(404, '题目已经撤回');
    return q;
  }
  @Post('legacy/bind') bindLegacy(@Req() req: any, @Body() body: any) {
    return bindLegacy(req.user, body?.credential);
  }
  @Get('legacy/history') archived(@Req() req: any) {
    return legacyHistory(req.user);
  }
  @Get('legacy/history/:id') archive(@Req() req: any, @Param('id') id: string) {
    return legacyDetail(req.user, id);
  }
  @Get('history') history(@Req() req: any) {
    return history(req.user);
  }
  @Post('sessions') start(@Req() req: any, @Body() body: any) {
    return createSession(req.user, body ?? {});
  }
  @Get('sessions/:id') session(@Req() req: any, @Param('id') id: string) {
    return view(req.user, id);
  }
  @Post('sessions/:id/events') events(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return command(req.user, id, 'events', body ?? {});
  }
  @Post('sessions/:id/finish') finish(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return command(req.user, id, 'finish', body ?? {});
  }
  @Post('sessions/:id/retry') retry(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return command(req.user, id, 'retry', body ?? {});
  }
  @Get('attempts/:id/compare') async compare(@Req() req: any, @Param('id') id: string) {
    const { rows } = await pool.query(
      `select a.id,a.question_id as "questionId",i.snapshot->>'digest' as "rubricHash",s.parent_attempt_id as "parentAttemptId",
      t.id as "transcriptId",t.text from attempts a join session_items i on i.id=a.item_id join practice_sessions s on s.id=a.session_id
      left join lateral (select id,text from transcript_versions where attempt_id=a.id order by created_at desc limit 1) t on true
      where a.account_id=$1 and s.meeting_archived_at IS NULL and (a.id=$2 or a.id=(select x.parent_attempt_id from practice_sessions x join attempts y on y.session_id=x.id where y.id=$2 and y.account_id=$1))`,
      [req.user.id, uuid(id)],
    );
    const current = rows.find((r) => r.id === id);
    if (!current) throw new HttpError(404, '找不到本次作答');
    const previous = rows.find((r) => r.id === current.parentAttemptId) ?? null;
    return { current, previous, sameRubric: previous ? previous.rubricHash === current.rubricHash : null };
  }
}
