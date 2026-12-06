/* Real Chromium microphone/MediaRecorder and HTTP/API. Use a synthetic WAV only. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const crypto=require('node:crypto'), fs=require('node:fs');
const mode=process.env.CAPTURE_TEST_MODE||'single';
const out=process.env.CAPTURE_TEST_OUTPUT||'/tmp/kkl-browser-capture.json';
const start=Date.now(),log={test:mode,source:'Chromium with explicitly simulated microphone audio',events:[],exceptions:[]};
function mark(type,extra={}){log.events.push({type,elapsedMs:Date.now()-start,...extra});fs.writeFileSync(out,JSON.stringify(log,null,2))}
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_EXECUTABLE, args:['--autoplay-policy=no-user-gesture-required','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',...(process.env.SIMULATED_WAV?['--use-file-for-fake-audio-capture='+process.env.SIMULATED_WAV]:[])]});
 let page;
 try{
 const context=await browser.newContext({viewport:{width:390,height:844},permissions:['microphone']});page=await context.newPage();await page.routeWebSocket('**/_next/hmr*',socket=>socket.close());page.setDefaultTimeout(22000);
 page.on('pageerror',e=>log.exceptions.push(e.message));page.on('dialog',d=>d.accept());let sid;
 page.on('response',async response=>{const u=new URL(response.url());if(u.pathname.startsWith('/api/')&&response.status()>=400&&response.status()!==401){const e=await response.json().catch(()=>({}));mark('server rejected',{path:u.pathname,status:response.status(),message:e.message})}if(u.pathname==='/api/sessions'&&response.request().method()==='POST'&&response.ok()){const data=await response.json();sid=data.id;log.sessionId=sid;mark('server-created',{mode:data.mode,thinking:data.thinking,timeLimitMs:Date.parse(data.deadlineAt)-Date.parse(data.startedAt)})}
 if(u.pathname.endsWith('/finish')||u.pathname.endsWith('/confirm')||u.pathname.endsWith('/events')&&JSON.parse(response.request().postData()||'{}').type!=='heartbeat')mark('API '+u.pathname.split('/').at(-1),{status:response.status()});});
 await page.goto(process.env.TEST_WEB_ORIGIN||'http://127.0.0.1:4721');
 await page.getByRole('button',{name:'没有账号？创建练习账号'}).click();await page.locator('[name=username]').fill('qa_'+crypto.randomBytes(6).toString('hex'));
 await page.locator('[name=password]').fill(crypto.randomBytes(18).toString('base64url'));await page.getByRole('button',{name:'创建账号并进入'}).click();
 await page.getByRole('heading',{name:'面试题架'}).waitFor();mark('catalog',{questions:await page.locator('.book').count()});
 if(mode==='long'){await page.getByRole('button',{name:/开始三题模考/}).click();await page.getByLabel('集中思考后连续作答').check()}else await page.locator('.book').first().click();
 await page.getByRole('button',{name:'检查麦克风并开始'}).click();const go=page.getByRole('button',{name:'开始回答',exact:true});await go.waitFor();
 if(mode==='long')await page.waitForTimeout(120000);await go.click();await page.getByText('正在记录这道题的回答').waitFor();mark('real recording');
 if(mode==='long'){await page.waitForTimeout(610000);await page.getByRole('button',{name:'下一题',exact:true}).click();mark('boundary 1');await page.waitForTimeout(17000);await page.getByRole('button',{name:'下一题',exact:true}).click();mark('boundary 2');await page.waitForTimeout(17000)}
 else await page.waitForTimeout(5500);
 await page.getByRole('button',{name:'结束作答并交卷'}).click();await page.getByRole('heading',{name:mode==='long'?'模考复盘':'作答复盘'}).waitFor();mark('review');
 if(!sid)throw Error('no server session ID');
 const read=()=>page.evaluate(async id=>{const r=await fetch('/api/sessions/'+id);const s=await r.json();return {state:s.state,items:s.items.map(i=>({status:i.status,hasTranscript:!!i.transcript,hasReport:!!i.report})),boundaries:s.boundaries}},sid);
 log.result=await read();log.passedUI=true;mark('done');
 }catch(e){if(page){log.lastPage=(await page.locator('body').innerText()).slice(0,780)}throw e}finally{await browser.close()}
}
main().catch(e=>{log.failure=e.message;mark('failed');process.exitCode=1});
