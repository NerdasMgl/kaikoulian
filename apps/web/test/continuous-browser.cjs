// PLAYWRIGHT_MODULE, CHROME_EXECUTABLE, ESBUILD_MODULE and SIMULATED_WAV are supplied by the local verifier.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const esbuild=require(process.env.ESBUILD_MODULE||'esbuild'),path=require('node:path'),fs=require('node:fs');
(async()=>{
 const js=await esbuild.build({entryPoints:[path.join(__dirname,'continuous-adapter.ts')],bundle:true,platform:'browser',format:'iife',write:false});
 const origin=process.env.TEST_API_ORIGIN||'http://127.0.0.1:4720';const b=await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+process.env.SIMULATED_WAV]});
 let timer;try{const c=await b.newContext({permissions:['microphone']});const p=await c.newPage();await p.route(origin+'/capture-test',route=>route.fulfill({contentType:'text/html',body:'<html lang="zh"><title>会议版合成音轨录音验证</title></html>'}));
 await p.goto(origin+'/capture-test');await p.addScriptTag({content:js.outputFiles[0].text});
 async function save(){const e=await p.evaluate(()=>window.meetingCaptureEvidence);fs.writeFileSync(process.env.CAPTURE_TEST_OUTPUT||'/tmp/kkl-adapter.json',JSON.stringify({source:'真实 Chromium 采集；合成中文 WAV 作为测试声源，真实独立会议 API',events:e},null,2))}
 timer=setInterval(()=>void save().catch(()=>{}),2500);await p.evaluate(()=>window.probe());await save();
 }finally{clearInterval(timer);await b.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
