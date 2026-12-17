// Only synthetic speech and a disposable application with separate accounts.
// This exercises the same service, HTTP and model code without opening any live database.
const {start}=require('../server.cjs');
const limits=require('../lib/config.cjs').loadConfig();
const {token}=require('../lib/store.cjs');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-qa-')),fixture=path.join(dir,'synthetic.webm');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let stage='synthesis',app;
async function run(){
 const tick=Date.now();
 const synth=cp.spawnSync(limits.ASR_PYTHON,['-I','-B',path.join(__dirname,'voice-fixture.py'),fixture],{encoding:'utf8',timeout:75000});
 if(synth.status!==0)throw Error(/^FIXTURE_[A-Z_]+$/.test(synth.stderr?.trim())?synth.stderr.trim():'FIXTURE_ERROR');
 const duration=+synth.stdout.trim(),audio=fs.readFileSync(fixture);
 assert.ok(duration>5&&duration<120);console.log('Synthetic RG-028, WebM seconds',duration);
 stage='http';const admin=token(),origin='http://127.0.0.1';
 const host='127.0.0.1';
 app=start({admin,dir,origin,operator:'QA',contact:'qa@example.invalid',ai:true,limits:{...limits,ASR_WORKERS:1,AI_RETRY_MAX:0}});
 await new Promise((ok,bad)=>app.server.listen(0,host,ok).on('error',bad));
 const client=()=>{
  let cookie='',uid='';
  async function api(url,obj,blob){
   const headers={origin,host,cookie,'x-account':uid,'x-kkl':'1','content-type':blob?'audio/webm':'application/json'};
   if(blob)headers['x-recording']=encodeURIComponent(JSON.stringify(obj));
   return new Promise((ok,bad)=>{
    const req=require('node:http').request({host,port:app.server.address().port,path:'/api/'+url,headers,method:obj?'POST':'GET'},res=>{
     if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0];
     let raw='';res.setEncoding('utf8');res.on('data',s=>raw+=s);res.on('end',()=>{
      if(res.statusCode>=300)return bad(Error('PROBE_HTTP_'+res.statusCode));
      try{const data=JSON.parse(raw);if(url==='me')uid=data.user?.id;ok(data)}catch{bad(Error('JSON'))}
     })
    });
    req.on('error',bad);req.end(blob||(obj?JSON.stringify(obj):undefined))
   })
  }
  return api
 };
 const teacher=client(),student=client();
 await teacher('login',{code:admin,studio:true});await teacher('me');await teacher('cycle/start',{});
 const {codes}=await teacher('invite',{role:'student',count:1});
 await student('login',{code:codes[0]});const {notice,aiNotice,user}=await student('me');
 await student('consent',{hash:notice.hash,version:notice.version,agree:true,audio:true,aiAccepted:true,aiHash:aiNotice.hash});
 const {id}=await student('recordings',{studentId:user.id,clientId:token(),mode:'single',duration,marks:[0],qs:['RG-028'],versions:[1]},audio);
 stage='processing';let status='';
 while(Date.now()-tick<340000){
  const task=(await teacher('records?id='+id)).ai[0];
  if(task.status!==status){status=task.status;console.log('Stage',status,'segments',task.segments.length,'elapsed',(Date.now()-tick)/1000)}
  if(status==='empty'||status==='failed')throw Error(task.problem||'NO_AUDIO');
  if(status==='ready'){
   const {segments,report}=task;
   assert.ok(segments.length>=2&&segments.every(s=>s.start>=0&&s.end<=duration));
   assert.equal(report.rules.length,7);assert.equal(report.edits.length,segments.length);
   assert.ok(report.gaps.length+report.strengths.length);
   const result=(await student('records?id='+id)).ai[0];assert.deepEqual(result.report,report);
   for(const edit of report.edits)assert.equal(edit.parts.filter(p=>p.kind!=='add').map(p=>p.text).join(''),segments.find(s=>s.id===edit.id).text);
   console.log('Model',task.reviewModel,'items',report.rules.length,'score',report.score,'edits',report.edits.length,'gaps',report.gaps.length);
   console.log('ASR',segments.map(s=>s.text).join(' ').slice(0,160));
   console.log('Review',report.summary.slice(0,160));
   stage='cleanup';await student('withdraw',{confirm:true});
   assert.equal((await teacher('records')).length,0);
   assert.equal(app.store.get('SELECT count(*) n FROM ai_tasks').n,0);
   console.log('PASS signed-in student and teacher see same report. QA rows cleared.');return
  }
  await wait(600)
 }
 throw Error('TIMEOUT')
}
run().catch(e=>{console.log('NOT READY',stage,/^[A-Z_0-9]+$/.test(e.message)?e.message:e.name);process.exitCode=1}).finally(async()=>{
 if(app)await new Promise(r=>app.server.close(r));
 fs.rmSync(dir,{recursive:true,force:true})
});
