import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { seed } from '../../infra/seed';
import { pool, tx, startQueue } from '../../packages/db/src';
import { accountLogin, authenticate, balance, changeNickname, changePassword, changeUsername, release, settle } from '../../packages/application/src/core';
import { creditRecipients, grantBatch } from '../../packages/application/src/staff-ops';
import {
  catalog,
  command,
  createSession,
  history,
  reconcileSessions,
  view,
} from '../../packages/application/src/practice';

test('meeting core on PostgreSQL', async (t) => {
  assert.equal(process.env.MEETING_ISOLATED_CHECK, '1', 'use pnpm test:core for an isolated database');
  await seed();
  const boss = await startQueue();
  t.after(async () => {
    await boss.stop();
    await pool.end();
  });
  const identity = {
    username: 'check-account',
    password: randomUUID(),
    deviceId: randomUUID(),
    client: 'web',
  };
  const { user } = await accountLogin(identity, true);
  const otherDevice = (await accountLogin({ ...identity, client: 'mobile', deviceId: randomUUID() }, false))
    .user;
  const stranger = (await accountLogin({ ...identity, username: 'separate-account' }, true)).user;
  const ids = (await catalog(user)).items.map((q) => q.id).slice(0, 3);
  const make = (mode: 'single' | 'mock', thinking = 'sequential') => ({
    mode,
    thinking,
    questionIds: mode === 'mock' ? ids : ids.slice(0, 1),
    requestId: randomUUID(),
  });
  const event = (id: string, type: string, rest = {}) =>
    command(user, id, 'events', { requestId: randomUUID(), type, ...rest });
  const end = (id: string, reason: string) =>
    command(user, id, 'finish', { requestId: randomUUID(), reason });
  await t.test('B01/B02 two devices, one grant, separate account', async () => {
    assert.equal((await balance(pool, user.id)).available, 10);
    assert.equal(user.id, otherDevice.id);
    assert.notEqual(user.deviceId, otherDevice.deviceId);
    const s = await createSession(user, make('single'));
    assert.equal((await view(otherDevice, s.id)).id, s.id);
    await assert.rejects(view(stranger, s.id), { status: 404 });
    await assert.rejects(
      command(otherDevice, s.id, 'events', { type: 'heartbeat', requestId: randomUUID() }),
      { status: 403 },
    );
    assert.equal((await history(otherDevice)).items.length, 1);
    assert.deepEqual(await history(stranger), { items: [] });
    await end(s.id, 'cancel');
  });
  await t.test('an account can change its nickname and password without losing its history', async () => {
    const first = await accountLogin({ ...identity, username: 'settings-check' }, true);
    const second = await accountLogin({ ...identity, username: 'settings-check', deviceId: randomUUID() }, false);
    const originalName = first.user.username;
    await assert.rejects(changeNickname(first.user.id, '   '), { status: 400 });
    await assert.rejects(changeNickname(first.user.id, '好'.repeat(33)), { status: 400 });
    await changeNickname(first.user.id, '  练习同学  ');
    assert.equal((await authenticate(second.token)).nickname, '练习同学');
    assert.equal((await authenticate(first.token)).username, originalName);
    assert.equal((await history(first.user)).items.length, 0);
    await assert.rejects(changePassword(first.user.id, first.token, 'wrong-password', randomUUID()), {
      status: 400,
      message: '当前密码不正确',
    });
    const next = randomUUID();
    await changePassword(first.user.id, first.token, identity.password, next);
    await assert.rejects(authenticate(second.token), { status: 401 });
    assert.equal((await authenticate(first.token)).id, first.user.id);
    await assert.rejects(accountLogin({ ...identity, username: originalName }, false), { status: 401 });
    const signedIn = await accountLogin({ ...identity, username: originalName, password: next }, false);
    assert.equal(signedIn.user.nickname, '练习同学');
    assert.equal(signedIn.user.credits.available, 10);
  });
  await t.test('a new login name keeps the same identity, practice and credits', async () => {
    const oldName='rename-check';
    const original=await accountLogin({...identity,username:oldName},true);
    const session=await createSession(original.user,make('single'));
    await command(original.user,session.id,'finish',{requestId:randomUUID(),reason:'cancel'});
    await assert.rejects(changeUsername(original.user.id,'无 / 效'),{status:400});
    await assert.rejects(changeUsername(original.user.id,' ＣＨＥＣＫ-ＡＣＣＯＵＮＴ '),{status:409});
    assert.equal((await authenticate(original.token)).username,oldName);
    const named=await changeUsername(original.user.id,'  练习-ＡＢＣ  ');
    assert.equal(named.username,'练习-abc');
    await assert.rejects(accountLogin({...identity,username:oldName},false),{status:401});
    const signedIn=await accountLogin({...identity,username:'练习-abc',client:'mobile',deviceId:randomUUID()},false);
    assert.equal(signedIn.user.id,original.user.id);
    assert.equal((await authenticate(original.token)).username,named.username);
    assert.equal((await history(signedIn.user)).items[0].id,session.id);
    assert.equal((await balance(pool,signedIn.user.id)).available,10);
    assert.equal((await pool.query("select count(*)::int as n from credit_ledger where account_id=$1 and kind='welcome'",[original.user.id])).rows[0].n,1);
  });
  await t.test('test credits go to registered candidates once, as a single batch', async () => {
    const staff = (await pool.query("select id from users where role='pm' limit 1")).rows[0];
    const pm = { ...user, id:staff.id, role:'pm' };
    await changeUsername(stranger.id,'额度验收考生');
    const search = await tx(c=>creditRecipients(c,pm,'额度验收',1));
    assert.deepEqual(search.items.map(x=>x.id),[stranger.id]);
    await assert.rejects(tx(c=>creditRecipients(c,user,'',1)),{status:403});

    const recipient=(await accountLogin({...identity,username:'batch-credit-candidate'},true)).user;
    const requestId=randomUUID();
    const input={accountIds:[recipient.id,stranger.id,recipient.id],amount:4,reason:'批量发放回归',requestId};
    await assert.rejects(tx(c=>grantBatch(c,user,input)),{status:403});
    await assert.rejects(tx(c=>grantBatch(c,pm,{...input,accountIds:[recipient.id,staff.id]})),{status:400});
    assert.equal((await balance(pool,recipient.id)).available,10);
    const results=await Promise.all([
      tx(c=>grantBatch(c,pm,input)),
      tx(c=>grantBatch(c,pm,{...input,accountIds:[stranger.id,recipient.id]})),
    ]);
    assert.deepEqual(results,[{count:2,amount:4,total:8},{count:2,amount:4,total:8}]);
    assert.equal((await balance(pool,recipient.id)).available,14);
    assert.equal((await balance(pool,stranger.id)).available,14);
    await assert.rejects(tx(c=>grantBatch(c,pm,{...input,amount:5})),{status:409});
    assert.equal((await pool.query("select count(*)::int as n from credit_ledger where reference=$1",['batch:'+requestId])).rows[0].n,2);
  });
  await t.test('renaming a demo team account keeps the seeded role linked on replay', async () => {
    const row=(await pool.query("select account_id from meeting_demo_accounts where role='pm'")).rows[0];
    await changeUsername(row.account_id,'会议-新账号名');
    await seed();
    const roster=await pool.query("select u.id,u.username from users u join meeting_demo_accounts d on u.id=d.account_id where d.role='pm'");
    assert.deepEqual(roster.rows,[{id:row.account_id,username:'会议-新账号名'}]);
    assert.equal((await pool.query("select count(*)::int as n from users where role='pm'")).rows[0].n,1);
  });
  await t.test(
    'B05/B06 one 900-second clock across thinking and switching; continuous audio origin',
    async () => {
      const s = await createSession(user, make('mock', 'concentrated'));
      await pool.query(
        "update practice_sessions set started_at=now()-interval '7 min',deadline_at=now()+interval '8 min',upload_until=now()+interval '13 min' where id=$1",
        [s.id],
      );
      await event(s.id, 'recording_ready', { positionMs: 0 });
      await pool.query("update practice_sessions set recording_at=started_at+interval '2 min' where id=$1", [
        s.id,
      ]);
      await event(s.id, 'answer_start', { positionMs: 0, itemId: s.items[0].id });
      const switched = await event(s.id, 'answer_start', { positionMs: 300000, itemId: s.items[1].id });
      assert.equal(+switched.deadlineAt - +switched.startedAt, 900000);
      assert.ok(Math.abs(+switched.deadlineAt - Date.now() - 480000) < 3000);
      assert.equal(+switched.recordingAt - +switched.startedAt, 120000);
      assert.equal(switched.boundaries.filter((r: any) => r.kind === 'recording_ready').length, 1);
      assert.deepEqual(
        switched.boundaries.filter((r: any) => r.positionMs === 300000).map((r: any) => r.kind),
        ['answer_end', 'answer_start'],
      );
      await end(s.id, 'interrupt');
      assert.equal((await balance(pool, user.id)).reserved, 0);
    },
  );
  await t.test('B09/B10/B11 untouched, interrupted, original device and early upload window', async () => {
    const s = await createSession(user, make('mock'));
    const empty = await end(s.id, 'submit');
    assert.equal(empty.state, 'incomplete');
    assert.equal(empty.items.filter((i: any) => i.status === 'unanswered').length, 3);
    const lost = await createSession(user, make('single'));
    await pool.query("update practice_sessions set last_seen_at=now()-interval '40 seconds' where id=$1", [
      lost.id,
    ]);
    await reconcileSessions();
    await assert.rejects(event(lost.id, 'recording_ready', { positionMs: 0 }), { status: 409 });
    assert.equal((await view(user, lost.id)).state, 'interrupted');
    const r = await createSession(user, make('single'));
    await event(r.id, 'recording_ready', { positionMs: 0 });
    await event(r.id, 'answer_start', { itemId: r.items[0].id, positionMs: 0 });
    const normal = await end(r.id, 'submit');
    assert.equal(normal.state, 'awaiting_upload');
    assert.equal(+normal.uploadUntil - +normal.stoppedAt, 300000);
    assert.equal(+normal.deadlineAt, +r.deadlineAt);
    assert.equal((await view(otherDevice, r.id)).state, 'awaiting_upload');
    await end(r.id, 'cancel');
  });
  await t.test('B12/B14 concurrent start, command replay, release and stale generation', async () => {
    const req = make('mock');
    const [first, second] = await Promise.all([createSession(user, req), createSession(user, req)]);
    assert.equal(first.id, second.id);
    assert.equal((await balance(pool, user.id)).reserved, 3);
    await assert.rejects(createSession(user, { ...req, thinking: 'concentrated' }), { status: 409 });
    await assert.rejects(createSession(user, make('single')), { status: 409 });
    const stop = { requestId: randomUUID(), reason: 'cancel' };
    await Promise.all([command(user, first.id, 'finish', stop), command(user, first.id, 'finish', stop)]);
    await assert.rejects(command(user, first.id, 'finish', { ...stop, reason: 'interrupt' }), {
      status: 409,
    });
    assert.equal(await tx((c) => release(c, first.id, 1, 'second release')), false);
    await assert.rejects(
      tx((c) => settle(c, first.id, 1)),
      { status: 409 },
    );
    assert.deepEqual(await balance(pool, user.id), { available: 10, reserved: 0, consumed: 0 });
    await pool.query('update practice_sessions set generation=2 where id=$1', [first.id]);
    assert.equal(await tx((c) => release(c, first.id, 1, 'late generation')), false);
  });
  await t.test(
    'B04/B14 accepted answer survives technical retry; fresh answer gets fresh identity',
    async () => {
      const s = await createSession(user, make('single'));
      const a = (
        await pool.query(
          "insert into attempts(session_id,item_id,account_id,question_id,source,status) values($1,$2,$3,$4,'practice','failed') returning id",
          [s.id, s.items[0].id, user.id, ids[0]],
        )
      ).rows[0].id;
      await tx(async (c) => {
        await c.query("update practice_sessions set state='final_failed' where id=$1", [s.id]);
        await release(c, s.id, 1, 'fixture terminal processing fault');
        await c.query(
          "insert into upload_sessions(session_id,account_id,device_id,request_id,object_key,content_type,byte_length,status,expires_at,object_ref) values($1,$2,$3,$4,$5,'audio/wav',88,'uploaded_unverified',now(),$6)",
          [s.id, user.id, user.deviceId, randomUUID(), 'audio/' + randomUUID(), { fixture: true }],
        );
      });
      const retried = await command(otherDevice, s.id, 'retry', { requestId: randomUUID() });
      assert.equal(retried.generation, 2);
      assert.equal((await balance(pool, user.id)).reserved, 1);
      assert.equal(retried.items[0].attemptId, a);
      await assert.rejects(
        tx((c) => settle(c, s.id, 1)),
        { status: 409 },
      );
      await tx(async (c) => {
        await release(c, s.id, 2, 'fixture terminal');
        await c.query("update practice_sessions set state='final_failed' where id=$1", [s.id]);
      });
      const again = await createSession(user, { ...make('single'), parentAttemptId: a });
      assert.notEqual(again.id, s.id);
      assert.equal(again.parentAttemptId, a);
      assert.equal((await catalog(user)).items.find((q) => q.id === ids[0]).attempts, 1);
      const next = (
        await pool.query(
          "insert into attempts(session_id,item_id,account_id,question_id,source,status) values($1,$2,$3,$4,'practice','received') returning id",
          [again.id, again.items[0].id, user.id, ids[0]],
        )
      ).rows[0].id;
      assert.notEqual(a, next);
      assert.equal((await catalog(user)).items.find((q) => q.id === ids[0]).attempts, 2);
    },
  );
});
