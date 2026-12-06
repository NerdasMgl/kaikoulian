/* Drive one short browser capture through the HTTPS entry and both directions of its upload route. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..');
const base='https://106.15.138.54/meeting-1206';
const origin=new URL(base).origin;
async function run(){
  const wav=process.env.SIMULATED_WAV;
  if(!wav||!fs.existsSync(wav))throw Error('指定合成测试音轨 SIMULATED_WAV');
  const digest=crypto.createHash('sha256').update(fs.readFileSync(wav)).digest('hex');
  const bundle=JSON.parse(fs.readFileSync(path.join(root,'.meeting/public-signup-test.json')));
  const b=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+wav]});
  try{
    const c=await b.newContext({permissions:['microphone'],viewport:{width:390,height:844}});
    const p=await c.newPage();
    p.on('dialog',d=>d.accept());
    await p.goto(base);await p.locator('[name=username]').fill(bundle.username);
    await p.locator('[name=password]').fill(bundle.password);
    await p.getByRole('button',{name:'登录',exact:true}).click();
    await p.getByRole('heading',{name:'面试题架'}).waitFor();
    const found=[];p.on('response',r=>{
      const u=new URL(r.url());
      if(u.origin===origin&&u.pathname.startsWith('/meeting-1206/api/')&&r.request().method()!=='GET'){
        found.push({kind:u.pathname.includes('/media-put/')?'media-put':u.pathname.split('/').at(-1),status:r.status()});
      }
    });
    await p.locator('.book').first().click();
    const started=p.waitForResponse(r=>r.url()===base+'/api/sessions'&&r.request().method()==='POST');
    await p.getByRole('button',{name:'检查麦克风并开始'}).click();const start=await started;
    assert.ok(start.ok(),'start '+start.status());
    const sid=(await start.json()).id;
    await p.getByRole('button',{name:'开始回答',exact:true}).click();
    await p.getByText('正在记录这道题的回答').waitFor();
    await p.waitForTimeout(5600);
    await p.getByRole('button',{name:'结束作答并交卷'}).click();
    await p.getByRole('heading',{name:'作答复盘'}).waitFor();let row;
    const until=Date.now()+180000;
    while(Date.now()<until){
      const r=await c.request.get(base+'/api/sessions/'+sid);assert.ok(r.ok());
      row=await r.json();if(['ready','input_insufficient','final_failed'].includes(row.state))break;
      await p.waitForTimeout(1200);
    }
    assert.ok(['ready','input_insufficient'].includes(row.state),row.state);
    assert.ok(found.some(x=>x.kind==='media-put'&&x.status<300));
    assert.ok(found.some(x=>x.kind==='confirm'&&x.status<300));
    const credits=await(await c.request.get(base+'/api/credits')).json();
    const item=row.items[0];const audio=await c.request.get(base+'/api/attempts/'+item.attemptId+'/audio',{headers:{Range:'bytes=0-127'}});
    assert.equal(audio.status(),206);
    const results={checkedAt:new Date().toISOString(),endpoint:base,source:'Chrome 虚拟麦克风播放合成语音，真实公网网页录制 5.6 秒并提交，独立会议后台实际处理',wavSha256:digest,sessionId:sid,attemptId:item.attemptId,state:row.state,transcriptStored:!!item.transcript,audioRange:audio.headers()['content-range'],events:found,available:credits.available,reserved:credits.reserved,consumed:credits.consumed};
    fs.writeFileSync(path.join(root,'meeting/evidence/edge/public-recording.json'),JSON.stringify(results,null,2)+'\n');
    console.log('公网开录、原音上传及收据已验证。处理结果',row.state);
  }finally{await b.close();}
}
run().catch(e=>{console.error(e.message.replace(/([?&]sig=)[a-f0-9]+/g,'$1[隐去]'));process.exitCode=1;});
