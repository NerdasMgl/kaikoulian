import AppKit
import WebKit
import Foundation
let bundle = URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
let out = URL(fileURLWithPath:CommandLine.arguments[2],isDirectory:true)

// The shelf test uses the same server, asset root, MIME policy and WK script as iPhone.
enum OnDeviceSpeechError: Error {
 case notExercised
 var status:Int { 503 }
}
enum OnDeviceSpeech {
 static func transcribe(_ data:Data,contentType:String) async throws ->Data { throw OnDeviceSpeechError.notExercised }
}
let site=bundle.appendingPathComponent("slipcase",isDirectory:true)
let server=LocalWebServer(root:site) {_,_,_,_,done in done(503,"application/json",Data("{}".utf8)) }
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
let cfg=WKWebViewConfiguration()
cfg.websiteDataStore = .nonPersistent()
cfg.preferences.setValue(true,forKey:"allowFileAccessFromFileURLs")
class Bridge:NSObject, WKScriptMessageHandler {
 var orientations:[Bool]=[]
 var openedSettings=0
 var railEvents:[String]=[]
 func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage) {
  if message.name=="orientation",let b=message.body as? Bool{orientations.append(b)}
  if message.name=="railHaptic",let phase=message.body as? String { railEvents.append(phase) }
  if message.name=="settings" {openedSettings += 1}
 }
}
let bridge=Bridge()
for k in ["orientation","settings","shareFile","railHaptic"] {cfg.userContentController.add(bridge,name:k)}
// Prevent any external resource from loading; only local packaged assets are allowed.
let rules="""
[{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},{"trigger":{"url-filter":"^http://127[.]0[.]0[.]1:49682/"},"action":{"type":"ignore-previous-rules"}}]
"""
let nativeLayout=try String(contentsOf:bundle.appendingPathComponent("DeviceLayout.js"),encoding:.utf8)
cfg.userContentController.addUserScript(WKUserScript(source:nativeLayout.replacingOccurrences(of:"__SESSION__",with:"isolated-ui-qa"),injectionTime:.atDocumentStart,forMainFrameOnly:true))
let w=NSWindow(contentRect:NSRect(x:3,y:3,width:440,height:860),styleMask:[.borderless],backing:.buffered,defer:false)
let web=WKWebView(frame:NSRect(x:0,y:0,width:440,height:860),configuration:cfg)
w.contentView=web;w.orderFrontRegardless()
@MainActor class Smoke:NSObject, WKNavigationDelegate {
 var started=false
 func webView(_ view:WKWebView,didFinish navigation:WKNavigation!) {
  if started{return};started=true;Task{@MainActor in
   do{try await run(view);print("PASS: Swift motionEnded expression → org/research/housing-policy → 25 independent book spines → airborne upper / lower spread 009 → landing, held spread and steady camera approach → no post-contact page flip → exam + orientation → same question; centered spread, right rail, saved page, complete question text, numbered lists, conversations, tables and lower-page attribution on WebKit.");exit(0)}
   catch{print("FAILED:",error as NSError); print((try? await view.evaluateJavaScript("JSON.stringify([_trail,_errors,history.state,window.shelfLibrary.current()?.topic?.id])")) ?? "");exit(1)}
  }
 }
 func js(_ view:WKWebView,_ s:String)async throws{
  let pre="""
  const $=s=>document.querySelector(s), check=async(f)=>{for(let i=0;i<160;i++){if(f())return;await new Promise(r=>setTimeout(r,75));}throw Error("timeout: "+f.toString());};
  const ensure=(cond,msg)=>{if(!cond)throw Error(msg);};
  const fit=e=> {const r=e.getBoundingClientRect(); return Math.abs(r.width-innerWidth)<2 && Math.abs(r.height-innerHeight)<2 && Math.abs(r.left)<2 && Math.abs(r.top)<2;};
  """
  try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void,Error>) in
    view.callAsyncJavaScript(pre+s,arguments:[:],in:nil,in:.page) { result in
      switch result { case .success: continuation.resume(); case .failure(let e): continuation.resume(throwing:e) }
    }
  }
 }
 func run(_ v:WKWebView)async throws{
  try await js(v,"""
    window._errors=[];window._trail=[];
    const trail=(code)=>{const app=$('#book-app');_trail.push([code,app.dataset.screen,app.dataset.opening||'',app.dataset.takePhase||'',location.hash,document.hidden,[$('#book-app').clientWidth,$('#book-app').clientHeight,$('#book-cover').clientWidth,$('#shelf-art').clientWidth]]);if(_trail.length>80)_trail.shift()};
    window.trace=trail;
    new MutationObserver(()=>trail('data')).observe($('#book-app'),{attributes:true});addEventListener('popstate',()=>trail('pop'));
    addEventListener('hashchange',e=>trail('hash '+e.newURL));
    const observe=new ResizeObserver(()=>trail('resize')); observe.observe($('#book-app'));
    const warn=console.warn;console.warn=(...s)=>{_errors.push(s.map(String));warn.apply(console,s)};
    addEventListener('error',e=>window._errors.push(e.message));await check(()=>document.querySelectorAll('button[data-topic]').length===25);
    const labels=[...document.querySelectorAll('.shelf-title,.shelf-spine-title,.shelf-category-title,.shelf-control-label')];
    ensure(labels.length===33,'expected 25 spines, 4 category plates, header and 3 controls: '+labels.length);
    await document.fonts.ready;
    const ink=labels.map(el=>el.textContent.trim()).join('');
    const face=await document.fonts.load('600 18px "KKL Shelf Print"',ink);
    ensure(face.length===1 && face[0].status==='loaded','local serif face not loaded');
    ensure(labels.every(el=>el.textContent.trim().length && el.getBoundingClientRect().width && getComputedStyle(el).fontFamily.includes('KKL Shelf Print')),'a shelf label has no real text or local printed font');
    const res=await fetch('art/shelf-font/labels.woff');
    ensure(res.ok && res.headers.get('content-type')==='font/woff','native font MIME response');
    ensure(new TextDecoder().decode((await res.arrayBuffer()).slice(0,4))==='wOFF','invalid bundled font');
    ensure(fit($('#phone'))&&fit($('#book-app')),'duplicate native safe area or frame');
    ensure(document.querySelectorAll('#open-services,#service-settings').length===1,'duplicate service buttons');
    ensure(!$('.status-rail').getClientRects().length && !$('.home-rail').getClientRects().length, 'duplicate simulated bars');
    $('#open-services').click();
    // Control only the first random ticket to exercise a long flip to a real,
    // single-home exam question with an immersive reading asset.
    const ids = [...new Set(ginkgoCatalog.flatMap(c=>c.topics.flatMap(t=>t.questions.map(q=>q.id))))];
    const ticket=ids.indexOf('housing-policy');
    ensure(ticket>=0,'known exam missing');
    const choose=Math.random;
    Math.random=()=>{Math.random=choose;return (ticket+.5)/ids.length};
    window.drawTest={frames:[],rockMax:0,independent:0,stopped:false};
    const data=window.drawTest, note=()=>{
      const phase=$('#book-app').dataset.drawPhase;
      if(phase){
        const L=$('#book-cover .page-left').getBoundingClientRect(), R=$('#book-cover .page-right').getBoundingClientRect();
        if(phase==='shake'){
          const books=[...document.querySelectorAll('[data-rock-topic]')];
          data.rockMax=Math.max(data.rockMax,books.length);
          data.independent=Math.max(data.independent,new Set(books.map(el=>getComputedStyle(el).transform)).size);
        }
        const q=$('#q-body > p');
        if(phase==='descend' && !data.sheet)data.sheet=q;
        data.frames.push({phase,ts:performance.now(),folio:$('#folio-int').textContent,
          yL:L.top+L.height/2,yR:R.top+R.height/2,wL:L.width,wR:R.width,midY:(L.top+L.bottom+R.top+R.bottom)/4,
          open:$('#book-cover').dataset.open==='true',same:q===data.sheet,
          canvas:getComputedStyle($('#flip-canvas')).visibility==='visible'});
      }
      if(!data.stopped)requestAnimationFrame(note);
    };requestAnimationFrame(note);
    """)
  // Execute the exact source supplied to WKWebView by UIKit's motionEnded delegate.
  let shake=#"document.querySelector('#book-app[data-screen="shelf"]:not([inert]) #shelf-screen:not([inert]):not([hidden]) #draw-book:not(:disabled)')?.click()"#
  try await js(v,shake)
  try await js(v,"""
    const target=history.state?.drawTarget;
    ensure(target==='org/research/housing-policy','ticket '+target);
    ensure($('#draw-book').disabled && $('#book-app').getAttribute('aria-busy')==='true','draw did not lock input');
    """)
  try await js(v,shake)
  try await js(v,"""
    await check(()=>!$('#book-app').hasAttribute('aria-busy') && $('#book-app').dataset.screen==='reader' && !$('#draw-book').disabled);
    drawTest.stopped=true;
    ensure(drawTest.rockMax===25 && drawTest.independent>10,'rocking book distribution '+drawTest.rockMax+'/'+drawTest.independent);
    const frames=drawTest.frames;
    const phases=[...new Set(frames.map(f=>f.phase))].filter(x=>x!=='ready').join(' ');
    ensure(phases==='shake release unfold descend land hold approach','sequence '+phases);
    const pass=phase=>frames.filter(f=>f.phase===phase);
    const fall=pass('descend'), land=pass('land'), hold=pass('hold'), push=pass('approach');
    ensure(land[0].midY>fall[0].midY+10 && land[0].ts-fall[0].ts>150,'landed before opening');
    ensure(push[0].ts-hold[0].ts>320 && push.at(-1).ts-push[0].ts>950 && push.at(-1).wR>hold[0].wR+28 && push.at(-1).midY<hold[0].midY-70,'rest / camera approach values '+JSON.stringify([push[0].ts-hold[0].ts,push.at(-1).ts-push[0].ts,push.at(-1).wR,hold[0].wR,frames.length,phases]));
    ensure([...fall,...land,...hold,...push].every(f=>f.folio==='009'&&f.same&&f.open&&!f.canvas&&Math.min(f.wL,f.wR)>16&&f.yL<f.yR),'not the same fully open spread from midair to reader');
    ensure(drawTest.sheet===$('#q-body > p') && window.shelfLibrary.current().question.paragraphs[0]===drawTest.sheet.textContent, 'question switched before reader');
    ensure($('#folio-int').textContent==='009' && window.shelfLibrary.current().question.id==='housing-policy' && location.hash==='#org/research/housing-policy','wrong question at the end');
    ensure(!$('.sd-air') && !$('#reader-screen').inert,'motion overlay left behind');
    $('#answer-btn').click();await check(()=>!$('#exam-room').hidden);
    $('#exam-room [data-act=type]')?.click();$('#exam-room [data-act=sit]')?.click();
    """)
  try await js(v,shake)
  try await js(v,"await check(()=>$('#phone').classList.contains('er-landscape'));ensure(window.shelfLibrary.current().question.id==='housing-policy','shake interrupted exam');")
  w.setContentSize(NSSize(width:860,height:390))
  try await js(v,"await check(()=>innerWidth===860);ensure(fit($('#phone'))&&fit($('#exam-room')),'landscape frame');$('#exam-room [data-act=exit]').click();$('#exam-room [data-act=quit]').click();await check(()=>$('#exam-room').hidden&&!$('#book-app').inert);")
  w.setContentSize(NSSize(width:440,height:860))
  try await js(v,"await check(()=>innerHeight===860);ensure($('#book-app').dataset.screen==='reader' && $('#folio-int').textContent==='009' && location.hash==='#org/research/housing-policy' && fit($('#book-app')),'question lost on return');document.getElementById('page-surface').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));await check(()=>$('#folio-int').textContent==='010');$('#back-shelf').click();await check(()=>$('#book-app').dataset.screen==='shelf'&&!$('#draw-book').disabled);")
  try await js(v,"""
    const btn=$('[data-topic=social]');
    trace('test tap');btn.click();trace('tapped');await check(()=>$('#book-app').dataset.takePhase==='open');
    const firstCover=$('.sd-upper-leaf').getAnimations()[0].effect.getTiming().duration;
    await check(()=>!$('#book-app').hasAttribute('aria-busy'));
    ensure($('#folio-int').textContent==='001' && firstCover===800,'first page or cover');
    const slider=$('#page-slider'),rail=slider.closest('.turn-nav');
    const cover=$('#book-cover').getBoundingClientRect(), stage=$('.book-stage').getBoundingClientRect(), ticks=$('.rail-current').getBoundingClientRect();
    ensure(ticks.right>cover.left+cover.width*.93 && Math.abs((cover.left-stage.left)-(stage.right-cover.right))<3 && !$('#bookmark'),'reader geometry');
    slider.value=100;slider.dispatchEvent(new Event('input',{bubbles:true}));slider.dispatchEvent(new Event('change',{bubbles:true}));
    await check(()=>$('#folio-int').textContent==='100' && !$('#flip-canvas').style.visibility.includes('visible'));
    const hash=location.hash;
    $('#back-shelf').click();await check(()=>!location.hash||location.hash==='#shelf');
    trace('test tap');btn.click();trace('tapped');await check(()=>$('#book-app').dataset.takePhase==='open');
    ensure($('.sd-upper-leaf').getAnimations()[0].effect.getTiming().duration===firstCover,'cover changed duration');
    ensure($('#folio-int').textContent==='100' && $('#flip-canvas').style.visibility!=='visible','wrong page underneath opening cover');
    await check(()=>!$('#book-app').hasAttribute('aria-busy'));
    ensure($('#folio-int').textContent==='100'&&location.hash===hash,'failed to restore #100');
    """)
  // Check the reported pages, the longest stem and both printable tables at two reading sizes.
  for size in [NSSize(width:390,height:750), NSSize(width:440,height:860)] {
    w.setContentSize(size)
    try await js(v,"await check(()=>innerWidth===\(Int(size.width)) && innerHeight===\(Int(size.height)));")
    for id in ["xj0944","xj0837","xj0761","xj0924","xj0974","xj0039","xj0741","tax-trade-in","xj0437"] {
      try await js(v,"""
        const id='\(id)';
        const all=ginkgoCatalog.flatMap(c=>c.topics.flatMap(t=>t.questions.filter(q=>q.id===id).map(q=>({c,t,q}))));
        const {c,t,q}=all[0]; location.hash='#'+[c.id,t.id,q.id].join('/');
        await check(()=>window.shelfLibrary.current()?.question.id===id);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const read=$('#page-reading').getBoundingClientRect(), action=$('#answer-btn').getBoundingClientRect(), body=$('#q-body');
        const upper=$('.page-left').getBoundingClientRect(), source=$('#page-running').getBoundingClientRect();
        ensure(!$('#reader-screen .shelf-leaf') && source.top>=read.bottom-1 && source.bottom<=action.top+1.25,'source footer position '+id+' '+JSON.stringify([source.top,read.bottom,source.bottom,action.top]));
        if(id==='xj0944')ensure(body.querySelectorAll('li').length===6 && body.lastElementChild.textContent.startsWith('作为小区'),'rain list');
        if(id==='xj0837')ensure(body.querySelectorAll('li').length===2,'two subquestions');
        if(id==='xj0761')ensure(body.querySelectorAll('p').length>=5,'dialogue paragraphs');
        if(id==='xj0039')ensure($('#q-title').hidden,'repeated excerpt headline');
        if(id==='xj0924')ensure(body.querySelectorAll('ol').length===2,'separate lists');
        ensure(Array.from(body.children).every(e=>getComputedStyle(e).fontFamily.includes('PingFang SC')),'font must be sans on every paragraph '+id);
        const last=document.createRange(); last.selectNodeContents(body.lastElementChild);
        const line=Array.from(last.getClientRects()).at(-1);
        ensure(line.bottom<=read.bottom+1.2 && line.bottom<=action.top && body.textContent===q.paragraphs.join(''),'last line or missing text '+id+' '+JSON.stringify([line.bottom,read.bottom,action.top]));
        if (q.material?.rows?.length) {
          ensure($('#q-material').open,'material must be shown '+id);
          const last=$('#material-inner').lastElementChild.getBoundingClientRect();
          ensure(last.bottom<=upper.bottom+1 && $('#q-material').querySelectorAll('tbody tr').length===q.material.rows.length,'material fit '+id+' '+[last.bottom,upper.bottom]);
        }
        """)
      if size.width==390 && ["xj0944","xj0761","tax-trade-in"].contains(id) {
        let opts=WKSnapshotConfiguration()
        opts.snapshotWidth=NSNumber(value:780)
        let image=try await v.takeSnapshot(configuration:opts)
        if let data=image.tiffRepresentation, let rep=NSBitmapImageRep(data:data), let png=rep.representation(using:.png,properties:[:]) {
          try png.write(to:out.appendingPathComponent(id+".png"))
        }
      }
    }
  }
  try await js(v,"for(const phase of ['begin','change','end'])window.kaikoulianIOS.railHaptic(phase);")
  try await Task.sleep(nanoseconds:150_000_000)
  if Array(bridge.railEvents.suffix(3)) != ["begin","change","end"] { throw NSError(domain:"Haptics bridge",code:4) }
  if bridge.openedSettings != 1 || !bridge.orientations.contains(true) || bridge.orientations.last != false {throw NSError(domain:"Bridge",code:3)}
 }
}
let runner=MainActor.assumeIsolated{Smoke()}
web.navigationDelegate=runner
WKContentRuleListStore.default().compileContentRuleList(forIdentifier:"KKLOfflineShell",encodedContentRuleList:rules){ list,error in
 guard let list else { print("offline content rules unavailable:",String(describing:error)); exit(1) }
 cfg.userContentController.add(list)
 do { try server.start { result in
 switch result { case .success(let url): web.load(URLRequest(url:url)); case .failure(let error): print(error);exit(1) }
}} catch {print(error);exit(1)}
}
DispatchQueue.main.asyncAfter(deadline:.now()+70){print("native QA timeout");exit(1)}
application.run()
