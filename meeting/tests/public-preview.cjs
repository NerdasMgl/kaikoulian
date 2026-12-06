/* Exercise the public meeting entry using only isolated demo accounts. Private links and tokens stay on this Mac. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const base = 'https://106.15.138.54/meeting-1206';
const host = new URL(base).origin;
const secret = (name) => JSON.parse(fs.readFileSync(path.join(root, '.meeting', name), 'utf8'));
const receipt = (name) => JSON.parse(fs.readFileSync(path.join(root,'meeting/evidence/processing',name+'-report.json'),'utf8'));
const out = path.join(root, 'meeting/evidence/edge');
const api = (s) => base + '/api/' + s;

async function login(ctx, who, client = 'web') {
  const response = await ctx.request.post(api('auth/login'), {
    data: {username:who.username,password:who.password,client,deviceId:crypto.randomUUID()},
    headers:{Origin:host}
  });
  assert.ok(response.ok(), 'public login '+response.status());
  return response.json();
}

async function main() {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  const checks = {};
  const read = async (ctx, endpoint, opts) => {
    const res = await ctx.request.get(api(endpoint), opts);
    assert.ok(res.ok(),endpoint+' HTTP '+res.status());
    return res.json();
  };
  try {
    const ctx = await browser.newContext({viewport:{width:390,height:844}});
    const anonymous = await ctx.request.get(api('history'));
    assert.equal(anonymous.status(),401);
    const signup = await ctx.request.post(api('auth/register'),{data:{},headers:{Origin:host}});
    assert.equal(signup.status(),403);
    const downloadWithoutLogin = await ctx.request.get(base+'/download/android',{maxRedirects:0});
    assert.equal(downloadWithoutLogin.status(),303);
    const invite = secret('edge-invitation.json');
    const openInvite = await ctx.request.get(invite.registration,{maxRedirects:0});
    assert.equal(openInvite.status(),303);
    assert.ok((await ctx.cookies()).some(x=>x.name==='kkl_meeting_enrol'&&x.secure&&x.httpOnly));
    const rejected = await ctx.request.post(api('auth/register'),{data:{},headers:{Origin:host}});
    assert.equal(rejected.status(),400);
    checks.invitation = {beforeInvitation:403,validInvitationRedirect:303,formValidationAfterInvitation:400};
    checks.anonymousHistory = anonymous.status();

    // Keep one explicitly simulated sign-up probe across repeat runs.
    const signupFile=path.join(root,'.meeting','public-signup-test.json');
    if (!fs.existsSync(signupFile)) {
      fs.writeFileSync(signupFile,JSON.stringify({username:'sim_edge_'+crypto.randomBytes(6).toString('hex'),password:crypto.randomBytes(30).toString('base64url')}),{mode:0o600,flag:'wx'});
    }
    const probe=secret('public-signup-test.json');
    const registration=await ctx.request.post(api('auth/register'),{data:{...probe,deviceId:crypto.randomUUID(),client:'web'},headers:{Origin:host}});
    assert.ok([201,409].includes(registration.status()),'protected signup '+registration.status());
    await login(ctx,probe);
    const welcome=await read(ctx,'credits');
    assert.equal(welcome.entries.filter(e=>e.kind==='welcome').length,1);
    assert.equal(welcome.entries.find(e=>e.kind==='welcome').amount,10);
    if(registration.status()===201)assert.equal(welcome.available,10);
    const cross=await ctx.request.get(api('attempts/'+receipt('repeat').items[0].attemptId+'/audio'));
    assert.equal(cross.status(),404);
    checks.realMeetingRegistration={createdOrAlreadyRegistered:registration.status(),welcomeGrants:1,welcomeAmount:10,currentAvailable:welcome.available,otherCandidateAudio:404};
    const health = await read(ctx,'health');
    assert.equal(health.environment,'meeting'); checks.health = health;
    const who = secret('processing-demo-account.json');
    const logged = await login(ctx,who);
    const cookie = (await ctx.cookies()).find(x=>x.name==='kkl_meeting');
    assert.ok(cookie && cookie.secure && cookie.httpOnly && cookie.sameSite==='Strict');
    assert.equal(cookie.path,'/meeting-1206/');
    checks.browserCookie = {secure:cookie.secure,httpOnly:cookie.httpOnly,sameSite:cookie.sameSite,path:cookie.path};
    const downloaded=await ctx.request.get(base+'/download/android',{timeout:120000});
    assert.equal(downloaded.status(),200);
    const binary=await downloaded.body();
    const manifest=JSON.parse(fs.readFileSync(path.join(root,'releases/meeting/2026-12-06.json'),'utf8'));
    const apk=manifest.nativeArtifacts.find(f=>f.name.endsWith('-android-arm64.apk'));
    assert.equal(binary.length,apk.bytes);
    assert.equal(crypto.createHash('sha256').update(binary).digest('hex'),apk.sha256);
    checks.androidDownload={anonymousRedirect:303,authenticatedStatus:200,bytes:binary.length,sha256:apk.sha256};
    const me = await read(ctx,'me'); assert.equal(me.id,logged.user.id);
    const catalog = await read(ctx,'questions'); assert.equal(catalog.items.length,8);
    const history = await read(ctx,'history');
    checks.catalogItems = catalog.items.length;
    checks.publishedDemoRecords = {};
    for(const name of ['single','mock','repeat']) {
      const sample=receipt(name);
      assert.ok(history.items.some(x=>x.id===sample.sessionId));
      const detail=await read(ctx,'sessions/'+sample.sessionId);
      assert.equal(detail.state,'ready');
      assert.deepEqual(detail.items.map(x=>x.report.id),sample.items.map(x=>x.report.id));
      assert.equal(detail.summary?.id,sample.summary?.id);
      checks.publishedDemoRecords[name]={items:detail.items.length,reportIds:detail.items.map(x=>x.report.id),summaryId:detail.summary?.id??null};
    }
    const clip=receipt('repeat').items[0].attemptId;
    const audio=await ctx.request.get(api('attempts/'+clip+'/audio'),{headers:{Range:'bytes=0-63'}});
    assert.equal(audio.status(),206); assert.equal((await audio.body()).length,64);
    checks.authorizedAudio={status:206,contentType:audio.headers()['content-type'],range:audio.headers()['content-range']};
    const ownStaff=await ctx.request.get(api('ops/meta'));
    assert.equal(ownStaff.status(),403); checks.candidateStaffAccess=403;
    const second = await browser.newContext();
    const phone = await login(second,who,'mobile');
    assert.ok(phone.token);
    const authorization={headers:{Authorization:'Bearer '+phone.token}};
    const mobileMe=await read(second,'me',authorization);
    assert.equal(mobileMe.id,me.id); assert.deepEqual(mobileMe.credits,me.credits);
    const mobileHistory=await read(second,'history',authorization);
    assert.deepEqual(mobileHistory.items.map(x=>x.id),history.items.map(x=>x.id));
    checks.secondClient={transport:'同一公网 API 的手机令牌协议',sameAccount:true,sameHistory:true,sameCredits:true};
    const p=await ctx.newPage();
    await p.goto(base+'#session/'+receipt('repeat').sessionId);
    await p.getByRole('button',{name:'答得好的地方',exact:true}).waitFor();
    await p.getByRole('button',{name:'下次怎么答',exact:true}).click();
    await p.getByRole('button',{name:'修改对照',exact:true}).click();
    const count=await p.locator('ins,del').count(); assert.ok(count>0);
    fs.mkdirSync(out,{recursive:true});
    await p.screenshot({path:path.join(out,'公网手机比例-修改对照.png'),animations:'disabled'});
    checks.mobileViewport={width:390,height:844,actualBrowser:await browser.version(),insertionsAndDeletions:count};
    const staff=await browser.newContext({viewport:{width:1230,height:820}});
    const staffRole=process.env.MEETING_SMOKE_ROLE||'pm';
    await login(staff,secret('meeting-accounts.json').find(a=>a.role===staffRole));
    const meta=await read(staff,'ops/meta');assert.equal(meta.role,staffRole);
    const staffPage=await staff.newPage();await staffPage.goto(base+'/staff');
    await staffPage.getByRole('link',{name:'处理进度与故障',exact:true}).waitFor();
    checks.staff={role:staffRole,http:200,navigationRendered:true};
    const old=await ctx.request.get(host+'/kaikoulian-try-1126/review/');
    assert.equal(old.status(),200);checks.previousReleaseEntry=old.status();
    const file=path.join(out,'public-https.json');
    fs.writeFileSync(file,JSON.stringify({checkedAt:new Date().toISOString(),base,data:'独立会议库的模拟作答和本版真实报告，正常 HTTPS 证书验证。账号口令和邀请令牌另存。',checks},null,2)+'\n');
    console.log('公网网页、两个身份、8 道题、三份历史、原声及改写已核对。');
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e.message.replace(/join-[A-Za-z0-9_-]+/g,'[私有邀请]'));process.exitCode=1;});
