const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');const fs=require('fs'),crypto=require('crypto');
const origin=process.env.TEST_WEB_ORIGIN||'http://localhost:4721',out=process.env.CAPTURE_TEST_OUTPUT||'/tmp/kkl-browser-recovery.json',observations=[];
function persist(){fs.writeFileSync(out,JSON.stringify({source:'同版 Next、独立 API、真实 Chromium MediaRecorder，合成中文音轨',observations},null,2))}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+process.env.SIMULATED_WAV]});
 try{for(const scenario of ['refresh-during-capture','disconnect','finished-before-upload']){
  const c=await b.newContext({permissions:['microphone']});const p=await c.newPage();p.setDefaultTimeout(28000);
  try{
   const auth=await c.request.post(origin+'/api/auth/register',{data:{username:'qa_'+crypto.randomBytes(8).toString('hex'),password:crypto.randomUUID(),client:'web',deviceId:crypto.randomUUID()}});if(!auth.ok())throw Error('register '+auth.status());
   await p.goto(origin);await p.locator('.book').first().click();const created=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/sessions'&&r.request().method()==='POST');await p.getByRole('button',{name:'检查麦克风并开始'}).click();const session=await (await created).json();
   await p.getByRole('button',{name:'开始回答',exact:true}).click();await p.getByText('正在记录这道题的回答').waitFor();await p.waitForTimeout(3600);
   let local;
   if(scenario==='refresh-during-capture'){await p.reload()}
   if(scenario==='disconnect'){await c.setOffline(true);await p.getByText('正在记录这道题的回答').waitFor({state:'hidden',timeout:25000});
    local=await p.evaluate(async()=>{const db=await new Promise(r=>{const a=indexedDB.open('kaikoulian-meeting-recorder');a.onsuccess=()=>r(a.result)});return new Promise(r=>{const a=db.transaction('drafts').objectStore('drafts').getAll();a.onsuccess=()=>r(a.result.map(x=>x.phase))})});await c.setOffline(false);await p.reload()}
   if(scenario==='finished-before-upload'){await p.route('**/api/media-put/**',r=>r.abort('internetdisconnected'));await p.getByRole('button',{name:'结束作答并交卷'}).click();await p.getByRole('heading',{name:'作答复盘'}).waitFor();
    local=await p.evaluate(async()=>{const db=await new Promise(r=>{const a=indexedDB.open('kaikoulian-meeting-recorder');a.onsuccess=()=>r(a.result)});return new Promise(r=>{const a=db.transaction('drafts').objectStore('drafts').getAll();a.onsuccess=()=>r(a.result.map(x=>x.phase))})});await p.unroute('**/api/media-put/**');await p.reload()}
   let state;for(let n=0;n<25;n++){await p.waitForTimeout(800);state=await (await c.request.get(origin+'/api/sessions/'+session.id)).json();if(scenario==='finished-before-upload'?state.state!=='awaiting_upload'&&state.state!=='running':state.state==='interrupted')break}
   const balance=await (await c.request.get(origin+'/api/credits')).json();const expected=scenario==='finished-before-upload'?state.state!=='interrupted'&&state.state!=='running':state.state==='interrupted';
   observations.push({scenario,sessionId:session.id,localPhase:local??'页面在录制中刷新',state:state.state,consumed:balance.consumed,reserved:balance.reserved,deadlineUnchanged:state.deadlineAt===session.deadlineAt,expected});persist();if(!expected)throw Error('unexpected state');
  }catch(e){observations.push({scenario,error:e.message,ui:(await p.locator('body').innerText()).slice(0,530)});persist();throw e}finally{await c.close()}
 }}finally{await b.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
