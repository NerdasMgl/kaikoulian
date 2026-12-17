'use strict';
// Only this private socket service can read the API key.
const fs=require('node:fs'),http=require('node:http');
const {coach}=require('./coach.cjs');
const {loadConfig}=require('./config.cjs');
const model='deepseek-flash';
function serve(limits=loadConfig(),evaluate=coach){
 const socketPath=limits.KKL_COACH_SOCKET;
 let running=0;
 const server=http.createServer(async(req,res)=>{
  let held=false;
  const ctrl=new AbortController();
  res.on('close',()=>{if(!res.writableEnded)ctrl.abort()});
  function finish(status,obj){
   if(res.destroyed||res.writableEnded)return;
   res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
   res.end(JSON.stringify(obj))
  }
  try{
   if(req.method!=='POST'||req.url!=='/review'||req.headers['content-type']!=='application/json')return finish(404,{});
   if(running>=limits.DEEPSEEK_CONCURRENCY)return finish(429,{code:'COACH_BUSY'});
   running++;held=true;
   let bytes=0;const blocks=[];
   for await(const b of req){bytes+=b.length;if(bytes>768*1024)return finish(413,{code:'COACH_INPUT'});blocks.push(b)}
   const {question,segments,previous}=JSON.parse(Buffer.concat(blocks));
   let key;try{key=(await fs.promises.readFile(limits.DEEPSEEK_KEY_FILE,'utf8')).trim()}catch{return finish(503,{code:'COACH_CONFIG'})}
   if(ctrl.signal.aborted)return;
   const report=await evaluate({question,segments,...(previous?{previous}:{}),signal:ctrl.signal,
    config:{url:'https://api.deepseek.com/chat/completions',key,model,timeoutMs:limits.DEEPSEEK_TIMEOUT_SECONDS*1000}});
   finish(200,{report})
  }catch(e){
   const code=/^COACH_[A-Z_0-9]{1,32}$/.test(e.code)?e.code:'COACH_SERVICE';
   finish(502,{code})
  }finally{if(held)running--}
 });
 server.requestTimeout=15000;
 server.headersTimeout=10000;
 if(fs.existsSync(socketPath)&&fs.lstatSync(socketPath).isSocket())fs.unlinkSync(socketPath);
 server.listen(socketPath,()=>fs.chmodSync(socketPath,0o660));
 return server
}
function review({question,segments,previous,signal},limits=loadConfig()){
 return new Promise((resolve,reject)=>{
  const fail=c=>reject(Object.assign(Error('AI 服务暂时不可用'),{code:c}));
  const req=http.request({socketPath:limits.KKL_COACH_SOCKET,path:'/review',method:'POST',signal,
   headers:{'Content-Type':'application/json'},timeout:limits.DEEPSEEK_TIMEOUT_SECONDS*1000+5000},res=>{
   let text='';res.setEncoding('utf8');
   res.on('error',()=>fail('COACH_UNAVAILABLE'));
   res.on('data',s=>{text+=s;if(text.length>1400000)req.destroy()});
   res.on('end',()=>{try{
    const obj=JSON.parse(text);
    if(res.statusCode===200&&obj.report?.rules?.length>=3&&obj.report.rules.length<=8)return resolve(obj.report);
    fail(/^COACH_[A-Z_0-9]{1,32}$/.test(obj.code)?obj.code:'COACH_SERVICE')
   }catch{fail('COACH_SERVICE')}})
  });
  req.on('timeout',()=>{fail('COACH_TIMEOUT');req.destroy()});
  req.on('error',()=>fail(signal?.aborted?'COACH_ABORTED':'COACH_UNAVAILABLE'));
  req.end(JSON.stringify({question,segments,...(previous?{previous}:{})}))
 })
}
if(require.main===module){process.umask(0o007);serve()}
module.exports={review,model,serve};
