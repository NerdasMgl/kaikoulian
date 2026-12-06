/* Records the actual candidate UI for a previously processed, explicitly simulated sample. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
(async()=>{
 const out=process.env.SCREEN_DIR||'/tmp/kkl-client-screen';fs.mkdirSync(out,{recursive:true});
 const cred=JSON.parse(fs.readFileSync(process.env.SIMULATED_ACCOUNT_FILE));const sample=JSON.parse(fs.readFileSync(process.env.DELIVERY_EVIDENCE));
 const origin=process.env.TEST_WEB_ORIGIN||'http://localhost:4721';const evidence={source:'实际 Next 考生端、独立会议 PostgreSQL 中已交付的模拟录音样本',sessionId:sample.sessionId,files:[],observations:{}};
 const b=await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE,headless:true});
 try{const ctx=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:1});const p=await ctx.newPage();p.setDefaultTimeout(30000);
 const login=await ctx.request.post(origin+'/api/auth/login',{data:{username:cred.username,password:cred.password,client:'web',deviceId:crypto.randomUUID()}});if(!login.ok())throw Error('simulation login HTTP '+login.status());
 async function shot(name){const file=name+'.png';await p.screenshot({path:path.join(out,file),animations:'disabled'});evidence.files.push(file)}
 await p.goto(origin);await p.getByRole('heading',{name:'面试题架'}).waitFor();await shot('01-手机-题架');evidence.observations.catalog=await p.locator('.book').count();
 await p.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'课程',exact:true}).click();await p.getByRole('heading',{name:'题型导读'}).waitFor();await shot('02-手机-课程');
 await p.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'练习记录'}).click();await p.getByRole('heading',{name:'我的作答'}).waitFor();await shot('03-手机-记录');
 await p.goto(origin+'/#session/'+sample.sessionId);const strengths=p.getByRole('button',{name:'答得好的地方',exact:true});await strengths.waitFor();await strengths.scrollIntoViewIfNeeded();await shot('04-手机-答得好');evidence.observations.strengths=await p.locator('article.finding').count();
 await p.getByRole('button',{name:'欠缺之处',exact:true}).click();await shot('05-手机-欠缺');evidence.observations.gaps=await p.locator('article.finding').count();
 await p.getByRole('button',{name:'下次怎么答',exact:true}).click();await p.getByRole('button',{name:'完整修改稿'}).click();await shot('06-手机-完整修改稿');
 await p.getByRole('button',{name:'修改对照'}).click();await shot('07-手机-修改对照');evidence.observations.deletions=await p.locator('del').count();evidence.observations.insertions=await p.locator('ins').count();
 await p.setViewportSize({width:1280,height:860});await shot('08-网页-改写对照');await p.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'我的',exact:true}).click();await p.getByRole('heading',{name:'练习额度'}).waitFor();await shot('09-网页-额度与授权');
 evidence.observations.browser=await b.version();evidence.observations.time=new Date().toISOString();fs.writeFileSync(path.join(out,'screens.json'),JSON.stringify(evidence,null,2));
 }finally{await b.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
