import AppKit
import WebKit
import Foundation

let base=CommandLine.arguments[1],out=URL(fileURLWithPath:CommandLine.arguments[2],isDirectory:true)
let layout=try String(contentsOfFile:FileManager.default.currentDirectoryPath+"/ios/Kaikoulian/DeviceLayout.js",encoding:.utf8)
let application=NSApplication.shared
application.setActivationPolicy(.accessory)
final class Message:NSObject,WKScriptMessageHandler {
 var haptics:[String]=[]
 func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage){if message.name=="railHaptic"{haptics.append(message.body as! String)}}
}
let receiver=Message(),cfg=WKWebViewConfiguration()
for key in ["railHaptic","orientation","shareFile","settings"]{cfg.userContentController.add(receiver,name:key)}
cfg.websiteDataStore = WKWebsiteDataStore.nonPersistent()
cfg.userContentController.addUserScript(WKUserScript(source:layout,injectionTime:.atDocumentStart,forMainFrameOnly:true))
let w=NSWindow(contentRect:NSRect(x:10,y:10,width:440,height:860),styleMask:[.borderless],backing:.buffered,defer:false)
let web=WKWebView(frame:NSRect(x:0,y:0,width:440,height:860),configuration:cfg)
w.contentView=web;w.orderBack(nil)
@MainActor final class Smoke:NSObject,WKNavigationDelegate{
 var started=false,index=0
 func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){if started{return};started=true;Task{@MainActor in do{try await self.run();exit(0)}catch{print("FAIL:",error);exit(1)}}}
 func js(_ script:String)async throws->Any?{
  return try await withCheckedThrowingContinuation{c in web.callAsyncJavaScript(script,arguments:[:],in:nil,in:.page){r in c.resume(with:r)}}
 }
 func send(_ type:NSEvent.EventType,_ x:Double,_ y:Double)async throws{
  index+=1
  let p=NSPoint(x:x,y:860-y)
  let e=NSEvent.mouseEvent(with:type,location:p,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:w.windowNumber,context:nil,eventNumber:index,clickCount:1,pressure:0.6)!
  w.sendEvent(e)
  try await Task.sleep(nanoseconds:18_000_000)
 }
 func snap(_ name:String)async throws{
  let conf=WKSnapshotConfiguration();conf.snapshotWidth=880
  let image=try await web.takeSnapshot(configuration:conf)
  let data=NSBitmapImageRep(data:image.tiffRepresentation!)!.representation(using:.png,properties:[:])!
  try data.write(to:out.appendingPathComponent("wk-"+name+".png"))
 }
 func run()async throws{
  _=try await js("""
    const $=s=>document.querySelector(s);
    window.curlTest={events:[],errors:[]};
    for(const k of ['pointerdown','pointermove','pointerup'])addEventListener(k,e=>{curlTest.events.push([e.type,e.pointerType,e.clientX,e.clientY,e.isTrusted]);},{capture:true});
    addEventListener('error', e=>curlTest.errors.push(e.message));
    window.until=async f=>{for(let i=0;i<120;i++){if(f())return;await new Promise(r=>setTimeout(r,24));}throw Error('Timeout: '+f)};
    window.readyPage=n=>until(()=>+document.querySelector('#folio-int').textContent===n && +document.querySelector('#page-slider').value===n && getComputedStyle(document.querySelector('#flip-canvas')).visibility==='hidden');
    await readyPage(2);await document.fonts.ready;
    """)
  let r=try await js("const r=document.getElementById('page-surface').getBoundingClientRect();return [r.x,r.y,r.width,r.height]") as! [Double]
  func drag(_ name:String,_ fx:Double,_ fxEnd:Double,_ fy:Double,_ fyEnd:Double,_ n:Int,_ snapshots:Bool)async throws{
    let x=r[0]+r[2]*fx,y=r[1]+r[3]*fy
    try await send(.leftMouseDown,x,y)
    for i in 1...12{let t=Double(i)/12;try await send(.leftMouseDragged,x+t*(fxEnd-fx)*r[2],y+t*(fyEnd-fy)*r[3]);if snapshots && [4,8,11].contains(i){if name=="left" && i==4{let state=try await js("const c=document.querySelector('#flip-canvas'),s=document.querySelector('#page-surface');return [c.style.visibility,s.dataset.flipUnder||null,document.querySelector('#folio-int').textContent,curlTest.events.length]");print("WK cold draw",state ?? "")};try await snap(name+String(i))}}
    let state=try await js("return [document.querySelector('#flip-canvas').style.visibility,JSON.stringify(curlTest.events.slice(-3))]") as! [String]
    if name=="left"{let renderer=try await js("const c=document.querySelector('#flip-canvas');const gl=c.getContext('webgl');return [!!gl, c.nextElementSibling?.tagName||null,gl?.getError()??null,!!c.getContext('2d')]");print("WK compositor",renderer ?? "")};guard state.first=="visible" else{throw NSError(domain:"\(name) absent curl \(state)",code:1)}
    try await send(.leftMouseUp,r[0]+r[2]*fxEnd,r[1]+r[3]*fyEnd);_=try await js("await readyPage(\(n))")
  }
  try await drag("left",0.042,0.21,0.95,0.50,3,true)
  try await drag("right",0.95,0.83,0.075,0.55,2,true)
  try await drag("center",0.52,0.49,0.76,0.29,3,false)
  let rail=try await js("const r=document.querySelector('.rail-track').getBoundingClientRect();return [r.x+r.width/2,r.top,r.height]") as! [Double]
  let rx=rail[0],ry=rail[1],rh=rail[2]
  try await send(.leftMouseDown,rx,ry+rh*0.04)
  for i in 1...15{try await send(.leftMouseDragged,rx,ry+rh*(0.04+0.80*Double(i)/15));if i==6{try await snap("rail")}}
  for i in 1...9{try await send(.leftMouseDragged,rx,ry+rh*(0.84-0.52*Double(i)/9))}
  try await send(.leftMouseUp,rx,ry+rh*0.32);_=try await js("await readyPage(17)")
  let result=try await js("return JSON.stringify([curlTest.errors,curlTest.events.length,location.hash])")
  print("WKWebView trusted NSEvent forward/back center, rail both ways: \(String(describing:result))")
 }
}
let run=MainActor.assumeIsolated{Smoke()};web.navigationDelegate=run
web.load(URLRequest(url:URL(string:base+"#org/events/childrens-day")!))
DispatchQueue.main.asyncAfter(deadline:.now()+45){print("WK timeout");exit(1)}
application.run()
