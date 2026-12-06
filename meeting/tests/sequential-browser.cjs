/* Real local Next UI, Chrome file microphone and meeting workers. Synthetic data only. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {Pool} = require('pg');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'meeting/evidence/clients');
const origin = process.env.TEST_WEB_ORIGIN || 'http://localhost:4721';
const uuid = () => crypto.randomUUID();
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const save = (file, data) => fs.writeFileSync(path.join(output, file), JSON.stringify(data, null, 2) + '\n');
const pool = new Pool({connectionString: process.env.DATABASE_URL});
async function main() {
  assert.equal(process.env.MEETING_ENV, 'meeting');
  const publicMeeting=origin==='https://106.15.138.54/meeting-1206';
  assert.ok(publicMeeting||['127.0.0.1', 'localhost'].includes(new URL(origin).hostname));
  assert.equal(new URL(process.env.DATABASE_URL).hostname, '127.0.0.1');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kkl-sequential-'));
  const capture = path.join(scratch, 'input.wav');
  const browser = await chromium.launch({channel: 'chrome', headless: true, args: [
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    '--use-file-for-fake-audio-capture=' + capture,
  ]});
  try {
    const ctx = await browser.newContext({permissions: ['microphone'], viewport: {width: 390, height: 844}});
    const req = ctx.request;
    async function read(route) { const res = await req.get(origin + '/api' + route); assert.ok(res.ok(), route + ' ' + res.status());return res.json(); }
    if(publicMeeting){
      const invitation=JSON.parse(fs.readFileSync(path.join(root,'.meeting/edge-invitation.json')));
      const enrolled=await req.get(invitation.registration,{maxRedirects:0});assert.equal(enrolled.status(),303);
    }
    const username = 'sequential_' + uuid().slice(0, 12);const password=uuid()+uuid();
    const reg = await req.post(origin + '/api/auth/register', {data: {username, password, deviceId: uuid(),client:'web'}});
    assert.equal(reg.status(), 201);
    const me = await read('/me');
    const marked = await pool.query("UPDATE users SET simulated=true WHERE id=$1 AND username=$2 AND role='candidate' RETURNING id", [me.id,username]);
    assert.equal(marked.rowCount, 1);
    const page = await ctx.newPage();page.setDefaultTimeout(25000);
    await page.routeWebSocket('**/_next/hmr*', ws=>ws.close());
    // Observe the real permission/stream event. Never change the stream, recorder or clock.
    await page.addInitScript(() => {
      const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        const stream = await gum(constraints);window.qaMicrophoneReadyAt=performance.now();return stream;
      };
    });
    await page.goto(origin);await page.locator('h1').first().waitFor();
    if(await page.getByRole('heading',{name:'登录开口练'}).count()){
      await page.locator('[name=username]').fill(username);await page.locator('[name=password]').fill(password);
      await page.getByRole('button',{name:'登录',exact:true}).click();
    }
    try{await page.getByRole('heading',{name:'面试题架'}).waitFor();}catch(e){console.error('进入题架失败',await page.title(),(await page.locator('body').innerText()).split('\n').slice(0,6).join(' / '));throw e;}
    const creditsBefore = await read('/credits');
    const count = async () => (await pool.query('SELECT count(*)::int AS n FROM practice_sessions WHERE account_id=$1',[me.id])).rows[0].n;
    const countBefore = await count();
    await page.locator('.book').first().click();
    await ctx.setOffline(true);
    assert.equal(await page.evaluate(()=>navigator.onLine), false);
    await page.getByRole('button',{name:'检查麦克风并开始'}).click();
    const notice = page.locator('p.notice.error[role=alert]');await notice.waitFor();
    const offlineNotice = (await notice.innerText()).trim();assert.ok(offlineNotice);
    if(process.argv.includes('--expect-chinese')){assert.match(offlineNotice,/[\u3400-\u9fff]/);assert.doesNotMatch(offlineNotice,/Failed to fetch/i);}
    assert.equal(await page.getByRole('button',{name:'开始回答',exact:true}).count(), 0);
    const countOffline = await count();
    await ctx.setOffline(false);
    const afterOffline = await read('/credits');
    assert.deepEqual([countBefore,countOffline,afterOffline.available,afterOffline.consumed,afterOffline.reserved],[0,0,creditsBefore.available,0,0]);
    const cold=await browser.newContext({storageState:await ctx.storageState()});
    let coldError='';
    try{await cold.setOffline(true);const fresh=await cold.newPage();
      await fresh.goto(origin+'/?offline_check='+uuid(),{waitUntil:'domcontentloaded',timeout:10000});
    }catch(e){coldError=String(e.message).match(/net::[A-Z_]+/)?.[0]||'';}finally{await cold.close();}
    assert.equal(coldError,'net::ERR_INTERNET_DISCONNECTED');
    assert.equal(await count(),0);
    const previousPath=path.join(output,'断网开场.json');
    const previous=fs.existsSync(previousPath)?JSON.parse(fs.readFileSync(previousPath)):null;
    const previousObservation=previous&&previous.notice!==offlineNotice?{checkedAt:previous.checkedAt,notice:previous.notice}:previous?.previousObservation;
    save('断网开场.json',{checkedAt:new Date().toISOString(),previousObservation,coldNavigation:{context:'新浏览器上下文，携带该测试账号会话，从未访问此页面，首次导航前已断网',result:coldError,sessionsAfter:0},source:'Chrome DevTools 离线网络，全新模拟账号；正常浏览器、Next 和独立会议数据库',web:origin,navigatorOnline:false,notice:offlineNotice,sessionsBefore:countBefore,sessionsAfter:countOffline,availableBefore:creditsBefore.available,availableAfter:afterOffline.available,consumed:afterOffline.consumed,reserved:afterOffline.reserved});
    if(process.argv.includes('--offline-only')){console.log('断网开场已验证',offlineNotice);return;}
    await page.getByRole('button',{name:'← 返回题库'}).click();
    await page.getByRole('button',{name:/开始三题模考/}).click();
    await page.getByLabel('逐题思考作答').check();
    const titles=await page.locator('article.question-body h2').allTextContents();
    const pieces=JSON.parse(execFileSync('python3',[path.join(__dirname,'sequential-source.py'),scratch,...titles],{encoding:'utf8'}));
    const answers=pieces.filter(p=>p.kind==='answer');
    const opened=page.waitForResponse(r=>r.url()===origin+'/api/sessions'&&r.request().method()==='POST');
    await page.getByRole('button',{name:'检查麦克风并开始'}).click();
    const open=await opened;const session=await open.json();assert.ok(open.ok(),String(open.status())+' '+(session.message||''));assert.equal(session.thinking,'sequential');
    assert.deepEqual(session.items.map(x=>x.questionId),answers.map(x=>x.questionId));
    const sid=session.id;console.log('会话',sid,'界面随机选题',titles);
    const progress={checkedAt:new Date().toISOString(),source:'实际 Next 逐题思考页面、Chromium MediaRecorder 与会议 API；Chrome 文件麦克风依次播放项目既有的三个模拟回答，在两个思考间隙各插入一条唯一的合成口令。',sessionId:sid,simulated:true,questions:pieces,ui:[]};
    const note=async(kind,detail)=>{progress.ui.push({kind,relativeToPermissionMs:Math.round(await page.evaluate(()=>performance.now()-window.qaMicrophoneReadyAt)),detail});};
    async function at(ms){const remaining=await page.evaluate(t=>t-(performance.now()-window.qaMicrophoneReadyAt),ms);if(remaining>0)await wait(remaining);}
    const go=page.getByRole('button',{name:'开始回答',exact:true});
    for(let i=0;i<3;i++){
      await go.waitFor();
      const phase=i===0?'麦克风已就绪，开始回答后录音':'正在思考下一题，这段声音不计入本题回答';
      await page.getByText(phase,{exact:true}).waitFor();
      await note('思考',phase);
      await at(i===0?1400:answers[i].startMs-1100);
      await go.click();await page.getByText('正在记录这道题的回答',{exact:true}).waitFor();await note('录音作答',titles[i]);
      await at(answers[i].endMs+900);
      if(i<2)await page.getByRole('button',{name:'下一题',exact:true}).click();
      else await page.getByRole('button',{name:'结束作答并交卷',exact:true}).click();
    }
    await page.getByRole('heading',{name:'模考复盘'}).waitFor();
    console.log('三题已交卷');fs.writeFileSync(path.join(scratch,'session.json'),JSON.stringify({sessionId:sid,accountId:me.id}));
    let row;const until=Date.now()+9*60*1000;
    do{row=await read('/sessions/'+sid);if(['ready','final_failed','input_insufficient','retryable_failed'].includes(row.state))break;await wait(1500)}while(Date.now()<until);
    assert.equal(row.state,'ready',JSON.stringify({state:row.state,items:row.items.map(i=>i.status)}));
    const settled=await read('/credits');assert.equal(settled.available,7);assert.equal(settled.consumed,3);assert.equal(settled.reserved,0);
    const q=await pool.query(`SELECT i.ordinal,a.id AS attempt_id,a.question_id,m.asset_id,m.intervals,t.id AS transcript_id,t.source AS transcript_source,t.text,t.segments,r.id AS report_id,r.schema_version
      FROM session_items i JOIN attempts a ON a.item_id=i.id JOIN attempt_media m ON m.attempt_id=a.id JOIN reports r ON r.attempt_id=a.id JOIN transcript_versions t ON t.id=r.transcript_id WHERE i.session_id=$1 ORDER BY i.ordinal`,[sid]);
    assert.equal(q.rowCount,3);const items=q.rows;assert.equal(new Set(items.map(x=>x.report_id)).size,3);assert.equal(new Set(items.map(x=>x.asset_id)).size,1);
    const qualityCheck=JSON.parse(execFileSync('python3',['-c',
      'import difflib,json,re,sys; data=json.load(sys.stdin); norm=lambda t:re.sub(r"[^\\w]","",t); print(json.dumps([round(difflib.SequenceMatcher(None,norm(a),norm(b)).ratio(),3) for a,b in data]))'
    ],{input:JSON.stringify(items.map((item,i)=>[item.text,answers[i].expected])),encoding:'utf8'}));
    for(let i=0;i<items.length;i++){assert.equal(answers[i].questionId,items[i].question_id);assert.ok(qualityCheck[i]>.65,'录音与题目的预期材料不匹配');items[i].similarityToSelectedSyntheticClip=qualityCheck[i];}
    const exclusions=[];
    for(let i=0;i<2;i++){const left=items[i].intervals.at(-1).endMs,right=items[i+1].intervals[0].startMs;assert.ok(right-left>3000);exclusions.push({itemId:'thinking'+(i+1),startMs:left,endMs:right});}
    for(const item of items){for(const seg of item.segments)assert.ok(item.intervals.some(t=>seg.startMs>=t.startMs&&seg.endMs<=t.endMs));assert.doesNotMatch(item.text,/鲸鱼|苹果|口袋/);}
    const original=await req.get(origin+'/api/attempts/'+items[0].attempt_id+'/audio');assert.ok(original.ok());const originalFile=path.join(scratch,'original.webm');fs.writeFileSync(originalFile,await original.body());
    const py=process.env.MEETING_EVIDENCE_ASR_PYTHON||process.env.MEETING_PYTHON||'python3';
    const gapASR=JSON.parse(execFileSync(py,[path.join(root,'services/processing-python/consume.py'),'asr',originalFile],{input:JSON.stringify(exclusions),encoding:'utf8',maxBuffer:8*1024*1024}));
    assert.match(gapASR.items[0].text,/鲸鱼|鲸|海里游泳/);
    assert.match(gapASR.items[1].text,/苹果|口袋/);
    const summary=(await pool.query('SELECT id,report_ids,body FROM mock_summaries WHERE session_id=$1',[sid])).rows[0];assert.deepEqual([...summary.report_ids].sort(),items.map(x=>x.report_id).sort());
    const ledger=(await pool.query("SELECT id,amount,reference FROM credit_ledger WHERE account_id=$1 AND kind='consume'",[me.id])).rows;assert.equal(ledger.length,1);assert.equal(ledger[0].amount,-3);
    const modelCalls=(await pool.query('SELECT id,purpose,status,actual_model,started_at,ended_at FROM model_calls WHERE session_id=$1 ORDER BY started_at',[sid])).rows;
    assert.equal(modelCalls.filter(x=>x.purpose==='mock_summary'&&x.status==='success').length,1);
    Object.assign(progress,{modelCalls,similarityDefinition:'对应现成模拟作答与本次 ASR 去掉标点后，按 Unicode 字符计算 SequenceMatcher 双序列相似度；此项只核验声源归属。',checkedAt:new Date().toISOString(),finalState:row.state,browserVersion:browser.version(),serverBoundaries:row.boundaries,items,excludedThinking:exclusions,independentReplay:{method:'下载该模拟场次服务器保存的原音，只将两个排除区间单独送 SenseVoice。',recordedSha256:crypto.createHash('sha256').update(fs.readFileSync(originalFile)).digest('hex'),...gapASR},summary:{id:summary.id,inputReportIds:summary.report_ids,overview:summary.body.overview},ledger:{availableBefore:creditsBefore.available,availableAfter:settled.available,consumed:settled.consumed,reserved:settled.reserved,consumptionEntries:ledger}});
    save('逐题思考三题模考.json',progress);console.log('逐题模考已交付',items.map(i=>[i.question_id,i.report_id]),'两个思考段:',gapASR.items.map(i=>i.text),'单笔:',ledger[0].amount);
  }finally{await browser.close();await pool.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
