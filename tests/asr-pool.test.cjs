'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const {createAsrPool}=require('../lib/asr-pool.cjs');
const {createPool,speech}=require('../lib/recognition.cjs');
const {loadConfig}=require('../lib/config.cjs');

// A stand-in executable, with synthesis and failures selected by the first sample.
const fake=String.raw`
let data=Buffer.alloc(0),count=0;
console.log('{"ready":true}');
process.stdin.on('data',part=>{
 data=Buffer.concat([data,part]);
 const nl=data.indexOf(10);
 if(nl<0)return;
 const {id,bytes}=JSON.parse(data.subarray(0,nl));
 if(data.length<nl+1+bytes)return;
 const n=data[nl+1];
 data=Buffer.alloc(0);
 if(n===1)return process.exit(1);
 if(n===2)return;
 if(n===3)return console.log(JSON.stringify({id:id+1,segments:[]}));
 if(n===4)return console.log('x'.repeat(512001));
 if(n===5)return console.log(JSON.stringify({id,error:'ASR_DECODE'}));
 const out=Buffer.from(JSON.stringify({id,segments:[{pid:process.pid,count:++count,n,text:'测试'}]})+'\n');
 process.stdout.write(out.subarray(0,out.length-7));
 setImmediate(()=>process.stdout.write(out.subarray(out.length-7)));
});`;
function mock(t,workers=1,timeoutMs=5000){
 const pool=createAsrPool({workers,timeoutMs,command:process.execPath,args:['-e',fake],env:{}});
 t.after(()=>pool.close());
 return pool;
}
function input(n){return {data:new Uint8Array(5000).fill(n),start:0,end:1,duration:1,mime:'audio/wav'}}
async function ready(pool,n=1){
 const deadline=Date.now()+5000;
 while(pool.available()!==n&&Date.now()<deadline)await sleep(10);
 assert.equal(pool.available(),n);
}

test('常驻转写进程并发有界，二进制录音按任务隔离，模型进程可复用',async t=>{
 const pool=mock(t,2);
 const a=pool.transcribe(input(10)),b=pool.transcribe(input(11));
 assert.equal(pool.stats().busy,2);
 await assert.rejects(pool.transcribe(input(12)),{code:'ASR_BUSY'});
 const [[first],[second]]=await Promise.all([a,b]);
 assert.notEqual(first.pid,second.pid);
 assert.deepEqual([first.n,second.n],[10,11]);
 assert.equal(first.text,'测试');
 assert.equal(pool.available(),2);
 await assert.rejects(pool.transcribe(input(5)),{code:'ASR_DECODE'});
 const [third]=await pool.transcribe(input(12));
 assert.equal(third.pid,first.pid);
 assert.equal(third.count,2);
 assert.equal(pool.stats().restarts,0);
});

test('进程崩溃、错误任务编号及超长响应触发重启，不跨任务接收内容',async t=>{
 const pool=mock(t);
 let notifications=0;
 pool.onAvailable(()=>notifications++);
 await ready(pool);
 for(const n of [1,3,4]){
  await assert.rejects(pool.transcribe(input(n)),{code:n===1?'ASR_UNAVAILABLE':'ASR_INVALID'});
  await ready(pool);
  const [next]=await pool.transcribe(input(10));
  assert.equal(next.n,10);
  assert.equal(next.count,1);
 }
 assert.equal(notifications,4);
 assert.equal(pool.stats().restarts,3);
});

test('撤回和超时结束在途进程，停服不再拉起',async t=>{
 const pool=mock(t,1,1500);
 await ready(pool);
 const controller=new AbortController();
 const pending=pool.transcribe({...input(2),signal:controller.signal});
 controller.abort();
 await assert.rejects(pending,{code:'ASR_ABORTED'});
 await ready(pool);
 await assert.rejects(pool.transcribe(input(2)),{code:'ASR_TIMEOUT'});
 await ready(pool);
 const another=pool.transcribe(input(2));
 pool.close();
 await assert.rejects(another,{code:'ASR_ABORTED'});
 await assert.rejects(pool.transcribe(input(10)),{code:'ASR_UNAVAILABLE'});
 assert.equal(pool.available(),0);
 assert.equal(pool.stats().restarts,2);
});

test('不存在的 Python 解释器不会卡住启动任务',async t=>{
 const pool=createPool(loadConfig({ASR_PYTHON:'/nonexistent/kkl-no-python'}));
 t.after(()=>pool.close());
 await assert.rejects(pool.transcribe(input(10)),{code:'ASR_UNAVAILABLE'});
 assert.equal(pool.available(),0);
});

test('真实 Python 消息协议可连续处理含换行的录音，解码模型使用替身',async t=>{
 if(process.platform==='win32')return t.skip('需要 POSIX 环境');
 const py=spawnSync('python3',['-I','-B','-c','import sys; print(sys.executable)'],{encoding:'utf8'});
 if(py.status!==0)return t.skip('未安装 Python 3');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kkl-asr-'));
 const script=path.join(dir,'python');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.writeFileSync(script,`#!${py.stdout.trim()} -I
import importlib.util, os, sys
assert 'KKL_ADMIN' not in os.environ
spec = importlib.util.spec_from_file_location("speech", sys.argv[3])
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
assert str(worker.MODEL) == '/fake/models'
def recognize(pcm, start, end, model):
    model.append(1)
    return [{"calls":len(model), "size":len(pcm), "sample":pcm[-1]}]
worker.load_model = lambda: ([], None)
worker.recognize = recognize
worker.decode = lambda src, *args: src.read()
worker.serve(sys.stdout)
`,{mode:0o700});
 const limits=loadConfig({ASR_PYTHON:script,ASR_MODEL_DIR:'/fake/models',ASR_TIMEOUT_SECONDS:'5'});
 const pool=createPool(limits);
 t.after(()=>pool.close());
 const audio=Buffer.alloc(512001,10);
 assert.deepEqual(await pool.transcribe({...input(10),data:audio}),[{calls:1,size:audio.length,sample:10}]);
 await assert.rejects(pool.transcribe({...input(15),mime:'bad'}),{code:'ASR_INPUT'});
 assert.deepEqual(await pool.transcribe(input(30)),[{calls:2,size:5000,sample:30}]);
 assert.deepEqual(await speech(input(40),limits),[{calls:1,size:5000,sample:40}]);
});
