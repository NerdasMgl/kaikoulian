/* 开口练 · 学员端。只有登录、同意测试说明后才会由入口启动。 */
(() => {
'use strict';
const $=id=>document.getElementById(id);
let root,dlg,me,live=false,epoch=0,toastTimer=0,timer=0,page='home',cat=0,tab=0,qId='',from='home',reportId='',session=null,awaitingStart=false,submission=null,loading=false;
// iOS speech synthesis and microphone capture may compete for the same audio session.
const iosCapture=/Kaikoulian-iOS|iPhone|iPad|iPod/i.test(window.navigator?.userAgent||'') ||
  (window.navigator?.platform==='MacIntel' && navigator.maxTouchPoints>1);
let db={star:[],idx:0,big:false,autoRead:!iosCapture,qs:[],records:[]};
let inputMuted=false,examPaper=null,micNote='';
const I=(...args)=>window.ico(...args);
const cats=['综合分析','组织管理','人际沟通','应急应变'],cicons=['layers','calendar','message','bolt'],tints=['','purple','good','hot'];
const E=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(label,act,cls='btn',icoName='',attr='')=>`<button type="button" class="${cls}" data-a="${E(act)}" ${attr}>${icoName?I(icoName,18):''}${E(label)}</button>`;
const ib=(i,act,label,cls='')=>`<button type="button" class="ib ${cls}" data-a="${E(act)}" title="${E(label)}" aria-label="${E(label)}">${I(i)}</button>`;
const tag=(t,c='')=>`<span class="tag ${c}">${E(t)}</span>`;
const stamp=(icon,cls='')=>`<span class="stamp ${cls}">${I(icon,22)}</span>`;
const empty=t=>`<div class="empty">${I('inbox',35)}${E(t)}</div>`;
const art=(n,c='')=>`<img class="art ${c}" alt="" draggable="false" src="./${n}.webp">`;
const listItem=(title,desc,a,pre='',end='')=>`<button class="item" data-a="${E(a)}">${pre}<span class="grow"><strong>${E(title)}</strong>${desc?`<span class="meta">${E(desc)}</span>`:''}</span>${end||I('next',17)}</button>`;
const tabs=(names,val,a,cls='tabs')=>`<div class="${cls}">${names.map((n,i)=>btn(n,a+':'+i,i==val?'sel':'','',`aria-pressed="${i==val}"`)).join('')}</div>`;
const pad=n=>String(n).padStart(2,'0'),fmt=s=>pad(Math.floor((s||0)/60))+':'+pad(Math.floor((s||0)%60));
const dayOf=t=>{const d=new Date(t);return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())};
const dateText=(t,time=true)=>{let d=new Date(t), diff=dayOf(t)===dayOf(Date.now())?'今天':dayOf(t)===dayOf(Date.now()-864e5)?'昨天':(d.getMonth()+1)+'月'+d.getDate()+'日';return diff+(time?' '+pad(d.getHours())+':'+pad(d.getMinutes()):'')};
const brand=act=>`<button class="brand" data-a="${act}">${brandMark(34)}开口练</button>`;
const subHead=(title,backAct,extra='')=>`<div class="spread subHead">${ib('back',backAct,'返回')}<h3>${E(title)}</h3>${extra||'<span style="width:38px"></span>'}</div>`;
function toast(msg){if(!live)return;let t=$('toast');if(dlg.open)dlg.append(t);else document.body.append(t);t.textContent=msg;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2900)}
function closeSheet(){if(awaitingStart){awaitingStart=false;rec.cancel()}if($('toast'))document.body.append($('toast'));if(typeof dlg.close==='function')dlg.close();else dlg.removeAttribute('open');dlg.innerHTML=''}
function sheet(title,html,footer='',wide=false){if($('toast'))document.body.append($('toast'));dlg.style.width=wide?'670px':'';dlg.style.maxWidth=wide?'min(100vw,670px)':'';dlg.innerHTML=`<div class="sheetInner"><div class="spread sheetHead"><h2 id="sheetTitle">${E(title)}</h2>${ib('x','close','关闭')}</div><div class="sheetBody">${html}</div>${footer?'<div class="sheetFoot">'+footer+'</div>':''}</div>`;dlg.setAttribute('aria-labelledby','sheetTitle');if(!dlg.open)(typeof dlg.showModal==='function'?dlg.showModal():dlg.setAttribute('open',''));$('studentAudio')?.pause();dlg.scrollTop=0}
function setupSheet(){
 dlg.addEventListener('click',e=>{if(e.target===dlg){let r=dlg.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeSheet()}});
dlg.oncancel=e=>{e.preventDefault();closeSheet()};
}
let rec=(()=>{
  let current=null, epoch=0;
  const clock = () => performance.now();
  const cancelled = () => Object.assign(new Error('已取消录音。'), {name:'AbortError'});
  const duration = s => s && s.begin != null ? Math.max(0, ((s.end ?? clock()) - s.begin) / 1000) : 0;
  function accessMessage(error) {
    switch (error && error.name) {
      case 'NotAllowedError': case 'SecurityError':
        if(/Kaikoulian-iOS/i.test(navigator.userAgent||''))return '没有获得麦克风权限。请在 iPhone「设置 → 隐私与安全性 → 麦克风」检查开口练。若已允许，请回到本页重新尝试。';
        if(/Kaikoulian-Android/i.test(navigator.userAgent||''))return '没有获得录音权限。请长按正在用的开口练图标，在应用信息 → 权限 → 麦克风中允许使用。';
        return '浏览器未能使用麦克风。请在网站权限和手机系统设置中允许当前浏览器使用麦克风。';
      case 'DevicesNotFoundError': case 'NotFoundError': case 'OverconstrainedError':
        return '没有找到可用的麦克风，请检查设备后再试。';
      case 'TrackStartError': case 'NotReadableError': case 'AbortError':
        return '录音通道未能启动。请检查系统的麦克风总开关，结束通话或录音后再试。';
      case 'ForegroundError': return '授权期间页面进入了后台。请保持开口练在前台，再点一次重新尝试。';
      case 'NotSupportedError':
        return '当前浏览器无法录音，请换用新版 Safari 或 Chrome。';
      default: return '录音未能启动。请检查麦克风权限，在浏览器中重新打开页面再试。';
    }
  }
  function stopTracks(stream) {
    if (stream) for (const track of stream.getTracks()) {
      try { track.stop(); } catch (_) {}
    }
  }
  function release(s) {
    clearTimeout(s.muteCheck);
    clearTimeout(s.stopCheck);
    for (const item of [s.mic, s.analyser]) {
      try { item?.disconnect(); } catch (_) {}
    }
    try { s.ctx?.close()?.catch(() => {}); } catch (_) {}
    s.ctx = s.mic = s.analyser = null;
    stopTracks(s.stream);
    s.stream = null;
    if (s.previousAudioType!=null) {
      try { if (navigator.audioSession?.type==='play-and-record') navigator.audioSession.type=s.previousAudioType; } catch {}
    }
    if (!current || current===s) inputMuted=false;
  }
  function recorderFor(stream) {
    const formats=iosCapture?['audio/mp4','audio/webm;codecs=opus','audio/webm']:['audio/webm;codecs=opus','audio/mp4','audio/webm','audio/ogg;codecs=opus'];
    for (const mimeType of formats) {
      try {
        if (MediaRecorder.isTypeSupported?.(mimeType)) return new MediaRecorder(stream, {mimeType,audioBitsPerSecond:48000});
      } catch (_) {}
    }
    return new MediaRecorder(stream);
  }
  function completed(s) {
    if (s.closed) return;
    s.closed = true;
    s.end ??= clock();
    release(s);
    s.ready();
  }
  function stop(s) {
    if (s.closed || s.stopping) return;
    s.stopping = true;
    s.end ??= clock();
    clearTimeout(s.muteCheck);
    s.stopCheck = setTimeout(() => completed(s), 6000);
    try {
      if (s.recorder.state !== 'inactive') s.recorder.stop();
    } catch (_) { completed(s); }
  }
  function interrupted(s, stopped, cause) {
    if (s !== current || s.cancelled || s.stopping || s.closed || s.interrupted) return;
    s.interrupted = true;
    if (stopped) completed(s); else stop(s);
    // The host can still finish(id) to keep the captured portion, or cancel().
    if (typeof rec.oninterrupt === 'function') rec.oninterrupt(cause);
  }
  function monitor(s) {
    if (!s.ctx) return;
    try {
      s.analyser = s.ctx.createAnalyser();
      s.analyser.fftSize = 1024;
      s.samples = new Uint8Array(s.analyser.fftSize);
      s.mic = s.ctx.createMediaStreamSource(s.stream);
      s.mic.connect(s.analyser);
      if (s.ctx.state !== 'running') s.ctx.resume().catch(() => {});
    } catch (_) { s.analyser = null; }
  }
const rec={
    oninterrupt: null,
    async start() {
      if (current) throw new Error('请先结束当前录音。');
      if (window.isSecureContext === false) throw new Error('此页面不能访问麦克风，请用 HTTPS 打开。');
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function')
        throw new Error('当前页面无法调用麦克风，请用新版 Safari 或 Chrome 打开。');
      const s = current = {parts:[], epoch};
      s.collect = new Promise(resolve => { s.ready = resolve; });
      const abandon = new Promise(resolve => { s.abandon = resolve; });
      try {
        inputMuted=false;
        if (iosCapture) {
          try {
            const a=navigator.audioSession;
            if (a && a.type && a.type!=='play-and-record') {
              s.previousAudioType=a.type;
              a.type='play-and-record';
            }
          } catch {}
        }
        const capture = async () => {
          try { return await navigator.mediaDevices.getUserMedia({audio:true}); }
          catch (e) {
            if (!/Android/i.test(window.navigator?.userAgent||'') ||
                !['NotReadableError','TrackStartError','AbortError'].includes(e?.name)) throw e;
            await new Promise(r=>setTimeout(r,450));
            if (s.cancelled || current!==s || document.hidden) throw cancelled();
            return navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,
                noiseSuppression:false,autoGainControl:false}});
          }
        };
        const grant = capture().then(stream => {
          if (s.cancelled || current !== s) { stopTracks(stream); return null; }
          s.stream = stream;
          return stream;
        });
        const stream = await Promise.race([grant, abandon]);
        if (!stream || s.cancelled || current !== s) throw cancelled();
        if (document.hidden) throw Object.assign(new Error('请回到前台后重试'),{name:'ForegroundError'});
        const audioTracks=stream.getAudioTracks?.()||[];
        if (!audioTracks.length||audioTracks.every(t=>t.readyState==='ended'))
          throw Object.assign(new Error('麦克风未能保持连接'),{name:'NotReadableError'});
        const recorder = s.recorder = recorderFor(stream);
        recorder.ondataavailable = event => {
          if (!s.cancelled && !s.closed && event.data?.size) s.parts.push(event.data);
        };
        recorder.onstop = () => {
          if (!s.stopping) interrupted(s, true, 'recorder');
          completed(s);
        };
        recorder.onerror = () => interrupted(s, false, 'recorder');
        stream.oninactive = () => interrupted(s, false, 'input');
        for (const track of audioTracks.filter(t=>t.readyState!=='ended')) {
          track.onended = () => interrupted(s, false, 'input');
          track.onmute = () => {
            if (current!==s || s.cancelled || s.stopping || s.closed || s.muting) return;
            // A live but muted track is not an ended one. Drop competing speech
            // before waiting for the input to come back. Do not restart the timer.
            s.muting=inputMuted=true;
            if (voiceHandle || window.speechSynthesis?.speaking) stopSpeech();
            if (session?.mock) db.autoRead=false;
            s.muteCheck=setTimeout(() => {
              if (current!==s || s.cancelled || s.stopping || s.closed) return;
              if (track.muted) interrupted(s, false, 'muted');
              else track.onunmute();
            },8000);
          };
          track.onunmute = () => {
            if (current!==s || s.cancelled || s.stopping || s.closed) return;
            clearTimeout(s.muteCheck);
            s.muting=inputMuted=false;
          };
        }
        recorder.start(1000);
        s.begin = clock();
        for (const track of audioTracks) if (track.muted&&track.onmute) track.onmute();
        // On Android, opening an output audio context while changing input
        // routes may prevent capture. The optional level meter comes last.
        const Context = window.AudioContext || window.webkitAudioContext;
        try { if (Context) s.ctx = new Context(); } catch (_) {}
        monitor(s);
      } catch (error) {
        const wasCancelled = s.cancelled || current !== s;
        s.cancelled = true;
        if (current === s) current = null;
        completed(s);
        if (wasCancelled) throw cancelled();
        const code=error?.name;
        const micCode=({ForegroundError:'foreground',NotAllowedError:'denied',SecurityError:'restricted',
          NotFoundError:'missing',DevicesNotFoundError:'missing',NotSupportedError:'unsupported',
          NotReadableError:'input',TrackStartError:'input',AbortError:'input'})[code]||'capture';
        throw Object.assign(new Error(accessMessage(error)),{micCode});
      }
    },
    active() {
      return !!(current && current.begin != null && !current.stopping && !current.closed && current.recorder.state === 'recording');
    },
    seconds() { return duration(current); },
    level() {
      const s = current;
      if (!rec.active() || !s.analyser) return 0;
      try {
        s.analyser.getByteTimeDomainData(s.samples);
        let power = 0;
        for (const x of s.samples) power += (x-128) ** 2;
        return Math.min(1, Math.sqrt(power/s.samples.length)/22);
      } catch (_) { return 0; }
    },
    async finish(id) {
      const s = current;
      if (!s || s.begin == null) throw new Error('当前没有可提交的录音。');
      if (id == null || !String(id)) throw new Error('未指定录音编号。');
      if (s.finalized) return s.finalized;
      stop(s);
      s.finalized = (async () => {
        await s.collect;
        if (s.cancelled || s.epoch !== epoch) throw cancelled();
        if (current === s) current = null;
        if (!s.parts.length) throw new Error('没有收到录音，请检查麦克风后重新作答。');
        const type = s.parts[0].type || s.recorder.mimeType || 'audio/mp4';
        const blob = new Blob(s.parts, {type});
        s.parts.length = 0;
        return {blob, duration:duration(s)};
      })();
      return s.finalized;
    },
    cancel() {
      const s = current;
      if (!s) return;
      current = null;
      s.cancelled = s.stopping = true;
      s.abandon(null);
      try { if (s.recorder && s.recorder.state !== 'inactive') s.recorder.stop(); } catch (_) {}
      s.parts.length = 0;
      completed(s);
    },
  };
  return rec;
})();

// Only the signed Android shell installs the local mic adapter. Keep the Web
// recorder if the adapter is unavailable, late or incompatible with this page.
if (/\bKaikoulian-Android\/2\b/.test(window.navigator?.userAgent||'') && window.top===window &&
    location.origin==='https://106.15.138.54' && /^\/kkl-pilot\/(index\.html)?$/.test(location.pathname)) {
 window.kklAttachMicV1=make=>{
  if(typeof make!=='function'||session||awaitingStart||rec.active())return false;
  const adapter=make(rec,muted=>{
   inputMuted=!!muted;
   if(inputMuted){stopSpeech();if(session?.mock)db.autoRead=false}
  });
  if(!['start','active','seconds','level','finish','cancel'].every(key=>typeof adapter?.[key]==='function'))return false;
  rec=adapter;
  delete window.kklAttachMicV1;
  return true;
 };
}

let voiceHandle=null,readSeq=0,voiceTimeout=0;
function readingLabel(live){
 let el=$('speakBtn');if(el)el.innerHTML=I(live?'stop':'sound',18)+(live?' 停止朗读':page==='mockPreview'?' 朗读三题':' 读题')
}
function stopSpeech(){
 const wasSpeaking=!!voiceHandle;
 ++readSeq;clearTimeout(voiceTimeout);voiceHandle=null;
 if(window.speechSynthesis && (wasSpeaking||speechSynthesis.speaking||speechSynthesis.pending))speechSynthesis.cancel();
 readingLabel(false);
}
function readFallback(token){
 if(readSeq!==token)return;
 stopSpeech();
 const el=$('speakBtn');if(!el)return;
 if(!$('voiceHint'))el.parentElement.insertAdjacentHTML('afterend','<p id="voiceHint" class="sampleHint" role="status">本机暂时无法朗读，请直接看题作答。</p>');
}
function readQuestions(ids){
 if (session||awaitingStart||submission) return;
 if(voiceHandle||window.speechSynthesis?.speaking)return stopSpeech();
 const token=++readSeq;
 $('voiceHint')?.remove();readingLabel(true);
 const engine=window.speechSynthesis;
 if(!engine||!window.SpeechSynthesisUtterance)return readFallback(token);
 // Split at punctuation so that long prompts can complete on mobile speech engines.
 const parts=ids.flatMap((id,i)=>{
  const text=(ids.length===1?'':'第'+(i+1)+'题。')+Q(id).body;
  return text.match(/[^。？！；]{1,72}[。？！；]?/g)||[text];
 });
 function part(i){
  if(token!==readSeq)return;
  clearTimeout(voiceTimeout);
  if(i>=parts.length){voiceHandle=null;readingLabel(false);return}
  try{
   const voices=engine.getVoices().filter(v=>/^zh[-_]?(CN|Hans)|^cmn/i.test(v.lang)),
         v=voices.find(v=>v.localService&&/Meijia|Tingting|Ting-Ting|Xiaoxiao|普通话|Mandarin|Premium|增强/i.test(v.name))||voices.find(v=>v.localService)||voices[0];
   const u=voiceHandle=new SpeechSynthesisUtterance(parts[i]);u.lang='zh-CN';u.rate=.98;if(v)u.voice=v;
   u.onend=()=>part(i+1);u.onerror=()=>readFallback(token);
   voiceTimeout=setTimeout(()=>readFallback(token),45000);
   engine.speak(u);
  }catch{readFallback(token)}
 }
 part(0);
}
function active() {
  if (!session) return '';
  const s=session,q=Q(s.qs[s.i]), next=s.mock && s.i<2;
  const elapsed=Math.max(0,Math.floor(rec.seconds()));
  return `<main class="reading inExam">
    <header class="examBar">
      <div class="spread">${btn('退出','exit','quiet','exit')}
        <div class="row gap6"><span class="meta">${s.mock?'整场':''}剩余</span><b class="nums" id="examRemaining">${fmt(Math.max(0,s.limit-elapsed))}</b></div>
        ${s.mock?btn('看三题','show3','link'):'<span class="meta">单题</span>'}
      </div>
      ${s.mock?`<div class="row gap6 mt8" aria-hidden="true">${s.qs.map((_,i)=>'<span class="grow" style="height:4px;border-radius:8px;background:'+(i<=s.i?'var(--blue)':'#dfe5ef')+'"></span>').join('')}</div>`:''}
    </header>
    <article class="card activeCard flow">
      <div class="spread">
        <div class="row gap6">${s.mock?'<strong>第 '+(s.i+1)+' 题</strong>':''}${tag(q.cat,tints[cats.indexOf(q.cat)]||'')}${kindTag(q)}</div>
        <span class="meta">思考与作答</span>
      </div>
      <h1 class="stemTitle">${E(q.title)}</h1>
      <p class="stem">${E(q.body).replaceAll(' ','<br><br>')}</p>

    </article>
    <footer class="recordDock">
      <div class="row gap6" style="justify-content:center">
        ${'<i class="pulse"></i>'}
        <span class="bad" id="recordingState" role="status">录音中</span>
        <strong class="nums bad" id="examElapsed">${fmt(elapsed)}</strong>
      </div>
      ${'<div class="waves" aria-hidden="true" id="examMeter">'+'<i></i>'.repeat(43)+'</div>'}
      ${next?`<div class="pair">${btn('下一题','nextPart','btn lg')}${btn('提前交卷','submitCheck','outline lg')}</div>`:
        btn(s.mock?'交卷并上传':'结束作答并上传','submitCheck','btn lg full','stop')}
      ${next?'<p class="meta center mt8">'+('切题时录音和计时都会继续')+'</p>':''}
    </footer>
  </main>`;
}

function tick(){
  clearTimeout(timer);
  const s=session;
  if (!s || s.closing || page!=='active') return;
  const elapsed=Math.max(0,Math.floor(rec.seconds()));
  const left=Math.max(0,s.limit-elapsed);
  if ($('examRemaining')) {
    const clock=$('examRemaining');
    if(clock.textContent!==fmt(left))clock.textContent=fmt(left);
    clock.classList.toggle('bad',left<=30);
  }
  if ($('examElapsed')) $('examElapsed').textContent=fmt(Math.min(elapsed,s.limit));
  if (left<=0) { void finish(); return; }
  const state=$('recordingState');
  const label=inputMuted?'暂时收不到声音，请稍候':'录音中';
  if(state && state.textContent!==label)state.textContent=label;
  const wave=$('examMeter');
  if(wave) {
    const peaks=s.peaks ||= Array(43).fill(0);
    peaks.push(Math.max(0,Math.min(1,rec.level())));
    peaks.shift();
    for(let i=0;i<wave.children.length;i++) wave.children[i].style.height=(3+Math.round(peaks[i]*43))+'px';
  }
  timer=setTimeout(tick,110);
}
const Q=id=>db.qs.find(q=>q.id===id), R=id=>db.records.find(r=>r.id===id);
const visible=()=>db.qs, canPractise=q=>!!q?.live;
const answers=id=>db.records.filter(r=>r.qs.includes(id));
const wrap=body=>'<main class="reading flow">'+body+'</main>';
const pref=(key,title,detail)=>`<button type="button" class="item" data-a="toggle:${key}" role="switch" aria-checked="${!!db[key]}"><span class="grow"><strong>${E(title)}</strong><span class="meta">${E(detail)}</span></span><span class="toggle ${db[key]?'yes':''}" aria-hidden="true"></span></button>`;
const studyExamples={
 'ZH-001':{
  answer:'我赞成继续推进线上政务。办件量上去了，说明大家都更方便了。我会加大宣传，引导群众使用手机。',
  rewrite:'能在手机上办完的业务，我支持继续推广。可有些线上办件是老人到窗口请人帮着填的。如果把帮忙的人撤走，他们还得再跑一趟。\n考核时，除了看办结量，我会抽取几项常办业务，看有多少人能一次办成、多少人需要代办。再请村干部联系没能提交的人，弄清卡在哪一步。\n保留高频求助时段的人工窗口，网办团队按反馈简化步骤，终端安排专人巡检。一个月后复查等待时间和重复跑动次数，再调整值守时段。',
  why:'“办得多”不代表“人人办得顺”。把可能需要帮助的人找出来，指标和改进措施才有方向。'},
 'ZZ-072':{
  answer:'我会摸清培训需求，提前做好通知，请老师讲解怎样线上办事，课后用问卷调查大家听懂了没有。',
  rewrite:'我会请社区和村里的联络员先核对两件事。大家最常办哪项业务，什么时间能来。上门走访时也问问没有线上报名的老人。\n排课前我会对照值班表，请业务骨干用现有会议室分批带练。工作人员用脱敏材料练退件更正，老人由志愿者陪着找挂号入口。开课前一天联络员电话确认名单和时间，临时值班的改到有空位的场次。现场分组签到，不收验证码。\n结束时换个日期，让老人独立找到可约号源，停在提交前。没有做成的记下卡住的步骤，联络员一周内回访问清实际困难，再安排针对性补练。',
  why:'把对象、课程、通知和备选安排一一对应起来。最后用独立操作检验效果，能发现问卷里不容易说出的困难。'},
 'RG-011':{
  answer:'我会先安慰小李，告诉他不要灰心，再帮助他提高能力，争取早日回到岗位。',
  rewrite:'小李，你能主动说出漏了材料，这点很重要。哪一步让你最没把握？听说你原岗位还有临时任务，咱们先把时间和难处一起捋一捋。\n让群众多跑了一趟，今天咱们先对照正式清单把材料核齐，再联系对方道歉，一次说清能怎样补办。我陪你模拟一次接待，你来讲，我帮着查漏。\n今天下班前能把整理好的清单发我吗？我今晚把意见回给你，明早咱们再练一遍。若时间跟值班撞上，我现在就请主管协调，等确认了再改。你看还需要我帮哪一块？',
  why:'直接对小李说话，给他回应的机会。安慰之外也要补救群众的损失，明确下一次带教的任务和时间。'},
 'YJ-006':{
  answer:'我会及时向领导汇报，通知有关部门处理，对现场群众做好安抚，尽快恢复演出。',
  rewrite:'现场还在进人，舞台和帐篷已经受影响。我先报告变化和安全人员的意见，建议立即暂停演出。请主持人配合传达避险指引，入口组暂缓放人，引导组避开受影响区域，按安全人员确认的路线分流，照顾老人和儿童。\n同时请专人接应走散家庭，联系安保、警方协同查找，不在公开群里发孩子的资料。联络员记录现场变化和求助，重要情况马上上报，请授权人员通过广播和官方渠道同步已经确认的信息。\n请专业人员评估场地设备，负责人确认具备安全条件后再决定是否恢复。及时告知改期或退场安排，逐项核实走散人员和其他求助是否已有结果。',
  why:'先控制正在扩大的风险，再分出人手处理走散求助和信息混乱。恢复活动要有专业判断和明确授权。'}
};
/* Teaching examples are original illustrations, not student answers. */
const {courseAction,coursePage}=(() => {
const courses = [
 {
  name:'认识结构化面试', intro:'听懂提问，开口先答最重要的事',
  steps:[
   {
    title:'结构化面试是什么？',
    lead:'考生回答相同或可比的问题，考官按共同的标准评价。你怎样理解材料、为什么这样安排，都要靠自己说出来。',
    read:[
     ['同一道题，答法可以不同','拿基层数字技能培训来说，社区工作人员和村干部怕耽误工作，部分老人需要当面教。可以按对象分班，也可以按具体任务分组，关键是说清这样安排能解决谁的困难。'],
     ['把判断说给考官听','“我会科学安排时间”听不出你考虑了哪些限制。改成“我先和各单位核对值班表，安排同一岗位分批参加，保证有人在岗”，理由就清楚了。'],
     ['第一遍只练一小段','先练开头，再把理由和行动接上。本课的小练习时间用来帮你掌握节奏，实际考试以现场要求为准。']
    ],
    oral:[15,'基层数字技能培训中，为什么不把所有人都安排到同一场？','“工作人员要顾着值班，部分老人又需要当面指导。我会先摸清谁能什么时候来、最想学哪件事，再排班分组。”']
   },
   {
    title:'从最后一句，听出要你做什么',
    lead:'先找题目要求的动作。四道例题都和群众工作有关，但说话的对象、第一句和落脚点各有不同。',
    read:[
     ['综合分析 · 作判断','数字政务试点要不要加快推进？先说明什么值得保留，再说怎样看出群众真的受益。'],
     ['组织管理 · 定安排','牵头数字技能培训，先讲清不同人要学会什么，再讲如何用现有师资、场地办到。'],
     ['人际沟通 · 当面谈','带教新同事，题目明确要求现场模拟。开口就和小李谈，给他表达顾虑的机会。'],
     ['应急应变 · 排先后','户外活动突遇降雨，哪些风险正在扩大？先说眼下怎么稳住现场，再讲后续解释。']
    ],
    quiz:['带教小李这道题要求“请现场模拟”，下面哪句更合适？',['我会耐心了解小李遇到的困难。','小李，你愿意跟我说说上次接待时，哪一步让你最没把握吗？'],1,'第一句是在讲打算。第二句已经和小李谈起来了，同时给他留下了回答的机会。']
   },
   {
    title:'长材料先记住三件事',
    lead:'以户外文化活动突遇降雨为例。主持人在等通知，部分家长在找孩子，演出团队还想继续。先别急着按材料顺序复述。',
    read:[
     ['我是谁','现场协调人员可以组织引导、联络主办方、报告变化。舞台设备能否继续使用，要请有资质的人员判断。'],
     ['最紧要的是什么','人数还在增加，舞台设备和部分帐篷已经受到影响。尽快减少危险区域聚集，同时有人接应找孩子的家长。'],
     ['受到哪些限制','现有人手有限，专业人员还需时间到场。先安排入口和现场引导，向上级明确说明哪里需要增援。']
    ],
    compare:['我会高度重视，做好各项协调工作。','我会立即向负责人报告现场风险，建议暂停演出，协调入口暂缓放行，同时请工作人员引导群众远离受影响的舞台和帐篷。','身份、风险和眼下能做的事都有了，后面再讲寻人和信息发布就很自然。']
   },
   {
    title:'怎样练，第二遍才有变化？',
    lead:'第一遍连贯地说完。回听时挑一句最让人听不懂的话，只改这一处。',
    read:[
     ['先答，再看示例','卡住时回到题干里的一个人。比如小李在担心什么？多跑了一趟的群众还在等什么？'],
     ['定位一句话','找一句用在哪道题都行的话。比如“我会及时跟进”，问自己要联系谁、核对什么、何时回复。'],
     ['重说前后两句','把改过的话放回原来的场景。现场模拟题可以直接说给小李听，看看他能不能听懂你希望他怎么配合。']
    ],
    oral:[20,'把“我会及时跟进”换成一句对小李说的话，交代怎样回应群众。','“小李，咱们先把漏掉的材料核准。今天下班前一起联系这位群众，说明补办方式和进度。联系后，你把处理结果发给我，咱们再对一遍。”']
   }
  ]
 },
 {
  name:'综合分析', intro:'用证据讲清观点，回应不同意见', id:'ZH-001',
  steps:[
   {
    title:'线上办理量增加，就能减窗口吗？',
    lead:'试点后，线上办理量明显增加。与此同时，老人、偏远村居民和不熟悉手机的群众仍常常需要帮助。这两件事可以同时成立。',
    read:[
     ['找出两处争议','一处是服务怎么配，扩大线上办理会不会挤掉人工帮助？另一处是考核怎么看，访问量、场次和办结数能说明群众受益吗？'],
     ['定一个共同标准','从群众要办成的一件事出发。能自己办的人是否少跑了，需要帮助的人有没有人接得住，服务能不能长期维持？'],
     ['给出有条件的立场','保留手机提交、进度查询等便利，成熟的事项可以扩面。是否调整人工窗口，要另看现场需求和替代帮助能不能到位。']
    ],
    compare:['数字化有利有弊，要统筹兼顾。','我支持把好用的线上服务推开。可线上办件多了，还得看有多少人是在窗口帮助下才办成的，再决定人工服务怎么配。','把“统筹”换成一项具体判断，后面可以顺着谁在帮忙、怎么核实讲下去。']
   },
   {
    title:'分清事实、观点和待核实的事',
    lead:'看到“明显增加”和“有人认为”，先停一下。前者描述试点变化，后者转述一方的判断。',
    read:[
     ['材料明确写了什么','可以用手机提交材料、查询进度，部分乡镇有自助终端。试点后线上办理量增加，部分人群仍常常需要帮助。'],
     ['哪些还不能下结论','减少排队、提高效率是支持者看重的好处。题干没有给出实际等候时间，也没说人工窗口已经减少。'],
     ['怎样补上证据','抽取同类事项，比较试点前后实际跑动次数和办成所需时间。分别询问独立办理和需要帮助的群众，避免只听到顺利办成的人。']
    ],
    quiz:['材料直接支持哪项判断？',['每一类群众的排队时间都缩短了。','人工窗口减少后，偏远村居民的成本上升了。','线上办理量提高了，仍有群众经常需要协助。'],2,'题干确认了办件变化和帮助需求。排队是否变短还要测量，减少人工服务是有人担心的情况。']
   },
   {
    title:'一笔线上办件，背后可能有谁？',
    lead:'解释原因时，把一条统计记录还原成一次办事经历。先说可能性，再说怎样核实。',
    read:[
     ['可能是自己办成','熟悉手机的人能在家提交、查看进度，原本要专程进大厅问进展的那一趟就有机会省下来。可以回访他实际少跑了几次。'],
     ['也可能靠别人协助','如果一位老人是在工作人员指导下提交，系统同样会记下一笔线上办件。只看办件方式，就看不到背后那段人工服务。'],
     ['还有人没走到提交','偏远村居民能否方便地到达自助终端？遇到困难能否找到帮助？可以向村里了解未办成的情况，补上办结记录里看不到的人。']
    ],
    oral:[25,'用“如果……就可能……我会先查……”说明一笔线上办件为什么不能直接代表人工需求减少。','“如果不少人是在窗口帮助下线上提交，就可能出现线上办件增加、窗口仍然很忙的情况。我会先抽查同类业务，问问哪些步骤最需要帮忙。”']
   },
   {
    title:'把两方最有道理的话都说到',
    lead:'争议里有两股压力。管理部门希望尽快看到试点成果，基层工作人员担心容易统计的数字遮住了群众体验。',
    read:[
     ['为什么想看排名','考核临近，访问量、活动场次和办结数比较容易汇总，能帮助了解推广进度和业务规模。先承认这些数据有用。'],
     ['为什么还要补证据','同一个人多次访问，可能是查看进度，也可能是不会操作。场次多，未必参加者就能独立办成。即使办结了，也可能花了不少时间求助。'],
     ['两边怎样兼顾','及时汇总进度数据，同时挑几个高频事项做回访。先在帮助渠道稳定的地方推广，有明显困难的地方先补服务，避免按访问量一项给基层排座次。']
    ],
    quiz:['有人说“考核在即，先按访问量排就行”，哪种回应更有说服力？',['访问量能看使用情况，再配合同类事项办成率和求助情况，更能说明体验。','访问量解释不了所有问题，应该彻底取消。'],0,'把指标能回答的问题说清楚，再补上它遗漏的部分，既回应了考核时限，也考虑到群众感受。']
   },
   {
    title:'怎样判断你的建议有没有用？',
    lead:'从一个具体困难出发，找一个能执行的人，再选一个能看到的变化。题目还问长期运行，记得交代谁会继续管。',
    read:[
     ['需要帮助，保留能找到的人','保留必要的人工窗口，标清帮办位置和时间。对偏远村居民，通过村级联络人了解终端使用困难，提前告知哪里可以求助。'],
     ['考核临近，补一组对照','选同类高频事项，看群众实际跑几趟、是否一次办成。分别询问自行办理和接受帮助的人，不能只向线上用户发问卷。'],
     ['长期运行，明确谁来改','窗口定期归纳求助较多的步骤，平台人员改提示，乡镇明确终端维护联系人。下一轮再问同类群众，还卡在哪里，是否还得专程找人。']
    ],
    oral:[30,'如果只能先做一项回访，你选谁，问什么？','“我会先回访需要帮助的群众，问他这次从哪里开始办、哪一步得找人、前后跑了几趟。改完最常卡住的一步后，再问同类申请人有没有更方便。”']
   },
   {
    title:'把立场、依据和办法连起来',
    lead:'先独立作答，再读示范。留意回答里有没有讲清保留什么、调整什么，以及这次考核过后谁继续跟进。',
    worked:true,
    cues:['立场','保留好用的线上服务，人工帮助按实际需求安排。','依据','同一笔线上办件背后可能有人协助，访问次数和办结数量还要结合实际经历看。','落实','补充现场回访，跟踪办成情况，明确窗口、平台和终端的维护分工。'],
    oral:[45,'试着回应“线上办件已经增加，为什么还要保留人工服务？”','“线上办件增加说明渠道有人用，但有的人正是靠窗口帮助才提交成功。要是先撤掉帮手，最需要服务的人反倒可能办不成。可以先问清哪些环节还离不开人，再安排窗口和终端帮办。”']
   }
  ]
 },
 {
  name:'组织管理', intro:'从培训效果倒推人员、时间和分工', id:'ZZ-072',
  steps:[
   {
    title:'同一场培训，三类人各要学什么？',
    lead:'社区工作人员、村干部、居民都要参加。题干还说年龄、职业、居住区域不同，直接按身份发三份课表，可能仍然有人来不了、跟不上。',
    read:[
     ['先找对人','请社区和村里的联系人分别摸排，向工作人员核对岗位任务和值班时间，向居民了解最想学的操作、方便到场的时段和地点。保留电话或当面报名。'],
     ['再核实需求','让报名者描述最近一次不会操作的地方。对信息不完整或重复登记的，由联系人回访确认，核实是否需要大字材料或当面指导。'],
     ['把需求变成任务','社区人员可以练平台受理，村干部练办公工具和协助群众办事，居民练线上查询。每组都穿插信息安全练习，再按基础调整难度。']
    ],
    quiz:['排课前，哪条信息最有帮助？',['各单位预计签到总人数。','每组常用任务、操作难点、值班情况和可参加时段。'],1,'人数能帮助估算场地容量。还得知道谁要学什么、谁能什么时候来，才能决定课程内容和分批安排。']
   },
   {
    title:'人手和场地不能加，怎么排课？',
    lead:'从完成期限往前倒排，给摸排、确认场地、培训和补练都留出时间。题里没有给固定日期，可以说清各节点的先后关系。',
    read:[
     ['把协助落到人','我牵头核定班次和经费。开课前请业务部门确认授课人和示范任务，场地负责人核对设备与容量，各社区和村联系人逐一确认本组时间。'],
     ['让人能来，也坐得下','同一岗位错峰参训。给需要面对面帮助的老人安排就近小班。按确认名单通知地点和时段，入口核对班次、分区就座，预留通行空间。'],
     ['预想临时变化','若值班冲突，先调到已有的同类场次。某组到场超出容量，由联络人解释并确认下一场，避免为了赶进度挤在一起。']
    ],
    compare:['我会协调各部门，做好培训安排。','排课前我先请各单位核对值班表，同一岗位分批到场。临时有任务的，由联络人确认下一场有空位，再把新时间通知本人。','既说清了如何避免影响值班，也交代了谁核实、谁通知。']
   },
   {
    title:'课堂上跟得上，回去会不会用？',
    lead:'把考察效果的任务提前放进课程。居民、社区工作人员和村干部用各自的需求检验，避免用同一份问卷替代操作。',
    read:[
     ['先示范，再换一条任务','练习用模拟资料。学员观察一次示范，随后独立操作。工作人员处理另一笔模拟办件，居民查询另一条进度，并说明哪些个人信息不能随意透露。'],
     ['现场有偏差就调整','多人卡在同一步，授课人放慢进度再演示。个别人需要当面协助，安排分组辅导，能独立完成后再进入下一项。'],
     ['课后问实际使用','联系人回访参与者，问最近一次办理是否还需要别人代做。汇总岗位反馈和居民难点，安排补练，再用相近任务复查。']
    ],
    oral:[25,'请给村干部设计一个课后能检查的任务，同时照顾信息安全。','“我会提供一份模拟数据，请村干部独立整理成办公表格，再请他说说哪些字段不能直接对外发。若多人在同一步出错，就把这一步放进补练。”']
   },
   {
    title:'把一份课表讲成可执行的安排',
    lead:'试着从一位需要值班的工作人员，或一位需要当面指导的老人出发，检查从通知、到场到课后复查有没有断在中间。',
    worked:true,
    cues:['摸排','社区、村联系人核实任务、基础、地点和时间。','实施','用现有场地分层错峰，定人定时确认师资、通知和现场引导。','复查','用独立操作检查效果，回访真实使用情况，针对困难补练。'],
    oral:[30,'怎样兼顾按期完成和基层工作人员临时值班？','“排课前先把值班表和现有场地对一遍，同一岗位分批参加。有人临时缺席，由联络员确认其他班次的空位，赶在期限前完成补练，再让本人独立操作一次。”']
   }
  ]
 },
 {
  name:'人际沟通', intro:'和受挫的同事谈清顾虑与下一步', id:'RG-011',
  steps:[
   {
    title:'先接住小李的顾虑',
    lead:'小李漏掉一项材料，让群众多跑了一趟。他主动认错，却开始回避接待。原岗位又临时增加了任务。题目要求现场模拟，开口就对小李说。',
    read:[
     ['肯定具体的行为','“小李，上次你主动把漏项说出来，愿意担责，这点很难得。让群众多跑的那一趟，咱们也得一起补救。”'],
     ['问一句，给他回答的时间','“那天接待时，哪一步最让你拿不准？”在这里自然停一下。题干没说的经过，不要替小李编出来。'],
     ['再听听手上的压力','“我还听说原岗位临时加了活，哪些事和带教时间撞在一起了？咱们把时间对一对。”把业务不熟和任务冲突分开谈。']
    ],
    quiz:['哪种开场更有利于小李讲出实际困难？',['“小李，那次接待里最让你没把握的是哪一步？我想听你说说。”','“小李，既然出了错，你以后就别接待群众了。”'],0,'先让他复述具体环节，才能判断要补哪一步。岗位调整也超出了带教人的权限。']
   },
   {
    title:'既要帮新人，也要回应群众',
    lead:'只说“别灰心”，多跑了一趟的群众还在等。只追着问错在哪里，小李又可能更不敢接待。把补救和带教放在同一件事里。',
    read:[
     ['一起核对材料','“咱俩把现行办事要求和当时的记录对一下。之前没书面确认的地方，我陪你向业务负责人核实，确认后记在清单上。”'],
     ['把群众的事办下去','“咱们核准后一起给这位群众回个电话，我陪你说明情况、道歉，问问现在办到哪一步，再把还需要做的事一次说清。”'],
     ['让他有机会重新上手','“下次接待前，我们先模拟一次。你来讲需要哪些材料，我帮你核对，遇到不确定的地方一起查。”']
    ],
    compare:['别担心，以后都交给我就行。','下次咱们先拿清单演练一遍，你来讲，我帮你核对。等你熟悉了，咱们再一起回看一笔办件。','有人带着核对，能降低再次漏项的风险，也给了小李恢复信心的机会。']
   },
   {
    title:'原岗位临时加活，你能答应什么？',
    lead:'原岗位任务不能替小李调整，项目节点也不会自行顺延。同事已经分担了额外工作，得给大家一个明确的时间安排。',
    read:[
     ['能调的是带教方式','“我可以把带教拆成几次短练习，咱们先把这次漏项的流程练熟。你看看哪段时间不和原岗位冲突？”'],
     ['需要请示的说清楚','“原岗位任务怎么排、项目时间能不能动，得请负责人协调。我会把冲突和影响一起报上去，没确认前咱们仍按原节点准备。”'],
     ['约定交付和反馈','“咱们先约今天下班前，你把核对过的材料清单发给我，我当天复核。要是赶不上，现在就说，咱们一起把缺口列出来。”']
    ],
    oral:[20,'小李原岗位临时加了任务，你怎样表示支持，同时说清自己的权限？','“我能把咱俩的带教时间挪一挪。原岗位的活我不能替你取消，咱们把撞在一起的任务列出来，今天就请负责人协调，有答复我马上告诉你。”']
   },
   {
    title:'从第一句到最后一句，都对小李说',
    lead:'读示范时，注意哪里留给小李表达，哪里回应群众，哪里约定交付时间。最后一句可以请他确认安排是否可行。',
    worked:true,
    cues:['倾听','问清漏项经过和新增任务，接住他对岗位的担心。','补救','共同核实材料、回应群众，按清单演练，再逐步恢复接待。','约定','明确交什么、何时交、怎样反馈，超出权限的及时请示。'],
    oral:[30,'直接对小李说一段结束语，把交付内容、时间和反馈方式讲完整。','“小李，今天下班前你把核对好的材料清单发给我，我当天把意见回给你，明天再一起演练。原岗位时间冲突的事，我今天就去请示。这个安排你看还有哪儿不合适？”']
   }
  ]
 },
 {
  name:'应急应变', intro:'先稳住活动现场，再核实和跟进', id:'YJ-006',
  steps:[
   {
    title:'户外活动突遇降雨，谁在等通知？',
    lead:'户外文化活动已经开始，舞台设备和部分临时帐篷受到影响，入场人数还在增加。家长找不到孩子，演出团队却想尽快演完。',
    read:[
     ['先看正在扩大的风险','入口仍有人来，现场有人可能向受影响的帐篷聚集。先报告情况，结合安全人员的意见建议暂停，协调暂缓入场，及时组织群众远离受影响区域。'],
     ['把通知送到关键的人','按现场应急安排，请负责人尽快明确暂停决定并传达给主持人和团队，利用可安全使用的渠道发布引导信息。'],
     ['把专业判断留给专业人员','联系具备资质的人员检查舞台设施和帐篷。自己负责协调、记录和报告，不能凭雨势变化就判断设备已经可以使用。']
    ],
    quiz:['演出团队希望尽快完成节目，你首先怎么回应？',['让他们先演完，再安排检查。','立即转达现场风险和安全人员意见，建议暂停，协调人员引导群众。'],1,'设备和帐篷受影响，人数仍在增加。先控制人员聚集，专业检查和后续安排同时协调，不能为赶进度继续冒险。']
   },
   {
    title:'人手有限，谁先去哪里？',
    lead:'别只说“分组处置”。先把最急的岗位和任务讲出来，再说明现有人手不够时向谁求助。',
    read:[
     ['现场引导','协调安全人员和工作人员优先照看入口、受影响区域及疏散通道。结合现场确认的安全去向分批引导，照顾老人、儿童和不熟悉场地的游客。'],
     ['家长寻人','指定联络点接待家长，记录孩子特征、最后出现位置和联系方式，联动现场安保及警方查找。保护孩子隐私，核实身份后交接并登记。'],
     ['联络与增援','我持续向负责人汇报现场变化，明确说明哪里还缺引导和寻人力量，请求协调增援。通过统一的信息渠道答复共性问题，减少现场反复解释。']
    ],
    compare:['我会维护秩序，安抚好家长的情绪。','我会指定联络人接待寻找孩子的家长，登记最后见到孩子的位置，马上联动安保查找，约好由谁向家长反馈进展。','家长有地方求助，寻找工作有人接手，后续也有人负责回音。']
   },
   {
    title:'消息还没核实，可以先说什么？',
    lead:'有人已经在网上发布未经核实的信息。群众眼下需要知道往哪里走、找谁帮忙。原因、损失和恢复时间可以核准后再说。',
    read:[
     ['先说确认过的安排','由授权人员统一发布现场引导和求助方式。若已决定暂停，就明确告知暂停，提醒远离受影响的舞台与帐篷，听从现场引导。'],
     ['跟着变化更新','持续记录人流变化、失散儿童查找进展、群众求助和专业人员反馈。重要变化立即报告，及时在原渠道补充已核实的信息。'],
     ['什么时候恢复','由专业人员评估设备和场地，负责人结合天气、人流等情况决定恢复、延期或取消。及时解释安排，跟进未解决的求助并复盘。']
    ],
    oral:[20,'在负责人已确认暂停的前提下，试说一段面向观众的现场通知。','“各位观众，活动暂时停止。请远离舞台和受影响的帐篷，跟随现场工作人员分批离开。与孩子走散的家长，请就近联系工作人员，我们会安排专人协助。”']
   },
   {
    title:'从暂停建议讲到后续恢复',
    lead:'检查这段回答的先后顺序。危险还在扩大时谁先行动？信息尚未核实时谁来说明？活动能否恢复由谁判断？',
    worked:true,
    cues:['当下','报告变化，建议暂停，协调控制入场并及时引导。','同步','照顾重点人群，联动寻人，协调专业支援，统一发布已核实的消息。','后续','持续记录和报告，依据专业评估协调后续安排，解释并跟进求助。'],
    oral:[30,'有人在网上转发未经核实的消息，怎样做到及时回应又不仓促下结论？','“我会把现场确认的引导安排和求助渠道报给负责人，请授权人员先发布。网传情况交给相关部门核实，有结果后通过同一渠道更新，涉及儿童的个人信息不公开。”']
   }
  ]
 },
];
const total = courses.reduce((n,c)=>n+c.steps.length,0);
const progress = () => db.education300 ??= {last:null,at:{},seen:{},picked:{}};
const unitKey = (n,i)=>(courses[n].id||'intro300')+'-'+i;
const opened = (n,i)=>!!progress().seen[unitKey(n,i)];
const count = n=>courses[n].steps.filter((s,i)=>opened(n,i)).length;
const current = n=>courses[n].steps[progress().at[n]]?progress().at[n]:0;
const sample = n=>courses[n].id?Q(courses[n].id):null;
const activeQuestion = n=>{
 const q=sample(n);
 if(!q)return null;
 return (typeof canPractise==='function'?canPractise(q):q.live)?q:visible().find(x=>x.cat===q.cat);
};
const section = (title,text)=>'<div class="eduPart"><h3>'+E(title)+'</h3><p>'+E(text)+'</p></div>';
function cover(){
 const p=progress(),n=courses[p.last]?p.last:0,c=courses[n],i=current(n);
 const all=courses.reduce((s,_,k)=>s+count(k),0);
 const title=all?c.steps[i].title:'第一句话，怎么开口？';
 const note=all?c.name+' · 第 '+(i+1)+' 节':'从听懂一道题，到说出自己的答案。';
 const label=!all?'从第一课开始':all===total?'回顾上一节':'继续学习';
 const list=courses.map((course,k)=>{
  const seen=count(k),size=course.steps.length;
  return `<button type="button" class="eduRow" data-a="eduOpen:${k}">
    ${k?stamp(cicons[k-1],tints[k-1]):stamp('book','gray')}
    <span class="grow"><span class="spread"><b>${course.name}</b>
    <span class="eduNum ${seen===size?'green':''}">${seen===size?I('check',15)+' 已读完':seen?'已看 '+seen+' / '+size:size+' 节'}</span></span>
    <span class="eduIntro">${course.intro}</span></span>${I('next',17)}
  </button>`;
 }).join('');
 return `<main class="reading edu flow">${subHead('基础入门','eduHome')}
 <section class="eduCover">
   <div class="eduEyebrow">${all?'上次读到':'结构化面试入门'}</div>
   <h1>${E(title)}</h1><p>${E(note)}</p>
   ${btn(label,'eduOpen:'+n,'btn','book')}${art('book','eduBook')}
 </section>
 <div class="spread eduListTitle"><h2>课程目录</h2><span class="meta">${all?'已看 '+all+' / '+total+' 节':'5 课 · '+total+' 节'}</span></div>
 <section class="card eduList">${list}</section>
 </main>`;
}
function directory(n){
 const c=courses[n];
 const html=c.steps.map((s,i)=>`<button type="button" class="eduRow eduAnchor" data-a="eduOpen:${n}:${i}" ${i===current(n)?'aria-current="step"':''}>
  <span class="eduSerial nums">${pad(i+1)}</span><span class="grow">${E(s.title)}</span>${i===current(n)?'<span class="small">当前</span>':opened(n,i)?I('check',17):I('next',16)}
 </button>`).join('');
 sheet(c.name,html,btn('全部课程','eduIndex','outline','books'));
}
function quizResult([,,right,why],pick){
 if(pick==null)return '';
 return `<div class="eduExplain"><b>${pick===right?'答对了':'再想想，'+('ABC'[right])+' 更合适'}</b><p>${E(why)}</p></div>`;
}
function quiz(s,n,i){
 const [ask,items,right]=s.quiz;
 const pick=progress().picked[unitKey(n,i)];
 const opts=items.map((text,k)=>{
  const sel=pick===k;
  return `<button data-a="eduPick:${k}" type="button" class="eduOpt ${sel?k===right?'eduRight':'eduReview':''}" aria-pressed="${sel}"><span>${sel&&k===right?I('check',16):'ABC'[k]}</span>${E(text)}</button>`;
 }).join('');
 return `<section id="eduQuiz" class="card eduExercise"><div class="eduEyebrow">${I('help',17)} 随堂小测</div>
 <h3>${E(ask)}</h3>${opts}
 <div class="eduResult" role="status" aria-live="polite" aria-atomic="true">${quizResult(s.quiz,pick)}</div></section>`;
}
function markQuiz(box,question,pick){
 // Keep the tapped button and the live region mounted. Replacing the entire card
 // and focusing a new button can jump to the beginning of a lesson on mobile.
 const right=question[2];
 box.querySelectorAll('.eduOpt').forEach((option,k)=>{
  const selected=k===pick;
  option.setAttribute('aria-pressed',String(selected));
  option.classList.toggle('eduRight',selected&&k===right);
  option.classList.toggle('eduReview',selected&&k!==right);
  if(k===right)option.firstElementChild.innerHTML=selected?I('check',16):'ABC'[k];
 });
 const result=box.querySelector('.eduResult');
 result.innerHTML=quizResult(question,pick);
 // Only reveal the portion hidden by the viewport or the sticky lesson footer.
 const viewport=window.visualViewport;
 const top=viewport?.offsetTop??0;
 const bottom=top+(viewport?.height??window.innerHeight);
 const lesson=box.closest('.edu');
 const footer=lesson.querySelector('.eduFooter');
 const visibleBottom=Math.min(bottom,footer?.getBoundingClientRect().top??bottom);
 const rect=result.getBoundingClientRect();
 if(rect.bottom<=visibleBottom)return;
 const visibleTop=Math.max(top,lesson.querySelector('.subHead')?.getBoundingClientRect().bottom??top,
  document.querySelector('.globalNav')?.getBoundingClientRect().bottom??top);
 const delta=Math.min(rect.bottom-visibleBottom+12,rect.top-visibleTop-12);
 if(delta>0){
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollBy({top:Math.ceil(delta),behavior:reduced?'auto':'smooth'});
 }
}
function oral(s){
 const [sec,ask,answer]=s.oral;
 return `<section class="card eduExercise">
 <div class="eduEyebrow">${I('mic',17)} 开口练 ${sec} 秒</div><h3>${E(ask)}</h3>
 <details class="eduReveal"><summary>看一种说法 ${I('down',16)}</summary><p>${E(answer)}</p></details>
 </section>`;
}
function example(s,q){
 if(!q||!studyExamples[q.id])return '<p class="mt">例题调整中，可先完成下面的口头练习。</p>';
 q=studyExamples[q.id];
 const outline=s.cues.map((line,k)=>k%2?'':`<div><b>${E(line)}</b><p>${E(s.cues[k+1])}</p></div>`).join('');
 return `<div class="eduWorked">
   <div class="eduPart"><h3>练习示例</h3><p>${E(q.answer)}</p></div>
   <div class="eduBetter"><h3>改一版</h3><p>${E(q.rewrite).replaceAll('\n','<br><br>')}</p></div>
   ${section('为什么这样改',q.why)}
   <details class="eduReveal"><summary>只看提纲，再说一遍 ${I('down',16)}</summary><div class="eduOutline">${outline}</div></details>
 </div>`;
}
function compare(s){
 const [old,newer,why]=s.compare;
 return `<section class="card eduExercise">
  <div class="eduEyebrow">${I('repeat',16)} 换个说法</div>
  <p class="eduWeak">“${E(old)}”</p>
  <p class="eduBetter">“${E(newer)}”</p>
  <p class="eduWhy">${E(why)}</p>
 </section>`;
}
function lessonPage(n){
 const c=courses[n],i=current(n),s=c.steps[i],q=sample(n),p=progress();
 if(p.last!==n||!opened(n,i)){
  p.last=n;p.seen[unitKey(n,i)]=true;
 }
 const last=i===c.steps.length-1,live=activeQuestion(n);
 const next=n+1<courses.length?btn('下一课 · '+courses[n+1].name,'eduOpen:'+(n+1),'link'):btn('回到课程目录','eduIndex','link','books');
 const practice=live?btn(live.id===q?.id?'练这道题':'练同类题','eduPractice:'+n,'btn lg grow','mic'):btn('浏览题库','eduBank','btn lg grow','book');
 const line=c.steps.map((_,k)=>`<i class="${k===i?'here':opened(n,k)?'visited':''}"></i>`).join('');
 const cue=q?`<details class="eduStem"><summary><span>${I('file',16)} 例题 · ${E(q.title)}</span>${I('down',17)}</summary><p>${E(q.body)}</p>${live?.id===q.id&&!last?btn('练这道题','eduPractice:'+n,'link','mic'):''}</details>`:'';
 const nav=subHead(c.name,'eduIndex',btn('目录','eduMenu:'+n,'link','list'));
 const footer=`<div class="answerBar row eduFooter">
 ${i?btn('上一节','eduOpen:'+n+':'+(i-1),'outline lg','back'):btn('全部课程','eduIndex','outline lg','books')}
 ${!last?btn('下一节','eduOpen:'+n+':'+(i+1),'btn lg grow'):n===0?btn('学习综合分析','eduOpen:1','btn lg grow'):practice}
 </div>`;
 return `<main class="reading edu flow">${nav}
 <article class="card eduLesson">
  <div class="eduSteps" aria-hidden="true">${line}</div>
  <div class="eduEyebrow">${s.worked?'整题示范 · ':''}第 ${i+1} 节 <span>· 共 ${c.steps.length} 节</span></div>
  <h1>${E(s.title)}</h1><p class="eduLead">${E(s.lead)}</p>${cue}
  ${s.worked?example(s,q):s.read.map(pair=>section(...pair)).join('')}
 </article>
 ${s.compare?compare(s):''}${s.quiz?quiz(s,n,i):''}${s.oral?oral(s):''}
 ${last&&n?`<div class="center eduAfter">${next}</div>`:''}
 ${footer}</main>`;
}
const coursePage=()=>page==='lesson'?lessonPage(courses[cat]?+cat:0):cover();
const courseAction=(a,b,c,d)=>{
 const n=+b;
 switch(a){
  case 'eduHome':return go('home');
  case 'eduIndex':return go('basics');
  case 'eduOpen':{
   if(!courses[n])return go('basics');
   const i=courses[n].steps[+c]?+c:current(n),p=progress();
   cat=n;p.last=n;p.at[n]=i;p.seen[unitKey(n,i)]=true;return go('lesson');
  }
  case 'eduMenu':return directory(n);
  case 'eduPick':{
   const i=current(cat),s=courses[cat].steps[i];
   if(!s.quiz?.[1][n])return;
   progress().picked[unitKey(cat,i)]=n;
   const box=$('eduQuiz');
   if(box)markQuiz(box,s.quiz,n);
   break;
  }
  case 'eduPractice':{
   const q=activeQuestion(n);
   if(!q){cat=0;return go('bank')}
   cat=n;return go('question',{q:q.id,from:'lesson'});
  }
  case 'eduBank':cat=0;return go('bank');
 }
};
return {courseAction,coursePage};
})();
const isRealQ=q=>!!(q&&(q.isReal||q.kind==='真题'));
const kindLabel=q=>isRealQ(q)?'真题':'变式题';
const kindTag=q=>tag(kindLabel(q),isRealQ(q)?'hot':'');
const kindMeta=q=>[kindLabel(q),q?.examMeta||q?.subcat||''].filter(Boolean).join(' · ');
function suggestedQuestions(pool){
 const byType=cats.map(c=>pool.filter(q=>q.cat===c).sort((a,b)=>(Number(b.isReal)-Number(a.isReal))||(Number(a.id.slice(-3))%5)-(Number(b.id.slice(-3))%5)||a.id.localeCompare(b.id)));
 const ordered=Array.from({length:Math.max(...byType.map(xs=>xs.length))},(_,i)=>byType.map(xs=>xs[i]).filter(Boolean)).flat();
 const first=ordered.findIndex(q=>q.id==='RG-028');
 if(first>0)ordered.unshift(...ordered.splice(first,1));
 return ordered;
}
const quotaInfo=()=>{
 const q=me?.quota;
 if(!q||!Number.isFinite(q.limit)||q.limit<=0)return null;
 const used=Math.max(0,Math.floor(q.used||0)),limit=Math.floor(q.limit);
 return {used,limit,remaining:Math.max(0,limit-used),pct:Math.min(100,Math.round(used*100/limit))};
};
function quotaCard(){
 const q=quotaInfo();
 if(!q)return '';
 const full=q.remaining<=0,near=!full&&q.pct>=80;
 const tone=full?'warn':near?'hot':'good';
 const badge=full?tag('今日已达上限','warn'):tag('剩余 '+q.remaining+' 题次',tone);
 const desc=full
  ?'今日 AI 练习额度已用完，请休息一下，明日 00:00 自动重置。今天可先回顾历史点评或学习基础入门。'
  :'单题消耗 1 题次，3 题模考消耗 3 题次；每日北京时间 00:00 自动重置。';
 return `<section class="card quotaCard ${full?'full':near?'near':''}"><div class="spread cluster"><h3>今日练习额度</h3>${badge}</div>
  <div class="quotaNums nums"><b>${q.used}</b><span> / ${q.limit} 题次</span></div>
  <div class="quotaBar" role="progressbar" aria-label="今日练习额度使用进度" aria-valuemin="0" aria-valuemax="${q.limit}" aria-valuenow="${q.used}"><i style="width:${q.pct}%"></i></div>
  <p class="meta mt8">${desc}</p></section>`;
}
function quotaBlockBox(needN){
 const q=quotaInfo();
 if(!q||q.remaining>=needN)return '';
 const msg=q.remaining<=0
  ?`今日 AI 练习额度已用完（${q.used} / ${q.limit} 题次），明日 00:00 自动重置。`
  :`今日剩余额度仅剩 ${q.remaining} 题次，不足本次模考（需 3 题次），可先做单题练习或明日 00:00 重置后再模考。`;
 return `<div class="aiAlert severe"><b>${q.remaining<=0?'今日额度已用完':'剩余额度不足本次模考'}</b><p class="mt8">${msg}</p></div>`;
}
function home(){
 const pool=visible(),q=suggestedQuestions(pool)[db.idx%pool.length],today=new Date(),h=today.getHours(),d=today.getDay();
 const realCount=pool.filter(isRealQ).length,varCount=pool.length-realCount;
 return `<main class="wide"><div class="hello spread"><h1>${h<6||h>=18?'晚上':h<12?'上午':'下午'}好，${E(me.name)}</h1><span class="muted small">${today.getMonth()+1} 月 ${today.getDate()} 日<span class="weekName">星期${'日一二三四五六'[d]}</span></span></div>
 <div class="homeGrid"><div class="col features">
 ${q?`<section class="hero">${art('mic','heroArt')}<div class="heroIn"><div class="eyebrow row gap6">单题练习 ${kindTag(q)}</div><h2>${E(q.topic)}</h2><p class="focusline">${E(q.cat)}${q.examMeta?' · '+E(q.examMeta):''} · ${E(q.challenge)}</p><div class="row heroBtns">${btn('开始练习','question:'+q.id,'btn lg','play')}${btn('换一题','change','swap','refresh')}</div></div></section>`:empty('还没有上线的题目')}
 <div class="twoModes"><button class="mode orange" data-a="mock">${art('timer')}<span><b>模拟考试</b><small>3 道题 · 15 分钟</small></span></button><button class="mode mint" data-a="go:basics">${art('book')}<span><b>基础入门</b><small>从审题到开口</small></span></button></div>
 <section class="card categories"><div class="spread"><h3>按题型练习</h3>${btn(pool.length+' 道题','bank:0','link')}</div>${realCount&&varCount?`<p class="meta mt8">含 ${realCount} 道真题 · ${varCount} 道变式题</p>`:''}<div class="catGrid">${cats.map((n,i)=>`<button data-a="bank:${i+1}"><span>${n}</span><small>${['讲清观点','把事办好','化解分歧','处置突发'][i]}</small></button>`).join('')}</div></section></div>
 <div class="col features">${quotaCard()}${summary()}<section class="card recent"><div class="spread"><h3>最近练习</h3>${btn('全部记录','go:history','link')}</div>${db.records.slice(0,3).map(recRow).join('')||empty('在这里回顾作答')}</section></div></div></main>`
}


let term='',kindFilter=0,bankScroll=0,historyScroll=0,speed=0;
function rows() {
 const needle=term.trim().toLowerCase(),list=visible().filter(q=>(cat===0||(cat===5?db.star.includes(q.id):cats[cat-1]===q.cat))&&(kindFilter===0||(kindFilter===1?isRealQ(q):!isRealQ(q)))&&(!needle||[q.title,q.cat,q.id,q.body,kindLabel(q),q.examMeta,q.subcat].join(' ').toLowerCase().includes(needle)));
 if(!list.length)return empty(needle?'没有找到相关题目':cat===5?'还没有收藏。点题目右上角的书签可以收藏。':'这个筛选条件下暂时没有可练题目')+'<div class="center">'+btn('查看全部题目','bank:0','minor sm')+'</div>';
 return list.map(q=>{
  const times=answers(q.id).length;
  const sub=[q.id,q.cat,q.examMeta||q.subcat,times?'练过 '+times+' 次':'尚未练习'].filter(Boolean).join(' · ');
  return listItem(q.title,sub,'question:'+q.id+':bank',kindTag(q),(db.star.includes(q.id)?'<span class="marked">'+I('bookmark',16)+'</span>':'')+I('next',17));
 }).join('');
}
function bank(){
 const pool=visible(),realCount=pool.filter(isRealQ).length,varCount=pool.length-realCount;
 queueMicrotask(()=>{
  const active=$('bankFilters')?.querySelector('.sel');if(!active)return;
  const strip=active.parentElement;
  strip.scrollLeft+=active.getBoundingClientRect().left-strip.getBoundingClientRect().left-(strip.clientWidth-active.offsetWidth)/2;
 });
 return wrap(subHead('单题题库','go:home',ib('refresh','refresh','刷新题库'))+
  `<div class="card"><div class="searchBox row"><label for="qSearch">${I('search',19)}</label><input id="qSearch" type="search" aria-label="搜索题目" placeholder="输入题号、真题/变式题、题名或题干" value="${E(term)}"></div>
  ${realCount&&varCount?`<div class="mt8 bankKindRow">${tabs(['全部','真题 '+realCount,'变式题 '+varCount],kindFilter,'kindFilter','switcher')}</div>`:''}
  <div id="bankFilters" class="mt mb">${tabs(['全部 '+pool.length,...cats,'收藏'],cat,'bank','chips')}</div><div id="questions">${rows()}</div></div>`);
}
const cacheHint=()=>window.uploadCache?'<p class="meta center mt8">交卷后，未确认的录音会尝试在本机加密暂存，最多 24 小时。提交成功或退出登录即清除。</p>':'';
function question(){
 const q=Q(qId);
 if(!canPractise(q))return wrap(subHead('单题练习','backQuestion')+empty('这道题已下架')+btn('返回题库','bank:0','btn full'));
 const past=answers(q.id),saved=db.star.includes(q.id);
 return wrap(subHead('单题练习','backQuestion',ib('bookmark','star',saved?'取消收藏':'收藏题目',saved?'marked':''))+
  `<article class="card question">
   <div class="spread"><div class="cluster gap6">${tag(q.cat,'gray')}${kindTag(q)}<span class="meta">思考与作答共 4 分钟</span></div>
   ${btn('读题','speak:'+q.id,'link','sound','id="speakBtn"')}</div>
   <h1 class="stemTitle">${E(q.title)}</h1><p class="stem">${E(q.body).replaceAll(' ','<br><br>')}</p>
   <div class="spread cluster mt"><span class="meta">${E(q.id)} · ${E(kindMeta(q))}</span>
   ${past.length?btn('同题记录 · '+past.length+' 次','same:'+q.id,'link','history'):''}</div>
  </article><div class="answerBar">
   ${quotaBlockBox(1)||`${btn('开始思考与作答','record','btn lg full','mic')}<p class="meta center mt8">看题不计时。开麦成功后开始 4 分钟倒计时。</p>${cacheHint()}`}</div>`);
}
function mock(){
 const ok=visible().length>=3;
 const hints=[['clock','看题和听题不计时。思考和作答共用 15 分钟。'],['mic','全程连续录音，每答完一题点「下一题」标记分界。'],['flag','不能暂停，可提前交卷。交卷或到时自动上传录音，退出会丢弃录音。']];
 return wrap(subHead('模拟考试','go:home')+
  `<article class="card mockIntro">${art('timer')}<div class="center"><h1>3 道题 · 15 分钟</h1><p class="muted mt8">先看三道题，再开始计时</p></div>
  <div class="rule"></div>${hints.map(([i,t])=>'<div class="row ruleText">'+I(i,20)+'<span>'+t+'</span></div>').join('')}
  ${pref('autoRead','看题时自动朗读','仅在看题时播放，开始作答前自动停止。')}
  ${quotaBlockBox(3)||(ok?btn('开始考试','previewMock','btn lg full mt','play'):'<div class="info mt">可练题目不足三道，暂时无法组卷。</div>'+btn('先练单题','bank:0','btn mt full'))}</article>`);
}
function previewMock(){
 if(page!=='mock')return;
 const chosen=chooseSet();
 if(chosen.length!==3)return toast('可练题目不足三道，暂时无法组卷');
 // The order and rubric versions the candidate reads must survive permission retries.
 examPaper=chosen.map(q=>({...q}));
 go('mockPreview');
 if(db.autoRead)readQuestions(examPaper.map(q=>q.id));
}
function mockPreview(){
 if(!examPaper)return mock();
 return wrap(subHead('模考看题','mock',btn('朗读三题','readAll','link','sound','id="speakBtn"'))+
  '<p class="previewHint">本场共 3 题。现在可以看题、听题，尚未录音或计时。</p>'+
  examPaper.map((q,i)=>`<article class="card question previewQuestion">
   <div class="row gap6"><strong class="blue">第 ${i+1} 题</strong>${tag(q.cat,'gray')}${kindTag(q)}</div>
   <h2 class="stemTitle">${E(q.title)}</h2><p class="stem">${E(q.body).replaceAll(' ','<br><br>')}</p></article>`).join('')+
  `<div class="answerBar">${quotaBlockBox(3)||`${btn('开始思考与作答','examStart','btn lg full','mic')}<p class="meta center mt8">开麦成功后开始计时，三题共 15 分钟。</p>${cacheHint()}`}</div>`);
}
function mine(){
 return wrap(`<div class="col mt"><div class="card">
  <div class="row studentIdentity"><span class="pfp">${I('user')}</span><div class="grow"><h2>${E(me.name)}</h2><span class="meta">${me.username?'考生账号 · 老师可见你的用户名':'开口练 · 试用学员'}</span></div></div>
  ${me.username===null?btn('设置用户名和密码','bindAccount','minor full mt','lock'):''}</div>
  ${quotaCard()}
  <div class="card slim">${listItem('我的收藏',db.star.filter(id=>Q(id)).length+' 道可练习 · 仅本次打开有效','bank:5',stamp('bookmark'))}
  ${pref('big','放大阅读字号','题干、课程和点评文字显示更大')}${pref('autoRead','模考自动读题','看题时朗读三道题，作答时停止')}</div>
  <div class="card slim">${listItem('功能反馈','录音、页面、操作问题或新建议','feedback',stamp('message'))}${listItem('我的反馈','查看提交过的内容','feedbackList',stamp('inbox','good'))}
  ${listItem('测试说明与撤回',dayOf(me.acceptedAt)+' 已同意 · 可调整 AI 点评或撤回','policy',stamp('info','gray'))}</div>
  ${btn('退出登录','logout','outline full')}</div>`);
}
function summary(){
 const total=db.records.length,secs=db.records.reduce((n,r)=>n+r.duration,0),reviewed=db.records.reduce((n,r)=>n+r.reviews.length+feedbackReady(r).length,0);
 const metric=(label,n,unit)=>`<div><strong class="nums">${n}</strong> ${unit}<div>${label}</div></div>`;
 return `<section class="card wk wkCard"><h3>练习统计</h3><div class="kpis">${metric('已提交',total,'次')}${metric('作答用时',fmt(secs),'')}${metric('收到点评',reviewed,'条')}</div><p class="meta">${total?'作答用时按已提交的录音统计。':'先试一次单题练习，听听自己的表达。'}</p></section>`;
}
function recordTitle(r){
 return r.mode==='mock'?'模拟考试 · '+r.qs.length+' 道题':(Q(r.qs[0])?.title||r.qs[0]);
}
function fmtScore(n){return String(Number(Number(n).toFixed(1)))}
function scoreTone(s){return s>=75?'good':s>=60?'mid':s>=45?'hot':'warn'}
function recScoreInfo(r){
 const mock=r.mode==='mock';
 const tList=r.qs.map(id=>{const s=r.reviews.find(v=>v.qid===id)?.score;return validScore(s)?s:null});
 const aList=r.qs.map(id=>{const x=autoReview(r,id);return ready(x)&&validScore(x.report.score)?x.report.score:null});
 const tValid=tList.filter(x=>x!=null),aValid=aList.filter(x=>x!=null);
 if(!tValid.length&&!aValid.length)return {badge:'',detail:''};
 const useTeacher=tValid.length>0,primary=useTeacher?tValid:aValid,perQ=useTeacher?tList:aList;
 const avg=Number((primary.reduce((a,b)=>a+b,0)/primary.length).toFixed(1));
 const badge=`<span class="recScore ${scoreTone(avg)} nums"><b>${fmtScore(avg)}</b><small>分</small></span>`;
 const parts=[];
 if(mock&&perQ.length>1)parts.push('各题 '+perQ.map(x=>x==null?'—':fmtScore(x)).join(' / ')+' 分');
 return {badge,detail:parts.join(' · ')};
}
function recRow(r){
 const mock=r.mode==='mock',reviewed=r.reviews.length;
 const auto=feedbackReady(r).length;
 const {badge,detail}=recScoreInfo(r);
 const status=[detail,reviewed?(mock?reviewed+' 题有老师点评':'老师已点评'):'',auto?(mock?auto+' 题有 AI 点评':'AI 已点评'):'',waitingForAI(r)?'处理中':''].filter(Boolean).join(' · ');
 return listItem(recordTitle(r),dateText(r.createdAt)+' · '+fmt(r.duration)+' · '+(status||'已提交'),'report:'+r.id,
  `<span class="modeWord ${mock?'mo':''}">${mock?'模考':'单题'}</span>`,badge+I('next',17));
}
function historyPage(){
 const filtered=db.records.filter(r=>r.mode===(tab===1?'mock':'single'));
 return wrap(`<div class="spread mt mb"><h1>记录与成长</h1>${btn('更新','refresh','link','refresh')}</div><div class="card histList">
 ${tabs(['单题记录','模考记录','能力变化'],tab,'tab')}
 ${tab===2?growth():filtered.map(recRow).join('')||empty(tab?'还没有提交过模考':'还没有单题记录')+'<div class="center">'+btn(tab?'开始模考':'选择一道题',tab?'mock':'bank:0','minor')+'</div>'}</div>`);
}

const abilityNames=['内容架构','阐述深度','原因拆解','审题聚焦','对策落地'];
const levels=['','需加强','初步做到','稳定做到','表现突出'];
const hints=[
 ['前两句话能让人听出你接下来要讲哪几件事吗？','先说最重要的目标，再把后续做法分成两组。'],
 ['讲完做法，有没有解释它对谁起作用、为什么？','举一个具体的人，说出他的处境会怎样改变。'],
 ['有没有分清题目已经说明的事实和你自己的推测？','对一个现象提出两种解释，说说如何核实。'],
 ['你回应了题目里的关键冲突和限制吗？','用一句话讲清矛盾，再检查每个方案是否回应了限制。'],
 ['听完你的回答，别人知道第一步做什么吗？','拿一项措施，补充谁负责、何时交付、怎么确认。']
];
let focusAbility=-1,focusPoint=-1,abilitySource=null;
function parseReview(text){
 const lines=String(text).trimEnd().split(/\r?\n/);
 const match=/^【能力观察】(.*)$/.exec(lines.at(-1));
 const keep={body:text,observations:[]};if(!match)return keep;
 const observations=[];
 for(const part of match[1].split('、')){
  const parsed=/^(\S+)\s+([1-4])\/4$/.exec(part.trim());if(!parsed)return keep;
  const index=abilityNames.indexOf(parsed[1]);
  if(index<0||observations.some(o=>o.index===index))return keep;
  observations.push({index,level:Number(parsed[2])});
 }
 return {body:lines.slice(0,-1).join('\n').trimEnd(),observations};
}
function obsChips(observations){
 return observations.length?`<div class="cluster mt8">${observations.map(({index,level})=>tag(abilityNames[index]+' · '+levels[level],level>=3?'good':'gray')).join('')}</div>`:'';
}
function growth(){
 const teachers=db.records.flatMap(r=>r.reviews.map(v=>({...v,r,...parseReview(v.text)})));
 const automated=db.records.flatMap(r=>feedbackReady(r).map(v=>({r,qid:v.qid,at:v.at||r.createdAt,body:String(v.report.summary||''),
  observations:asList(v.report.dimensions).map(x=>({index:abilityNames.indexOf(x.name),level:x.level})).filter(x=>x.index>=0&&Number.isInteger(x.level)&&x.level>=1&&x.level<=5)
 })));
 const ai=!!automated.length&&(abilitySource===1||!teachers.length||(abilitySource===null&&!teachers.some(t=>t.observations.length)));
 const source=ai?'AI':'老师',scale=ai?5:4,label=k=>ai?k+'/5':levels[k];
 const toggle=teachers.length&&automated.length?tabs(['老师观察','AI 观察'],ai?1:0,'source','switcher'):'';
 const reviews=(ai?automated:teachers).sort((a,b)=>a.r.createdAt-b.r.createdAt||a.r.qs.indexOf(a.qid)-b.r.qs.indexOf(b.qid));
 const tracks=abilityNames.map((_,i)=>reviews.flatMap(v=>{
  const obs=v.observations.find(o=>o.index===i);
  return obs?[{...v,level:obs.level}]:[];
 }));
 const first=tracks.findIndex(t=>t.length);
 const idx=focusAbility>=0?focusAbility:Math.max(0,first);
 const data=tracks[idx].slice(-7),n=data.length,selected=focusPoint<0?n-1:Math.min(focusPoint,n-1);
 const [ask,hint]=hints[idx];
 const point=data[selected];
 const excerpt=v=>v.body.length>120?v.body.slice(0,120)+'…':v.body;
 const footer=`<div class="studentPracticeCue mt"><h4>回听时想一想</h4><p class="mt8">${ask}</p><p class="muted small mt8">${hint}</p></div>`;
 const options=`<div class="studentSkills">${abilityNames.map((name,i)=>btn(name,'ability:'+i,i===idx?'selected':'','',`aria-pressed="${i===idx}"`)).join('')}</div>`;
 let chart='';
 if(n>1){
  const x=i=>Math.round(100*(i+.5)/n*100)/100,y=o=>(scale-o.level+.5)*100/scale;
  const pts=data.map((v,i)=>x(i)+','+y(v)).join(' ');
  chart=`<div class="studentChart ${ai?'aiScale':''}"><div class="studentLevels">${Array.from({length:scale},(_,i)=>scale-i).map(k=>`<span>${label(k)}</span>`).join('')}</div>
   <div class="studentSeries"><svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points="${pts}" stroke="currentColor" stroke-width="2" fill="none" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>
   ${data.map((v,i)=>`<button aria-label="第 ${i+1} 次，${label(v.level)}，${E(dateText(v.r.createdAt))}" aria-pressed="${i===selected}" class="${i===selected?'selected':''}" data-a="point:${i}"><i style="top:${y(v)}%"></i><small>${i+1}</small></button>`).join('')}
   </div></div><p class="meta mt8">按作答顺序显示最近 ${n} 次观察。点圆点可查看当次点评。</p>`;
 }
 return `<div class="mt"><div class="spread cluster"><h3>${source}观察到的变化</h3>${toggle}</div>${ai?'<p class="meta mt8">AI 按五档观察同一项能力，等级越高表示本次表现越充分。老师的四档观察单独显示。</p>':''}${options}
  ${chart}
  ${n?`<section class="studentObservation mt"><div class="spread cluster"><b>${abilityNames[idx]} · ${label(point.level)}</b><small class="meta">${E(dateText(point.r.createdAt))}</small></div>
   <p class="meta mt8">${E(Q(point.qid)?.title||point.qid)}</p>
   <p class="txt mt8">${E(excerpt(point))}</p>
   ${btn('回听这次回答','report:'+point.r.id,'link','headphones')}
   </section><p class="meta mt8">${n===1?'再有一次同项观察，就能对照两次表现。':'题目难度和评分依据可能不同，请结合原话看变化。'}</p>`:
   '<p class="meta mt8">暂时没有这一项的观察。练习时长不会换算成能力分数。</p>'}
   ${footer}
   ${reviews.length?`<h3 class="mt">最近的${source}点评</h3>${reviews.slice(-5).reverse().map(v=>listItem(Q(v.qid)?.title||v.qid,dateText(v.at)+' · '+excerpt(v),'report:'+v.r.id)).join('')}`:''}
   </div>`;
}
// Convert teacher marks to only relative audio controls, keep every other character escaped.
function markedReview(text,duration){
 return E(text).replace(/【([0-9]{1,2}):([0-5][0-9])】/g,(stamp,m,s)=>{
  const t=Number(m)*60+Number(s);
  if(t>=duration)return stamp;
  return btn(fmt(t),'mark:'+t,'studentMark','play','aria-label="回听 '+fmt(t)+'"');
 });
}
// Only data returned for this specific record and question is eligible for review and playback.
const asList=x=>Array.isArray(x)?x:[];
const autoReview=(r,qid)=>asList(r?.ai).find(x=>x?.qid===qid);
const working=x=>['queued','transcribing','reviewing'].includes(x?.status);
const ready=x=>x?.status==='ready'&&x?.report&&typeof x.report==='object';
const feedbackReady=r=>asList(r.ai).filter(ready);
const validScore=s=>Number.isFinite(s)&&s>=0&&s<=100;
const labels={queued:'已进入点评队列',transcribing:'正在转写录音',reviewing:'正在生成点评',failed:'自动处理未完成',empty:'暂时没有可点评的内容'};
function segmentLabel(s,end){
 const precise=t=>fmt(t)+'.'+String(Math.floor(t*10)%10);
 if(!end)return fmt(s.start);
 const clock=fmt(s.start)===fmt(s.end)?precise:fmt;
 return clock(s.start)+'-'+clock(s.end);
}
function sentences(ai,r){
 const seen=new Set();
 return asList(ai?.segments).filter(s=>{
  if(!s||!Number.isSafeInteger(s.id)||s.id<=0||seen.has(s.id)||!Number.isFinite(s.start)||s.start<0||s.start>=r.duration||
    !Number.isFinite(s.end)||s.end<=s.start||typeof s.text!=='string'||!s.text.trim())return false;
  seen.add(s.id);return true;
 }).sort((a,b)=>a.start-b.start);
}
function playLine(i,s,quote=false){
 return `<button class="aiLine ${quote?'aiQuote':''}" data-a="${quote?'quote':'line'}:${i}:${s.id}" data-sentence="${i}-${s.id}" data-start="${s.start}" data-end="${s.end}" aria-label="回听 ${segmentLabel(s,quote)} ${E(s.text)}"><span class="aiClock nums">${I('play',12)}${I('pause',12)}${segmentLabel(s,quote)}</span><span class="aiText">${quote?'“':''}${E(s.text)}${quote?'”':''}</span></button>`;
}
function evidence(i,ids,lines){
 return [...new Set(asList(ids))].map(id=>lines.find(s=>s.id===id)).filter(Boolean).map(s=>playLine(i,s,true)).join('');
}
function insight(i,items,lines,good){
 if(!asList(items).length)return '';
 return `<section class="card aiInsight ${good?'made':'nextTime'}">
 <h3>${I(good?'check':'target',21)}${good?'答得好的地方':'这次的欠缺'}</h3>
 ${items.map(x=>{
  const gain=!good&&x.ruleName&&Number.isFinite(x.potentialGain)&&x.potentialGain>0
   ?`<span class="aiGapGain">对应「${E(x.ruleName)}」· 补齐约 +${E(x.potentialGain)} 分</span>`:'';
  return `<div class="aiObservation"><div class="cluster gap6"><h4>${tag(x.title,good?'good':'hot')}</h4>${gain}</div>
 <p class="txt">${E(x.reason)}</p>${evidence(i,x.evidence,lines)}
 ${x.next?`<p class="aiNext"><b>${good?'继续保持':'下次试试'}</b>${E(x.next)}</p>`:''}</div>`;
 }).join('')}</section>`;
}
// Verify the reconstruction locally too. Never display an incomplete rewrite as the student's whole answer.
function checkedEdits(lines,report){
 const edits=asList(report?.edits);
 if(!lines.length||edits.length!==lines.length)return [];
 const byId=new Map();
 for(const edit of edits){
  const line=lines.find(s=>s.id===edit?.id),parts=asList(edit?.parts);
  if(!line||byId.has(line.id)||!parts.length||parts.some(p=>!['keep','delete','add'].includes(p?.kind)||typeof p.text!=='string'))return [];
  if(parts.filter(p=>p.kind!=='add').map(p=>p.text).join('')!==line.text)return [];
  byId.set(line.id,parts);
 }
 return lines.map(s=>byId.get(s.id));
}
const changeLabels={keep:'保留',delete:'删去',add:'新增'};
function rewrite(i,lines,report){
 const edits=checkedEdits(lines,report);
 if(!edits.length)return '';
 const complete=edits.map(ps=>ps.filter(p=>p.kind!=='delete').map(p=>p.text).join('')).filter(text=>text.trim());
 if(!complete.length)return '';
 const marked=edits.map((parts,j)=>`<p class="txt">${parts.map((p,k)=>`<button class="aiEdit ${p.kind}" aria-label="${changeLabels[p.kind]}，${E(p.text)}，查看理由" data-a="why:${i}:${j}-${k}">${E(p.text)}</button>`).join('')}</p>`).join('');
 return `<section id="rewrite${i}" class="card aiRewrite"><div class="spread cluster">
 <h3>下次试试这样答</h3>${tabs(['看修改','读完整稿'],0,'rewrite:'+i,'switcher')}</div>
 <div data-copy="0"><div class="cluster aiLegend">${Object.entries(changeLabels).map(([kind,label])=>`<span class="aiEdit ${kind}">${label}</span>`).join('')}<small>点彩色文字看理由</small></div>
 ${marked}</div><div data-copy="1" hidden>${complete.map(text=>`<p class="txt">${E(text)}</p>`).join('')}</div></section>`;
}
function changeReason(i,key){
 const r=R(reportId),ai=autoReview(r,r?.qs[i]);if(!ready(ai))return;
 const [row,column]=key.split('-').map(Number);
 const part=checkedEdits(sentences(ai,r),ai.report)[row]?.[column];
 if(!part||!changeLabels[part.kind])return;
 sheet(changeLabels[part.kind]+'理由',`<p class="txt"><span class="aiEdit ${part.kind}">${E(part.text)}</span></p>
 <p class="txt mt">${E(part.reason||'这处修改没有附加说明。')}</p>`,btn('继续看修改','close'));
}
function chooseDraft(i,n){
 const block=$('rewrite'+i);if(!block||![0,1].includes(n))return;
 block.querySelectorAll('[data-copy]').forEach(el=>el.hidden=Number(el.dataset.copy)!==n);
 block.querySelectorAll('.switcher button').forEach((el,k)=>{el.classList.toggle('sel',k===n);el.setAttribute('aria-pressed',String(k===n))});
}
const ruleLevels5=['未体现','偏浅','基本到位','扎实具体','出彩'];
const ruleTints5=['gray','warn','hot','good','good'];
const validityAlerts={
 abusive:['触发公职礼仪红线','作答包含侮辱谩骂或不当言辞，本次记 0 分。'],
 political_redline:['触发政治/法治红线','作答触及重大原则底线，本次记 0 分。'],
 copy_stem:['照搬题干未展开','作答与题干高度重合，缺少个人分析与对策，已触发限分。'],
 off_topic:['明显跑题','作答未回应本题核心任务，本次记 0 分。'],
 nonsense:['未形成有效作答','仅包含测试语音或敷衍内容，未实质作答，本次记 0 分。'],
 prompt_injection:['检测到无效指令','作答包含试图干扰评分的指令，本次记 0 分。']
};
const flagNames={
 soft_redline:'公职素养红线',too_short:'有效内容偏短',duration_short:'作答时长偏短',filler_heavy:'语气词/口头禅偏多',
 generic_template:'套话模板偏重',repetitive:'反复车轱辘',role_mismatch:'角色视角错位',truncated:'中途断尾'
};
const paceLabels={severe_short:'明显偏短',short:'略偏短',good:'时长适中',long:'偏长'};
const paceTints={severe_short:'warn',short:'hot',good:'good',long:'hot'};
const rateLabels={slow:'偏慢',good:'语速适中',fast:'偏快'};
function deliveryCard(d){
 if(!d||typeof d!=='object')return '';
 const chips=[];
 if(Number.isFinite(d.speakingSeconds)){
  const pl=paceLabels[d.paceStatus]||'';
  chips.push(tag('开口 '+fmt(d.speakingSeconds)+(pl?' · '+pl:''),paceTints[d.paceStatus]||'gray'));
 }
 if(d.targetLabel)chips.push(`<span class="meta">建议 ${E(d.targetLabel)}</span>`);
 if(Number.isFinite(d.charsPerMin)){
  const rl=rateLabels[d.rateStatus]||'';
  chips.push(tag('语速 '+d.charsPerMin+' 字/分'+(rl&&d.rateStatus!=='good'?' · '+rl:''),d.rateStatus==='good'?'gray':'hot'));
 }
 if(d.longPauses>0)chips.push(tag('长停顿 '+d.longPauses+' 次','hot'));
 const fillers=asList(d.fillers).filter(x=>x?.word&&x.count>0);
 if(fillers.length)chips.push(tag('口语词：'+fillers.map(x=>x.word+' ×'+x.count).join('、'),'hot'));
 if(!chips.length&&!d.comment)return '';
 return `<div class="aiDelivery"><div class="cluster gap6">${chips.join('')}</div>${d.comment?`<p class="txt mt8">${E(d.comment)}</p>`:''}</div>`;
}
function ruleReview(i,rows,lines,scale){
 if(!asList(rows).length)return '';
 const is5=scale===5||rows.some(x=>x&&Number.isInteger(x.level)&&x.level>=3);
 return `<details class="aiRules"><summary>查看逐项依据（${rows.length} 项） ${I('down',16)}</summary>
 ${rows.map(x=>{
  const badge=is5
   ?([0,1,2,3,4].includes(x.level)?tag(ruleLevels5[x.level],ruleTints5[x.level]):tag('依据不足','gray'))
   :([0,1,2].includes(x.level)?tag(['需改进','部分做到','做到'][x.level],['gray','hot','good'][x.level]):tag('依据不足','gray'));
  return `<div class="aiObservation"><div class="spread"><h4>${E(x.name)}</h4>${badge}</div>
 <p class="txt">${E(x.reason)}</p>${evidence(i,x.evidence,lines)}</div>`;
 }).join('')}</details>`;
}
function teacherReview(v,i){
 if(!v)return '';
 const note=parseReview(v.text);
 return `<section class="card"><div class="spread"><h3>老师点评</h3>${validScore(v.score)?tag(v.score+' 分','good'):''}</div>
 <p class="txt mt8">${markedReview(note.body,R(reportId).duration)}</p>${obsChips(note.observations)}
 <div class="spread cluster mt"><span class="meta">${E(v.by)} · ${E(dateText(v.at))}</span>${btn('反馈这条点评','flag:'+i,'link','message')}</div></section>`;
}
function comparePrevCard(r,qid,notes){
 if(!r||!notes)return '';
 const prevRec=db.records.filter(x=>x.id!==r.id&&x.qs.includes(qid)&&(x.createdAt||0)<=(r.createdAt||0))
  .sort((a,b)=>(b.createdAt||0)-(a.createdAt||0))
  .find(x=>{const p=autoReview(x,qid);return ready(p)&&p.report});
 if(!prevRec&&!notes.followUp)return '';
 const prev=prevRec?autoReview(prevRec,qid).report:null;
 const curS=validScore(notes.score)?notes.score:null,prevS=validScore(prev?.score)?prev.score:null;
 const delta=curS!=null&&prevS!=null?Math.round((curS-prevS)*10)/10:null;
 const deltaBadge=delta==null?'':tag(delta>0?'+'+delta+' 分':delta<0?delta+' 分':'持平',delta>0?'good':delta<0?'hot':'gray');
 const is5=notes.levelScale===5||asList(notes.rules).some(x=>Number.isInteger(x?.level)&&x.level>=3);
 const lvText=lv=>is5?(ruleLevels5[lv]||'—'):(['需改进','部分做到','做到'][lv]||'—');
 const ruleMoves=[];
 if(prev){
  const prevMap=new Map(asList(prev.rules).map(x=>[x.name,x.level]));
  for(const cur of asList(notes.rules)){
   const pLv=prevMap.get(cur.name);
   if(Number.isInteger(pLv)&&Number.isInteger(cur.level)&&pLv!==cur.level){
    const up=cur.level>pLv;
    ruleMoves.push(`<span class="aiMove ${up?'up':'down'}">${E(cur.name)}：${E(lvText(pLv))} → ${E(lvText(cur.level))}</span>`);
   }
  }
 }
 const chips=[];
 const pSec=prev?.delivery?.speakingSeconds,cSec=notes.delivery?.speakingSeconds;
 if(Number.isFinite(pSec)&&Number.isFinite(cSec)&&Math.abs(cSec-pSec)>=8){
  chips.push(tag('开口 '+fmt(pSec)+' → '+fmt(cSec),cSec>=pSec?'good':'gray'));
 }
 const countFill=d=>asList(d?.fillers).reduce((s,f)=>s+(Number(f.count)||0),0);
 if(prev?.delivery&&notes.delivery){
  const pf=countFill(prev.delivery),cf=countFill(notes.delivery);
  if(pf!==cf)chips.push(tag('口语词 '+pf+' 次 → '+cf+' 次',cf<pf?'good':'hot'));
 }
 return `<div class="aiComparePrev">
  <div class="spread cluster"><b>与上次练习对比</b><div class="cluster gap6">${prevS!=null&&curS!=null?`<span class="meta nums">上次 ${fmtScore(prevS)} 分 → 本次 ${fmtScore(curS)} 分</span>`:''}${deltaBadge}</div></div>
  ${notes.followUp?`<p class="txt mt8">${E(notes.followUp)}</p>`:''}
  ${ruleMoves.length?`<div class="aiMoves mt8">${ruleMoves.join('')}</div>`:''}
  ${chips.length?`<div class="cluster gap6 mt8">${chips.join('')}</div>`:''}
 </div>`;
}
function autoPanel(ai,i,lines,r){
 if(!ai)return '';
 const notes=ready(ai)?ai.report:null;
 if(!notes){
  const message=labels[ai.status]||'暂时没有自动点评';
  return `<section class="card aiPending"><h3 role="status">${I(working(ai)?'clock':'info',20)} ${E(message)}</h3>
  ${ai.message?`<p class="txt mt8">${E(ai.message)}</p>`:''}
  <p class="meta mt8">${working(ai)?'可以先去练别的题，稍后从练习记录查看。':'录音仍可回听。有疑问可以反馈给老师。'}</p>
  ${working(ai)?'':btn('反馈处理问题','aiFlag:'+i,'link','message')}</section>`;
 }
 const dims=asList(notes.dimensions).filter(d=>d?.name&&Number.isInteger(d.level)&&d.level>=1&&d.level<=5);
 const abnormal=notes.validity&&notes.validity!=='normal';
 const flags=asList(notes.flags).filter(Boolean);
 const alertInfo=abnormal?validityAlerts[notes.validity]:null;
 const alertBox=(abnormal||notes.capReason||flags.length)?`<div class="aiAlert ${abnormal?'severe':''}">
  <div class="spread cluster"><b>${E(alertInfo?alertInfo[0]:'评分边界提醒')}</b>${flags.length?`<div class="cluster gap6">${flags.map(f=>tag(flagNames[f]||f,'warn')).join('')}</div>`:''}</div>
  ${notes.capReason||alertInfo?.[1]?`<p class="mt8">${E(notes.capReason||alertInfo[1])}</p>`:''}</div>`:'';
 const highPass=!abnormal&&validScore(notes.score)&&notes.score>=80&&!asList(notes.gaps).length
  ?`<div class="aiHighPass">${I('check',17)}<span>本次表现扎实，已达考场高分水准，可直接上考场，继续保持！</span></div>`:'';
 return `<section class="card aiSummary"><div class="spread cluster">
 <h3>${I('sparkles',19)} AI 点评</h3>${validScore(notes.score)?tag('练习估分 '+notes.score+' / 100',abnormal?'warn':notes.score>=80?'good':''):tag('依据不足，不计总分','gray')}</div>
 ${alertBox}${highPass}${comparePrevCard(r,r?.qs?.[i],notes)}
 <p class="txt mt8">${E(notes.summary)}</p>
 ${deliveryCard(notes.delivery)}
 ${dims.length?`<div class="cluster gap6 mt8">${dims.map(x=>tag(x.name+' '+x.level+'/5','gray')).join('')}</div>`:''}
 ${ruleReview(i,notes.rules,lines,notes.levelScale)}
 <div class="spread cluster mt8"><span class="meta">AI 生成，仅供练习参考</span>${btn('反馈 AI 点评','aiFlag:'+i,'link','message')}</div></section>
 ${insight(i,notes.strengths,lines,true)}${insight(i,notes.gaps,lines,false)}${rewrite(i,lines,notes)}`;
}
function reportPart(r,i){
 const qid=r.qs[i],q=Q(qid),v=r.reviews.find(x=>x.qid===qid),ai=autoReview(r,qid),lines=sentences(ai,r);
 return `<section class="card aiAnswer"><div class="spread"><div class="cluster gap6">${tag(r.mode==='mock'?'第 '+(i+1)+' 题':q?.cat||'单题','gray')}${q?kindTag(q):''}</div>${btn('查看题干','stem:'+i,'link','file')}</div>
 <h3>${E(q?.title||qid)}</h3>
 ${lines.length?`<div class="spread cluster aiTranscriptHead"><h4>我的回答</h4><span class="meta">点原句回听 · 自动转写可能有误</span></div>
 <div class="aiTranscript">${lines.map(s=>playLine(i,s)).join('')}</div>`:''}
 ${!ai&&!v?'<p class="info mt">录音已提交。老师点评后会显示在这里。</p>':''}</section>
 ${teacherReview(v,i)}${autoPanel(ai,i,lines,r)}
 ${q?.live?btn('再练这道题','question:'+qid+':report','outline full','repeat'):''}`;
}
function report(){
 const r=R(reportId);
 if(!r)return wrap(subHead('练习记录','go:history')+empty('未找到这次记录'));
 const mode=r.mode==='mock'?'模考':'单题',stamp=dateText(r.createdAt);
 return wrap(subHead(mode+'复盘','backReport',ib('refresh','refresh','更新点评'))+
  `<section class="card playback"><div class="spread cluster"><h2>作答回放</h2><div class="studentRates" id="rates">${tabs(['1×','1.5×','2×'],speed,'speed','switcher')}</div></div>
  ${replayControls(stamp,r.id)}
  ${r.mode==='mock'?'<div class="cluster mt8">'+r.qs.map((q,i)=>Number.isFinite(r.marks[i])?btn('第 '+(i+1)+' 题 · '+fmt(r.marks[i]),'seek:'+i,'minor sm','play'):btn('第 '+(i+1)+' 题','jumpPart:'+i,'outline sm')).join('')+'</div>':''}
  <p id="aiUpdate" class="meta" role="status"></p></section>`+r.qs.map((_,i)=>`<article class="aiPart" id="reviewPart${i}">${reportPart(r,i)}</article>`).join('')+
  `<div class="center mt">${btn('使用中遇到问题？','feedback','link')}</div>`);
}
let feedbackTarget=null,posting=false;
function feedback(i,ai=false){
 const r=i==null?null:R(reportId),qid=r?.qs[+i];
 feedbackTarget=qid?{kind:'review',recordId:r.id,qid,ai}:{kind:'feature'};
 const title=ai?'反馈 AI 点评':qid?'反馈这条点评':'功能反馈';
 sheet(title,(qid?`<p class="info">${E(qid)} · ${E(Q(qid)?.title||'练习点评')}</p>`:'')+
  `<label for="fbText">${qid?'哪一句需要老师再核对？':'哪里不方便，或者你想怎样改？'}</label><textarea rows="5" maxlength="1800" id="fbText" placeholder="写下你的想法"></textarea><p class="meta mt8">请不要填写姓名、电话、证件号等个人信息。</p>`,
  btn('提交反馈','sendFeedback','btn','send','id="sendFeedback"'));
}
async function postFeedback(){
 const field=$('fbText'),target=feedbackTarget;
 if(!field||!target||posting)return;
 const note=field.value.trim();
 if(!note)return toast('请先写下你的反馈');
 posting=true;$('sendFeedback').disabled=true;
 try{
  const data={kind:target.kind,text:(target.qid?'〔'+target.qid+'〕':'')+(target.ai?'〔AI 点评〕':'')+note};
  if(target.recordId)data.recordId=target.recordId;
  await window.api('/feedback',data);
  if(!live)return;
  if(field===$('fbText'))closeSheet();
  toast('反馈已提交，谢谢你');
 }finally{posting=false;if($('sendFeedback'))$('sendFeedback').disabled=false}
}
async function feedbackList() {
 const rows=await window.api('/feedback');
 if(!live||page!=='mine')return;
 const a=rows.filter(x=>x.studentId===me.id);
 sheet('我的反馈',a.map(x=>`<article class="mb"><div class="spread">${tag(x.kind==='review'?'点评反馈':'功能反馈','gray')}<span class="meta">${E(dateText(x.at))}</span></div><p class="txt mt8">${E(x.text)}</p></article>`).join('')||empty('还没有提交过反馈'));
}


function chooseSet(){
 const pool=visible(),picked=[];
 if(pool.length<3)return [];
 const categories=cats.map(c=>pool.filter(q=>q.cat===c)).filter(xs=>xs.length);
 const pick=xs=>xs[Math.floor(Math.random()*xs.length)];
 while(categories.length&&picked.length<3){
  const group=categories.splice(Math.floor(Math.random()*categories.length),1)[0];picked.push(pick(group));
 }
 while(picked.length<3&&picked.length<pool.length)picked.push(pick(pool.filter(q=>!picked.includes(q))));
 return picked;
}
let wake=null;
async function wakeScreen(run){
 try{
  const lock=await navigator.wakeLock?.request('screen');
  if(!lock)return;
  if(session===run&&!run.closing)wake=lock;
  else await lock.release();
 }catch{}
}
function releaseScreen(){if(wake)wake.release().catch(()=>{});wake=null}
function micIssue(error,isMock){
 const blocked=error.micCode==='blocked'&&typeof rec.openMicSettings==='function';
 const device=/Kaikoulian-Android/i.test(navigator.userAgent||'')?'安卓 App':
    /Kaikoulian-iOS/i.test(navigator.userAgent||'')?'iOS App':'网页';
 micNote='〔'+device+' · '+(isMock?'模考':'单题')+' · '+(error.micCode||'capture')+'〕'+error.message;
 sheet('麦克风未就绪','<p>'+E(error.message)+'</p><p class="meta mt8">本次没有开始计时。'+(isMock?'已保留本场三道题。':'题目已保留。')+'</p>'+
  '<div class="mt8">'+btn('反馈问题','feedbackMic','link','message')+'</div>',
  (blocked?btn('去设置','openMicSettings','outline'):'')+btn('重新尝试',isMock?'examStart':'record','btn','refresh'));
}
async function begin(isMock){
 if(session||awaitingStart||submission||!live||!me?.acceptedAt)return;
 if(isMock?(page!=='mockPreview'||!examPaper):page!=='question')return;
 const list=isMock?examPaper:[Q(qId)];
 if(list.length!==(isMock?3:1)||list.some(q=>!q||!canPractise(Q(q.id))||Q(q.id)?.version!==q.version))
  return toast('题目状态有变化，请返回重新选题');
 const qNow=quotaInfo(),needN=isMock?3:1;
 if(qNow&&qNow.remaining<needN){
  return sheet(qNow.remaining<=0?'今日额度已用完':'剩余额度不足',
   `<p>${qNow.remaining<=0?`今日 AI 练习额度已用完（${qNow.used} / ${qNow.limit} 题次），明日 00:00 自动重置。`:`今日剩余额度仅剩 ${qNow.remaining} 题次，不足本次模考（需 3 题次），可先做单题练习。`}</p>`,
   btn('知道了','close'));
 }
 stopSpeech();
 const nonce=++epoch;
 micNote='';
 sheet('正在连接麦克风','<p>如果系统询问录音权限，请点允许。保持本页打开，录音开始后才会计时。</p>',btn('取消','close','outline'));
 awaitingStart=true;
 let limit;
 try{
  // Keep the user gesture for WKWebView and for the Android native adapter.
  const opened=rec.start();
  const deadline=new Promise((_,reject)=>{
   limit=setTimeout(()=>reject(Object.assign(new Error('等待麦克风超时。请检查系统是否允许录音，然后重新尝试。'),{micCode:'timeout'})),45000);
  });
  await Promise.race([opened,deadline]);
  if(!live||!awaitingStart||nonce!==epoch){if(nonce===epoch)rec.cancel();return}
  if(document.hidden)throw Object.assign(new Error('授权期间页面进入了后台。请回到前台，再点一次重新尝试。'),{micCode:'foreground'});
  if(!rec.active())throw Object.assign(new Error('麦克风刚刚断开，请重新尝试。'),{micCode:'input'});
 }catch(err){
  if(!live||!awaitingStart||nonce!==epoch)return;
  awaitingStart=false;
  rec.cancel();
  return micIssue(err,isMock);
 }finally{clearTimeout(limit)}
 awaitingStart=false;closeSheet();
 const run=session={mock:isMock,qs:list.map(q=>q.id),vs:list.map(q=>q.version),i:0,marks:[0],begin:Date.now(),limit:isMock?900:240};
 rec.oninterrupt=cause=>{
  if(session!==run || run.closing)return;
  run.reason=cause||'device';
  if(run.mock)db.autoRead=false;
  void finish(true);
 };
 page='active';render();wakeScreen(run);

}
function discardRun(){
 ++epoch;clearTimeout(timer);stopSpeech();releaseScreen();
 rec.oninterrupt=null;rec.cancel();closeSheet();
 const next=session?.mock?'mock':'question';
 session=null;go(next);
}
function makeId(){
 if(crypto.randomUUID)return crypto.randomUUID();
 const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 return Array.from(b,(v,i)=>([4,6,8,10].includes(i)?'-':'')+v.toString(16).padStart(2,'0')).join('');
}
async function finish(interrupted=false){
 const s=session;
 if(!s||s.closing)return;
 s.closing=true;rec.oninterrupt=null;clearTimeout(timer);stopSpeech();closeSheet();releaseScreen();
 root.querySelectorAll('.inExam button').forEach(x=>x.disabled=true);
 const dock=root.querySelector('.recordDock');
 if(dock)dock.innerHTML='<p class="center">正在整理录音，请保持页面打开…</p>';
 try{
  const id=makeId(),{blob,duration,interrupted:deviceInterrupted}=await rec.finish(id);
  interrupted=interrupted||!!deviceInterrupted;
  if(!live||session!==s)return;
  if(blob.size>45*1024*1024)throw new Error('录音超过 45 MB，无法提交。请尝试缩短本次作答。');
  const seconds=Math.min(s.limit,Math.max(1,Math.ceil(duration)));
  submission={blob,uploading:false,interrupted,reason:s.reason||'device',error:'',progress:0,
    meta:{mode:s.mock?'mock':'single',qs:s.qs,versions:s.vs,marks:s.marks.filter(t=>t<=seconds),duration:seconds,clientId:id}};
  session=null;page='upload';
  if(interrupted)render();else await upload();
 }catch(error){
  if(live&&session===s){
   rec.cancel();session=null;go(s.mock?'mock':'question');
   sheet('录音未提交','<p>'+E(error.message)+'</p>',btn('返回练习','close'));
  }
 }
}
function pending(){
 const s=submission;if(!s)return '';
 const title=s.uploading?'正在交卷':s.error?'上传未确认':'录音意外中断';
 const why={background:'练习页进入了后台，录音已停止。',muted:'麦克风连续 8 秒无法提供声音，录音已停止。',input:'系统结束了这次麦克风输入。',recorder:'设备的录音服务提前停止。',device:'手机停止了本次录音。'};
 const explanation=s.uploading?'请保持页面打开，提交成功后即可回听。':s.error||((why[s.reason]||why.device)+'已录片段尚未提交。请先回听，再决定是否提交。');
 const saved=s.cached?'已在本机加密暂存，最多 24 小时。请用本设备的当前登录恢复。提交成功、丢弃或退出登录后清除。':'此录音暂存在当前页面，关闭或刷新后无法重试。';
 return wrap(`<section class="card studentUpload"><div class="row">${stamp('mic')}<div class="grow"><h2>${title}</h2><span class="meta">${s.meta.mode==='mock'?'模拟考试':'单题练习'} · ${fmt(s.meta.duration)}</span></div></div>
 <p class="txt mt">${E(explanation)}</p>
 ${s.uploading?`<progress class="full mt" id="uploadProgress" aria-label="录音上传进度" max="100"></progress>
 <p id="uploadStatus" class="center blue" role="status">${s.saving?'正在加密暂存录音…':'正在准备上传…'}</p>
 ${btn('停止等待','pauseUpload','quiet full mt8','','id="pauseUpload" hidden')}
 ${s.saving?'':'<p class="meta mt">'+saved+'</p>'}`:
 `${replayControls('已录片段')}
 <p class="${s.cached?'meta':'bad small'} mt">${saved}</p>
 ${btn(s.error?'核对并重新提交':'提交已录片段','retry','btn lg full mt','refresh')}
 ${btn('丢弃本机录音','discard','quiet full mt8')}`}</section>`);
}
async function upload(){
 const s=submission;if(!s||s.uploading)return;
 const cache=window.uploadCache;
 s.uploading=true;s.saving=!!cache&&!s.cached;s.progress=0;s.error='';render();
 let result;
 try{
  if(s.saving){
   s.cached=await cache.save(s.blob,s.meta);
   if(!live||submission!==s)return;
   s.saving=false;render();
  }
  result=await window.uploadRecording(s.blob,s.meta,p=>{
   if(submission!==s||!s.uploading||!$('uploadProgress'))return;
   s.progress=Math.min(100,Math.max(0,Math.round(p)));
   $('uploadProgress').value=s.progress;
   $('uploadStatus').textContent=s.progress>=100?'服务器正在确认…':s.progress+'%';
  },(message,waiting)=>{
   if(submission!==s||!s.uploading)return;
   s.waiting=waiting;
   if($('uploadProgress'))$('uploadProgress').removeAttribute('value');
   if($('uploadStatus'))$('uploadStatus').textContent=message;
   if($('pauseUpload'))$('pauseUpload').hidden=!waiting;
  });
  if(!result?.id)throw new Error('还没有收到服务器的确认，请检查网络后重试。');
 if(result.quota&&me)me.quota=result.quota;
 }catch(err){
  if(submission!==s)return;
  if(/额度/.test(err.message||''))window.api('/quota').then(q=>{if(live&&me&&q){me.quota=q}}).catch(()=>{});
  s.error=err.message||'网络暂时不可用，请检查网络后重试。';s.uploading=false;render();return;
 }
 if(s.cached)await cache?.remove(s.cached.id);
 if(!live||submission!==s)return;
 // Deduplicated on the server by clientId. Release local audio immediately after acknowledgement.
 submission=null;s.blob=null;
 if(!R(result.id))db.records.unshift({id:result.id,mode:s.meta.mode,qs:s.meta.qs,versions:s.meta.versions,
  marks:s.meta.marks,duration:s.meta.duration,createdAt:Date.now(),reviews:[]});
 tab=s.meta.mode==='mock'?1:0;reportId=result.id;historyScroll=0;
 go('report');toast('录音已提交，可以回听了');
 await syncReport(true);
}
// Keep a native audio element for decoding and support older media without a
// usable duration (e.g. fragmented MP4 in WebKit and live WebM in Chromium).
function replayControls(label,id){
 const src=id?' src="./api/audio/'+E(encodeURIComponent(id))+'?studio=0"':'';
 return `<audio id="studentAudio" class="full mt"${src} preload="metadata" controls controlslist="nodownload" disableRemotePlayback></audio>
 <div id="replayPanel" class="replayPanel" role="group" aria-label="录音回放" hidden>
  <button type="button" id="replayToggle" aria-label="播放录音">${I('play',19)}</button>
  <div class="grow">
   <div class="spread"><span class="meta">${E(label)}</span>
   <span class="nums"><span id="replayNow">00:00</span> / <span id="replayTotal">--:--</span></span></div>
   <input type="range" id="replaySeek" min="0" value="0" step="0.01" aria-label="回听进度">
  </div>
 </div><p id="audioError" role="status" class="meta bad"></p>`;
}
let audioUrl='',replay=null;
function cleanupAudio(){
 ++seekNumber;resetClip();stopPoll();
 replay?.dispose();replay=null;
 const audio=$('studentAudio');if(audio){audio.pause();audio.removeAttribute('src');audio.load()}
 if(audioUrl)URL.revokeObjectURL(audioUrl);audioUrl='';
}
function configureAudio(){
 if(page!=='report'&&page!=='upload')return;
 const audio=$('studentAudio');if(!audio)return;
 if(page==='report'){bindLines(audio);audio.defaultPlaybackRate=[1,1.5,2][speed];audio.playbackRate=audio.defaultPlaybackRate}
 if(page==='upload'&&submission){
  audioUrl=URL.createObjectURL(submission.blob);audio.src=audioUrl;
 }
 replay=bindReplay(audio,page==='upload'?submission?.meta.duration:R(reportId)?.duration);
 audio.addEventListener('error',()=>{
  if(audio!==$('studentAudio')||!$('audioError'))return;
  $('audioError').textContent=page==='upload'?'本机无法回听这段录音。短暂中断可能导致片段不完整，是否提交由你决定。':'暂时无法回听，请检查网络或使用支持此录音格式的浏览器。';
 });
}

function bindReplay(audio,recorded){
 const panel=$('replayPanel'),toggle=$('replayToggle'),bar=$('replaySeek');
 const now=$('replayNow'),total=$('replayTotal');
 if(!panel||!toggle||!bar||!now||!total)return null;
 let dragging=false,preview=null,frame=0,disposed=false,lastState='',lastClock='',lastSpan=0,lastPos=-1;
 const active=()=>!disposed&&audio===$('studentAudio');
 const span=()=>{
  const media=audio.duration,known=Number.isFinite(recorded)&&recorded>0?recorded:0;
  // A few demuxers report just the first fragment as the duration.
  if(Number.isFinite(media)&&media>0&&(!known||Math.abs(media-known)<1.5))return media;
  return known||(Number.isFinite(media)&&media>0?media:0);
 };
 function draw(){
  if(!active())return;
  const length=span(),ended=audio.ended&&preview==null;
  const pos=preview??(ended?length:Math.max(0,audio.currentTime||0));
  const t=length?Math.min(pos,length):pos;
  const state=ended?'refresh':audio.paused?'play':'pause';
  if(state!==lastState){
   lastState=state;toggle.innerHTML=I(state,19);
   toggle.setAttribute('aria-label',ended?'重新播放录音':audio.paused?'播放录音':'暂停录音');
  }
  if(length!==lastSpan&&!dragging){
   lastSpan=length;lastClock='';lastPos=-1;bar.max=String(length);bar.disabled=!length;
   const seconds=recorded===Math.ceil(length)?recorded:Math.round(length);
   total.textContent=length?fmt(Math.max(1,seconds)):'--:--';
  }
  if(t!==lastPos){
   lastPos=t;
   if(!dragging)bar.value=String(t);
   bar.style.setProperty('--played',(length?100*t/length:0)+'%');
  }
  const display=ended?total.textContent:fmt(t);
  if(display!==lastClock){
   lastClock=display;now.textContent=display;
   bar.setAttribute('aria-valuetext',display+' / '+total.textContent);
  }
 }
 // Follow the media clock, never advance a separate timer while buffering.
 function follow(){
  frame=0;if(!active())return;
  draw();
  if(!audio.paused&&!audio.ended&&!audio.error&&window.requestAnimationFrame)
   frame=window.requestAnimationFrame(follow);
 }
 function update(){
  if(!active())return;
  if(frame)window.cancelAnimationFrame(frame);
  follow();
 }
 function seek(t){
  if(!active()||!Number.isFinite(t))return;
  const ticket=++seekNumber;resetClip();
  preview=Math.max(0,Math.min(t,span()));draw();
  const apply=()=>{
   if(!active()||ticket!==seekNumber)return;
   if(preview==null)return;
   const target=preview;preview=null;
   try{audio.currentTime=target}
   catch{toast('这段录音暂时无法定位，请重新播放')}
   draw();syncLines(audio);
  };
  if(audio.readyState>=1)apply();
  else audio.addEventListener('loadedmetadata',apply,{once:true});
 }
 function commit(){
  if(!dragging)return;
  dragging=false;
  if(preview!=null)seek(preview);else draw();
 }
 bar.addEventListener('pointerdown',e=>{
  dragging=true;
  try{bar.setPointerCapture(e.pointerId)}catch{}
 });
 bar.addEventListener('input',()=>{
  if(!dragging)return seek(Number(bar.value));
  preview=Number(bar.value);draw();
 });
 bar.addEventListener('change',commit);
 bar.addEventListener('pointerup',commit);
 bar.addEventListener('lostpointercapture',commit);
 bar.addEventListener('blur',commit);
 bar.addEventListener('pointercancel',()=>{dragging=false;preview=null;draw()});
 bar.addEventListener('keydown',e=>{
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
  e.preventDefault();seek(Number(bar.value)+(['ArrowLeft','ArrowDown'].includes(e.key)?-1:1));
 });
 toggle.addEventListener('click',async()=>{
  if(!active())return;
  if(!audio.paused&&!audio.ended){audio.pause();update();return}
  if(audio.ended)seek(0);
  try{await audio.play();update()}
  catch(e){if(active()&&e.name!=='AbortError')toast('无法播放，请检查网络后重试')}
 });
 const events=['loadedmetadata','durationchange','timeupdate','play','playing','pause','seeking','seeked','ratechange','ended','error'];
 for(const event of events)audio.addEventListener(event,update);
 bar.disabled=!span();draw();
 audio.controls=false;audio.style.display='none';panel.hidden=false;
 return {
  jump(){dragging=false;preview=null;draw()},
  dispose(){disposed=true;if(frame)window.cancelAnimationFrame(frame);
   for(const event of events)audio.removeEventListener(event,update)}
 };
}

let clip=null,clipTimer=0,seekNumber=0;
function resetClip(){
 clearTimeout(clipTimer);clip=null;
}
function syncLines(audio){
 if(!live||page!=='report'||audio!==$('studentAudio'))return;
 const t=audio.currentTime;
 if(clip&&t>=clip.end){
  resetClip();audio.pause();
 }
 root.querySelectorAll('[data-sentence]').forEach(el=>{
  const selected=t>=Number(el.dataset.start)&&t<Number(el.dataset.end);
  const wasSelected=el.classList.contains('isHere');
  el.classList.toggle('isHere',selected);
  el.classList.toggle('isPlaying',selected&&!audio.paused);
  if(selected!==wasSelected){if(selected)el.setAttribute('aria-current','true');else el.removeAttribute('aria-current')}
  if(!wasSelected&&selected&&el.classList.contains('isPlaying')&&el.parentElement.classList.contains('aiTranscript')){
   const box=el.parentElement;
   if(el.offsetTop<box.scrollTop||el.offsetTop+el.offsetHeight>box.scrollTop+box.clientHeight)
    box.scrollTop=Math.max(0,el.offsetTop-box.clientHeight/3);
  }
 });
}
function checkClip(audio){
 clearTimeout(clipTimer);
 if(!clip||audio.paused||audio!==$('studentAudio')||audio.seeking)return;
 syncLines(audio);if(!clip)return;
 const ms=(clip.end-audio.currentTime)*1000/Math.max(.25,audio.playbackRate||1);
 clipTimer=setTimeout(()=>checkClip(audio),Math.max(30,ms));
}
function bindLines(audio){
 for(const event of ['timeupdate','pause','ended'])audio.addEventListener(event,()=>syncLines(audio));
 for(const event of ['playing','seeked','ratechange'])audio.addEventListener(event,()=>{syncLines(audio);checkClip(audio)});
 audio.addEventListener('seeking',()=>{
  if(clip&&(audio.currentTime<clip.start-.05||audio.currentTime>=clip.end))resetClip();
 });
}
function playSentence(i,id,stop){
 const r=R(reportId),el=$('studentAudio'),ai=autoReview(r,r?.qs[i]);
 if(!r||!el||!ai)return;
 const line=sentences(ai,r).find(s=>s.id===id);if(!line)return;
 if(!el.paused&&el.currentTime>=line.start&&el.currentTime<line.end&&
   (stop?clip?.start===line.start:!clip)){el.pause();return}
 return playAt(line.start,stop?line.end:null);
}
async function playAt(time,end=null){
 const el=$('studentAudio');
 if(!el||!Number.isFinite(time)||time<0||time>R(reportId)?.duration)return;
 const token=++seekNumber;resetClip();
 const set=()=>{
  if(el!==$('studentAudio')||token!==seekNumber)return;
  try{
   el.currentTime=time;replay?.jump();
   if(Number.isFinite(end))clip={start:time,end};
   syncLines(el);checkClip(el);
  }catch{toast('当前录音暂时无法定位，请在播放器中回听')}
 };
 if(el.readyState>=1)set();else el.addEventListener('loadedmetadata',set,{once:true});
 try{await el.play();if(token===seekNumber)checkClip(el)}catch{if(token===seekNumber)toast('请点播放器回听，或检查网络后重试')}
}
let pollTimer=0,pollTicket=0;
function stopPoll(){++pollTicket;clearTimeout(pollTimer)}
function waitingForAI(r){return asList(r?.ai).some(working)}
// Never replace the audio player, an open feedback form, or unrelated answers during polling.
 function syncReport(fetchNow=false){
 stopPoll();
 const id=reportId,ticket=pollTicket,valid=()=>live&&page==='report'&&reportId===id&&!document.hidden&&ticket===pollTicket;
 if(!valid()||(!fetchNow&&!waitingForAI(R(id))))return;
 const status=text=>{if($('aiUpdate'))$('aiUpdate').textContent=text};
 let attempts=0;
 async function pull(){
  if(!valid())return;
  if(dlg.open||$('explain')?.open){pollTimer=setTimeout(pull,2000);return}
  let retry=false;
  try{
   const response=await window.api('/records?id='+encodeURIComponent(id)),prev=R(id);
   const fresh=Array.isArray(response)?response.find(row=>row.id===id):response;
   if(!valid()||!prev||fresh?.id!==id||fresh.studentId!==me.id||JSON.stringify(fresh.qs)!==JSON.stringify(prev.qs))return;
   if(!dlg.open&&!$('explain')?.open){
    db.records[db.records.indexOf(prev)]=fresh;
    fresh.qs.forEach((qid,i)=>{
     const snapshot=r=>JSON.stringify([autoReview(r,qid),r.reviews.find(v=>v.qid===qid)]);
     if(snapshot(prev)===snapshot(fresh))return;
     const slot=$('reviewPart'+i);
     if(slot)slot.innerHTML=reportPart(fresh,i);
    });
    const audio=$('studentAudio');if(audio)syncLines(audio);
    status('');
   }else retry=true;
  }catch{
   if(!valid())return;
   status('没能同步点评，正在重试。');retry=true;
  }
  if(!valid()||(!retry&&!waitingForAI(R(id))))return;
  if(++attempts>=40){status('可点右上角更新，或稍后从练习记录查看。');return}
  const waitMs=attempts<=20?1500:Math.min(15000,3000+(attempts-20)*800);
  pollTimer=setTimeout(pull,waitMs);
 }
 if(fetchNow)return pull();
 pollTimer=setTimeout(pull,1500);
}
function learn(){
 const here=page==='report'?'history':page,standalone=!!session||!!submission;
 const nav=mobile=>['home','history','mine'].map((p,i)=>btn(['首页','记录与成长','我的'][i],'go:'+p,p===here?'on':'',mobile?['house','chart','user'][i]:'')).join('');
 const body=({home,history:historyPage,mine,bank,mock,question,lesson:coursePage,basics:coursePage,mockPreview,active,upload:pending,report}[page]||home)();
 const top=['home','history','mine'].includes(page);
 return `<div class="studentApp ${db.big?'big':''} ${top?'primaryPage':'innerPage'}" id="device">${standalone?'':`<header class="globalNav"><div class="wide spread">${brand('go:home')}<nav class="topNav">${nav(false)}</nav><div class="topActions row"><button class="avatarBtn pfp" aria-label="我的" data-a="go:mine">${I('user')}</button></div></div></header>`}${body}${top?`<nav class="botNav">${nav(true)}</nav>`:''}</div>`;
}
function render(keep=false){
 if(!live)return;
 const y=window.scrollY||0;
 stopSpeech();cleanupAudio();
 document.body.className='student';
 document.title='开口练 · 面试练习';
 root.innerHTML=learn();guardHistory();
 if(page==='active')tick();
 configureAudio();
 if(page==='report')syncReport();
 window.scrollTo(0,keep?y:0);
}
function go(p,opts={}){
 closeSheet();if(p!=='mockPreview')examPaper=null;micNote='';page=p;if(opts.q)qId=opts.q;if(opts.from)from=opts.from;
 render();
}
async function showStem(i){
 const r=R(reportId),id=r?.qs[i],v=r?.versions[i];if(!id)return;
 const q=Q(id)?.version===v?Q(id):await window.api('/questions/'+encodeURIComponent(id)+'?version='+encodeURIComponent(v));
 if(!live||page!=='report'||r.id!==reportId)return;
 sheet(q.title,`<p class="meta">${E(q.id)} · ${E(q.cat)} · ${E(kindMeta(q))} · V${E(v)}</p><p class="txt mt8">${E(q.body).replaceAll(' ','<br><br>')}</p>`,btn('回到复盘','close'));
}
async function refresh(initial=false){
 if(loading||session||submission||awaitingStart)return;
 loading=true;
 if(initial)root.innerHTML='<main class="reading center mt"><p role="status" class="muted">正在同步题库和练习记录…</p></main>';
 const at=page,sequence=epoch;
 try{
  const [qs,records,quota,draft]=await Promise.all([window.api('/questions'),window.api('/records'),window.api('/quota').catch(()=>null),initial&&window.uploadCache?.restore()]);
  if(!live||sequence!==epoch||session||submission||awaitingStart||at!==page)return;
  db.qs=qs.filter(q=>q.live);db.records=records.filter(r=>r.studentId===me.id);
  if(quota&&me)me.quota=quota;
  if(draft){
   submission={...draft,uploading:false,progress:0,error:'上次交卷未收到确认。请先回听，再点「核对并重新提交」。服务器已收到的录音不会重复提交。'};
   page='upload';
  }
  render(!initial);
  if(!initial)toast('已更新');
 }catch(err){
  if(!live)return;
  if(!initial)return toast(err.message);
  root.innerHTML=wrap(`<div class="card mt"><h2>暂时无法同步</h2><p class="meta mt8">${E(err.message)}</p>${btn('重新加载','initial','btn mt full')}${btn('退出登录','logout','quiet mt8 full')}</div>`);
 }finally{loading=false}
}


async function action(a,b,c){
 if(!live)return;
 if(a==='close')return closeSheet();
 if(awaitingStart||session?.closing)return;
 if(session&&!['nextPart','show3','exit','giveUp','submitCheck','finish'].includes(a))return;
 if(submission&&!['discard','discardYes','retry','pauseUpload'].includes(a))return;
 if(a.startsWith('edu'))return courseAction(a,b,c);
 switch(a){
  case 'go':
   if(b==='history'){tab=0;historyScroll=0}
   if(page==='report'&&b==='history'){tab=R(reportId)?.mode==='mock'?1:0;historyScroll=0}
   go(b);
   if(b==='history')await updateHistory();
   return;
  case 'initial':return refresh(true);
  case 'refresh':return page==='report'?syncReport(true):refresh();
  case 'policy':return window.policy();
  case 'bindAccount':if(page==='mine'&&me.username===null)return window.bindAccount();return;
  case 'logout':return sheet('退出登录？',(me.username?'下次用用户名和密码登录。':'下次可用原登录码登录，也可以先在「我的」设置用户名和密码。')+'已提交的作答会保留，本机收藏和阅读进度会清空。',btn('取消','close','outline')+btn('退出登录','logoutYes','danger'));
  case 'logoutYes':return window.logout();
  case 'toggle':if(['big','autoRead'].includes(b)){db[b]=!db[b];render(true)}return;
  case 'tab':tab=Number(b);render(true);return;
  case 'source':abilitySource=Number(b);focusAbility=focusPoint=-1;render(true);return;
  case 'ability':focusAbility=Number(b);focusPoint=-1;render(true);return;
  case 'point':focusPoint=Number(b);render(true);return;
  case 'mock':return go('mock');
  case 'change':if(db.qs.length<2)return toast('暂时没有其他题目');db.idx=(db.idx+1)%db.qs.length;render(true);return;
  case 'bank':if(page!=='bank'||b==='0'){term='';if(b==='0')kindFilter=0}cat=Number(b);bankScroll=0;return go('bank');
  case 'kindFilter':kindFilter=Number(b);bankScroll=0;return render(true);
  case 'question':
   if(!canPractise(Q(b)))return toast('这道题已下架，请重新选题');
   if(page==='bank')bankScroll=window.scrollY;
   return go('question',{q:b,from:c||'home'});
  case 'backQuestion':go(from);if(from==='bank')window.scrollTo(0,bankScroll);return;
  case 'star':{
   const idx=db.star.indexOf(qId);if(idx<0)db.star.push(qId);else db.star.splice(idx,1);
   render(true);toast(idx<0?'已加入本次收藏':'已取消收藏');return;
  }
  case 'same':return sheet('同题记录',answers(b).map(recRow).join('')||empty('暂无练习记录'));
  case 'record':return begin(false);
  case 'previewMock':return previewMock();
  case 'examStart':return begin(true);
  case 'openMicSettings':
   if(dlg.open&&micNote&&typeof rec.openMicSettings==='function')rec.openMicSettings();
   return;
  case 'feedbackMic':{
   if(!micNote)return;
   feedback();const field=$('fbText');
   if(field)field.value=micNote+'\n';
   return;
  }
  case 'speak':if(page==='question'&&Q(b))readQuestions([b]);return;
  case 'readAll':if(page==='mockPreview'&&examPaper)readQuestions(examPaper.map(q=>q.id));return;
  case 'show3':if(session)return sheet('本场三题',session.qs.map((id,i)=>`<h3>第 ${i+1} 题 · ${E(Q(id).title)}</h3><p class="txt mt8">${E(Q(id).body)}</p>`).join('<div class="rule"></div>'),btn('返回作答','close'));return;
  case 'nextPart':{
   if(!session?.mock||session.i>=2)return;
   const offset=Math.round(rec.seconds()*100)/100;
   if(offset<=session.marks.at(-1)+0.3)return toast('请确认本题已经作答');
   if(offset>=session.limit)return finish();
   session.i++;session.marks.push(offset);return render();
  }
  case 'exit':return sheet('退出本次练习？','退出后，本次录音将丢弃，不会上传。计时仍在继续。',btn('继续作答','close','outline')+btn('退出并丢弃','giveUp','danger'));
  case 'giveUp':return discardRun();
  case 'submitCheck':
   if(!session)return;
   if(!session.mock)return finish();
   return sheet('确认交卷？',session.i<2?'还有题目未标记，交卷将上传已录部分。':'交卷后会停止并上传本场录音。',btn('继续作答','close','outline')+btn('确认交卷','finish'));
  case 'finish':return finish();
  case 'retry':return upload();
  case 'pauseUpload':
   if(submission?.uploading&&submission.waiting)window.cancelUpload?.();
   return;
  case 'discard':
   if(submission?.uploading)return;
   return sheet('丢弃本机录音？','丢弃后无法重试。若网络中断，请到练习记录里核对服务器是否已收到录音。',btn('保留','close','outline')+btn('确认丢弃','discardYes','danger'));
  case 'discardYes':{
   const s=submission;if(!s||s.uploading)return;
   s.uploading=true;
   if(s.cached)await window.uploadCache?.remove(s.cached.id);
   if(!live||submission!==s)return;
   submission=null;go('history');return updateHistory();
  }
  case 'report':
   if(!R(b))return toast('没有找到这份记录，请刷新');
   historyScroll=page==='history'?window.scrollY:0;
   reportId=b;go('report');return;
  case 'backReport':
   if(tab!==2)tab=R(reportId)?.mode==='mock'?1:0;
   go('history');window.scrollTo(0,historyScroll);return updateHistory();
  case 'quote':case 'line':return playSentence(+b,+c,a==='quote');
  case 'rewrite':return chooseDraft(+b,+c);
  case 'why':return changeReason(+b,c);
  case 'aiFlag':return feedback(+b,true);
  case 'jumpPart':case 'seek':
   $('reviewPart'+b)?.scrollIntoView({block:'start'});
   if(a==='seek')return playAt(R(reportId)?.marks?.[+b]);return;
  case 'mark':return playAt(Number(b));
  case 'speed':{
   const player=$('studentAudio'),rates=$('rates'),k=Number(b);
   if(!player||!rates||![0,1,2].includes(k))return;
   try{player.playbackRate=[1,1.5,2][k];speed=k;rates.innerHTML=tabs(['1×','1.5×','2×'],speed,'speed','switcher')}
   catch{toast('当前播放器暂不支持倍速')}
   return;
  }
  case 'stem':return showStem(Number(b));
  case 'feedback':return feedback();
  case 'flag':return feedback(Number(b));
  case 'sendFeedback':return postFeedback();
  case 'feedbackList':return feedbackList();
 }
}
let historyJob=0;
async function updateHistory(){
 const request=++historyJob;
 try{
  const rows=await window.api('/records');
  if(live&&page==='history'&&request===historyJob&&!session&&!dlg.open){db.records=rows.filter(r=>r.studentId===me.id);render(true)}
 }catch(e){if(live&&page==='history')toast('未能更新记录，'+e.message)}
}
function guardHistory(){
 if(page==='home'||window.history.state?.kklPractice)return;
 try{window.history.pushState({kklPractice:true},'')}catch{}
}
function onBack(){
 if(!live)return;
 if($('explain')?.open){$('explain').close();guardHistory();return}
 if(dlg.open){closeSheet();guardHistory();return}
 if(session){guardHistory();return action('exit')}
 if(submission){guardHistory();if(!submission.uploading)action('discard');else toast('正在上传，请稍候');return}
 if(page==='mockPreview')return go('mock');
 if(page==='question')return action('backQuestion');
 if(page==='report')return action('backReport');
 if(page==='lesson')return go('basics');
 if(page!=='home')go('home');
}
function events(){
 setupSheet();
 document.addEventListener('click',async e=>{
  if(!live)return;
  const el=e.target.closest?.('[data-a]');
  if(!el||el.disabled||el.hidden||(!root.contains(el)&&!dlg.contains(el)))return;
  e.preventDefault();
  try{await action(...el.dataset.a.split(':'))}catch(err){if(live)toast(err.message||'操作未完成，请重试')}
 });
 document.addEventListener('input',e=>{
  if(live&&e.target.id==='qSearch'&&$('questions')){term=e.target.value;$('questions').innerHTML=rows()}
 });
 window.addEventListener('popstate',onBack);
 window.addEventListener('beforeunload',e=>{
  if(live&&(session||submission)){e.preventDefault();e.returnValue=''}
 });
 document.addEventListener('visibilitychange',()=>{
  if(!live)return;
  if(document.hidden){
   stopPoll();stopSpeech();$('studentAudio')?.pause();
   if(session&&!session.closing){session.reason='background';void finish(true);}
  }else if(page==='history')void updateHistory();else if(page==='report')void syncReport(true);
 });
 window.addEventListener('pagehide',stopStudent);
 
}
function stopStudent(){
 if(!live)return;
 live=false;++epoch;++historyJob;
 clearTimeout(timer);clearTimeout(toastTimer);rec.cancel();releaseScreen();stopSpeech();cleanupAudio();closeSheet();
 if(submission){window.cancelUpload?.();submission.blob=null}
 micNote='';examPaper=null;submission=session=me=feedbackTarget=null;db={qs:[],records:[]};root.replaceChildren();
}
window.stopStudent=stopStudent;
window.startStudent=async user=>{
 if(live||user?.role!=='student'||!user.acceptedAt)return;
 root=$('root');dlg=$('sheet');live=true;me=user;
 events();await refresh(true);
};
})();

