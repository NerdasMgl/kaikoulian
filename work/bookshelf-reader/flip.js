/* Two upright leaves meet at a horizontal spine. Each moving leaf carries ink on both faces. */
window.createBookFlip = function createBookFlip({surface, canvas, getPage, onChange, onSettle}) {
  const ink = '#263d23';
  const context = window.createPaperCurlRenderer(canvas);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (x, low=0, high=1) => Math.max(low, Math.min(high, x));
  const ease = p => p * p * (3 - 2 * p);
  const half = side => surface.querySelector('[data-flip-side="'+side+'"]');
  const cache = new Map();
  let scheduledWarmup=false, drewPaper=false;
  let index = 0, frame = 0, active = null, fan = null, pointer = null, destroyed = false;
  let pendingReveal = null, typeCase = null;
  let W = 0, H = 0, dpr = 1, paper = null, bindingImage = null;
  let loadingPaper = false;
  let swallowClick = false;
  const bleedX = .12;
  Object.assign(canvas.style,{pointerEvents:'none',top:'0',left:(-bleedX*100)+'%',right:'auto',height:'100%',width:((1+2*bleedX)*100)+'%'});
  surface.style.webkitUserSelect = 'none';
  surface.style.userSelect = 'none';
  canvas.setAttribute('aria-hidden','true');
  const style = document.createElement('style');
  style.textContent = '[data-flip-under="left"] [data-flip-side="left"] > *,[data-flip-under="right"] [data-flip-side="right"] > * { opacity:0!important; }';
  surface.append(style);

  function material() {
    if (loadingPaper) return;
    const css = getComputedStyle(surface).getPropertyValue('--book-binding').trim();
    const found = css.match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*))\s*\)$/);
    const url = found && (found[1] || found[2] || found[3]);
    if (!url) return;
    loadingPaper = true;
    const image = new Image();
    image.onload = () => {
      if (destroyed) return;
      bindingImage = image;
      paper = null;
      cache.clear();
    };
    image.src = url;
  }
  function resize() {
    const w = Math.max(1,surface.clientWidth), h = Math.max(1,surface.clientHeight);
    const ratio = clamp(window.devicePixelRatio || 1,1,3);
    if (W===w && H===h && ratio===dpr) return;
    W=w; H=h; dpr=ratio;
    canvas.width=Math.round(W*(1+2*bleedX)*dpr); canvas.height=Math.round(H*dpr);
    paper=null;cache.clear();material();
    if (W>1 && H>1 && !scheduledWarmup && !drewPaper && !motion.matches && context) {
      scheduledWarmup=true;
      // Let WebKit compile the curved-paper and shadow passes during quiet
      // time. The first contact should be spent following the fingertip.
      const warm=()=>{
        scheduledWarmup=false;
        if (destroyed || drewPaper || active || fan || pointer || !surface.clientWidth || document.hidden) return;
        const blank=document.createElement('canvas');
        blank.width=blank.height=1;
        const sheet={front:stock('right'),back:stock('left'),stationary:blank,corner:.1,dir:1,p:.42};
        context.draw([sheet],W,H,bleedX);
        context.clear();
        drewPaper=true;
      };
      if (window.requestIdleCallback) window.requestIdleCallback(warm,{timeout:250});
      else setTimeout(warm,32);
    }
  }
  function bitmap(ratio=dpr) {
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(W*ratio));c.height=Math.max(1,Math.round(H/2*ratio));
    return c;
  }
  function cacheTexture(key, texture) {
    // Each side can own separate ink and paper layers. Bound their backing
    // pixels when many pages pass through a three-density phone display.
    const limit = Math.max(4, Math.min(22, Math.floor(12_000_000 / (W*H*dpr*dpr))));
    cache.set(key, texture);
    if (cache.size > limit) cache.delete(cache.keys().next().value);
  }
  function stock(side) {
    if (paper?.[side]) return paper[side];
    material();
    const sheet = bitmap(), g = sheet.getContext('2d');
    g.fillStyle = side === 'left' ? '#f4e4cb' : '#f8ead5';
    g.fillRect(0, 0, sheet.width, sheet.height);
    if (bindingImage) {
      // Both faces come from the photographed open book. Sample the exposed
      // paper only: the stacked fore-edges and the cloth stay on the desk.
      const {naturalWidth: width, naturalHeight: height} = bindingImage;
      const upper = side === 'left';
      const top = upper ? .059 : .499;
      const bottom = upper ? .493 : .943;
      g.drawImage(bindingImage, .053 * width, top * height, .915 * width, (bottom - top) * height,
        0, 0, sheet.width, sheet.height);
    }
    paper ??= {};
    paper[side] = sheet;
    return sheet;
  }
  function drawBox(g,el,box,style,ox,oy) {
    const x=(box.left-ox.left)*oy.x, y=(box.top-ox.top)*oy.y;
    const w=box.width*oy.x,h=box.height*oy.y;
    if (!w || !h) return;
    if(el.tagName==='BUTTON'){
      const radius=Math.min(h/2,parseFloat(style.borderTopLeftRadius)||3);
      g.beginPath();
      if(g.roundRect)g.roundRect(x,y,w,h,radius);else g.rect(x,y,w,h);
      g.fillStyle=style.backgroundColor;g.fill();
      if (el.matches('#answer-btn,.answer-replica')) {
        const light=g.createLinearGradient(x,y,x+w,y+h*.4);
        light.addColorStop(0,'rgba(255,243,198,.1)');
        light.addColorStop(.52,'rgba(255,243,198,0)');
        light.addColorStop(1,'rgba(26,37,17,.12)');
        g.fillStyle=light;g.fill();
      }
      const line=parseFloat(style.borderTopWidth);
      if(line){g.lineWidth=line;g.strokeStyle=style.borderTopColor;g.stroke();}
    } else {
      // Material tables travel on the upper leaf. Print their column rules as
      // well as row rules so the values stay associated with their headings.
      for(const [edge,left,top,vertical] of [['Top',x,y,false],['Bottom',x,y+h,false],
                                             ['Left',x,y,true],['Right',x+w,y,true]]){
        const size=parseFloat(style['border'+edge+'Width']);
        if(!size)continue;
        g.fillStyle=style['border'+edge+'Color'];
        g.fillRect(left-(edge==='Right'?size:0),top-(edge==='Bottom'?size:0),vertical?size:w,vertical?h:size);
      }
    }
  }
  function snapshot(side, ratio=dpr, printed=null) {
    const el=half(side); if(!el) return null;
    const box=el.getBoundingClientRect();if(!box.width||!box.height) return null;
    const out=bitmap(ratio),g=out.getContext('2d');
    const sx=W/box.width, sy=(H/2)/box.height;
    g.scale(out.width/W,out.height/(H/2));
    const range=document.createRange();
    // WebKit includes a zero-width caret on the previous line at some soft
    // wraps. Including it in the bounds would stretch the first character
    // of the new line across the whole page.
    const inkRects=()=>Array.from(range.getClientRects()).filter(rect=>rect.width>.05);
    function paint(node) {
      const cs=getComputedStyle(node);
      if(cs.display==='none' || cs.visibility==='hidden' || node.hidden) return;
      const r=node.getBoundingClientRect();
      if(!r.height||r.bottom<box.top||r.top>box.bottom) return;
      g.save();
      if(cs.overflowY==='auto'||cs.overflowY==='scroll'||cs.overflowY==='hidden'){
        g.beginPath();g.rect((r.left-box.left)*sx,(r.top-box.top)*sy,r.width*sx,r.height*sy);g.clip();
      }
      if(node!==el) drawBox(g,node,r,cs,box,{x:sx,y:sy});
      for(const child of node.childNodes){
        if(child.nodeType===1){if(node.tagName!=='DETAILS'||node.open||child.tagName==='SUMMARY')paint(child);continue;}
        if(child.nodeType!==3 || !child.textContent.trim())continue;
        const val=child.textContent;
        g.fillStyle=cs.color || ink;
        g.font=cs.fontStyle+' '+cs.fontWeight+' '+cs.fontSize+' '+cs.fontFamily;
        const metrics=g.measureText('国Hg');
        const a=metrics.fontBoundingBoxAscent||parseFloat(cs.fontSize)*.87;
        const d=metrics.fontBoundingBoxDescent||parseFloat(cs.fontSize)*.22;
        const halfWidthMarker=node.classList.contains('question-marker') && cs.fontFeatureSettings.includes('halt');
        if (!halfWidthMarker) {
          // The browser already broke the text into printed lines. Paint a
          // whole line in one pass so a drag need not rasterize each glyph.
          let start=0;
          while (start<val.length) {
            range.setStart(child,start);
            range.setEnd(child,val.length);
            const rects=inkRects();
            if (!rects.length || rects[0].top>box.bottom) break;
            const lineCenter=rects[0].top+rects[0].height/2;
            const onFirstLine=rect=>Math.abs(rect.top+rect.height/2-lineCenter)<Math.max(1,parseFloat(cs.fontSize)*.45);
            let end=val.length;
            if (!onFirstLine(rects[rects.length-1])) {
              let lo=start+1, hi=val.length;
              while (lo<hi) {
                const mid=Math.ceil((lo+hi)/2);
                range.setEnd(child,mid);
                const fragments=inkRects();
                if (!fragments.length || onFirstLine(fragments[fragments.length-1])) lo=mid;
                else hi=mid-1;
              }
              end=lo;
            }
            range.setEnd(child,end);
            const pieces=inkRects();
            const line=pieces[0];
            const marker=start===0 && node.tagName==='SUMMARY' && cs.display==='list-item';
            const text=val.slice(start,end).trim().replace(/\s+/gu,' ');
            start=end;
            if (!text || !line || line.bottom<box.top) continue;
            const lineLeft=Math.min(...pieces.map(rect=>rect.left));
            const lineWidth=Math.max(...pieces.map(rect=>rect.right))-lineLeft;
            const advance=g.measureText(text).width;
            if (!advance) continue;
            if (marker) {
              const em=parseFloat(cs.fontSize), x=(line.left-box.left)*sx-em*.96;
              const y=(line.top-box.top+line.height/2)*sy;
              g.beginPath();g.moveTo(x,y-em*.2);
              if (node.parentElement.open) {g.lineTo(x+em*.66,y-em*.2);g.lineTo(x+em*.33,y+em*.31);}
              else {g.lineTo(x,y+em*.37);g.lineTo(x+em*.46,y+em*.08);}
              g.closePath();g.fill();
            }
            g.save();
            g.translate((lineLeft-box.left)*sx,(line.top-box.top)*sy+line.height*sy*a/(a+d));
            g.scale(lineWidth*sx/advance,1);
            g.fillText(text,0,0);
            g.restore();
          }
          continue;
        }
        for(let off=0;off<val.length;){
          const ch=String.fromCodePoint(val.codePointAt(off));
          range.setStart(child,off);off+=ch.length;range.setEnd(child,off);
          if(!ch.trim())continue;
          const rect=range.getBoundingClientRect();
          if(rect.top>box.bottom)break;
          if(rect.bottom<box.top || !rect.width)continue;
          let x=(rect.left-box.left)*sx;
          const y=(rect.top-box.top)*sy + rect.height*sy*a/(a+d);
          // Keep half-width CJK marker punctuation in its CSS advance.
          const glyph=g.measureText(ch), advance=rect.width*sx;
          if(glyph.width>advance+1){
            const inkCenter=(glyph.actualBoundingBoxRight-glyph.actualBoundingBoxLeft)/2;
            x-=clamp(inkCenter-advance/2,0,glyph.width-advance);
          }
          g.fillText(ch,x,y);
        }
      }
      g.restore();
    }
    for(const node of printed || [el])paint(node);
    return out;
  }
  // A riffle can expose several different questions at once. Typeset each
  // unseen face with the same CSS and fitting routine as the real leaves.
  // This copy is inert, has no document IDs and never changes the current page.
  function prepareTypeCase() {
    if(typeCase)return typeCase;
    const mount=document.createElement('div');
    mount.inert=true;mount.setAttribute('aria-hidden','true');
    mount.style.cssText='position:absolute;inset:0;opacity:0;pointer-events:none;contain:layout paint';
    function append(parent,tag,cls) {
      const el=document.createElement(tag);
      if(cls)el.className=cls;
      parent.append(el);return el;
    }
    const upper=append(mount,'section','page-left');
    upper.style.cssText='position:absolute;inset:0 0 50%';
    const center=half('left').querySelector('.folio-center').cloneNode(true);
    upper.append(center);
    const number=center.querySelector('strong');
    number.removeAttribute('id');number.classList.add('folio-number');
    const material=append(upper,'details','folio-material');
    append(material,'summary');append(material,'div','material-inner');
    const lower=append(mount,'section','page-right');
    lower.style.cssText='position:absolute;inset:50% 0 0';
    const copy=append(lower,'div','question-copy');
    const title=append(copy,'h2','question-heading'),body=append(copy,'div','question-body');
    const source=append(lower,'div','page-running');
    const action=append(append(lower,'div','page-actions'),'button','answer-replica');
    action.type='button';action.textContent=surface.querySelector('#answer-btn').textContent;
    surface.append(mount);
    typeCase={mount,upper,lower,source,number,material,copy,title,body};
    return typeCase;
  }
  function synthetic(side,i,ratio) {
    const page=getPage(i);
    if(!page)return bitmap(ratio);
    const printed=prepareTypeCase();
    if(side==='left'){
      printed.number.textContent=String(page.number).padStart(3,'0');
      window.renderReaderMaterial(printed.material,page.question.material);
      window.fitReaderText(null,printed.material);
      return snapshot(side,ratio,[printed.upper]);
    }
    printed.title.textContent=page.title;printed.title.hidden=!page.title;
    window.renderQuestionBody(printed.body,page.question.paragraphs);
    printed.source.textContent=page.sourceLabel;
    printed.source.hidden=!page.sourceLabel;
    window.fitReaderText(printed.copy);
    return snapshot(side,ratio,[printed.lower]);
  }
  function imageFor(i,side,live=false) {
    const key=i+'-'+side;
    if(!live && cache.has(key))return cache.get(key);
    // A capture can run while the support text is suppressed. Its typography and
    // geometry remain in the live DOM at opacity zero, so no layout toggle is needed.
    // Full-density DOM snapshots are for hand turns. In a riffle, several
    // transient faces can be in flight before a single display refresh.
    const ratio=live?dpr:Math.min(dpr,1.25);
    const marks=((live || i===index) && snapshot(side,ratio))||synthetic(side,i,ratio);
    const sheet=bitmap(ratio), g=sheet.getContext('2d');
    g.drawImage(stock(side),0,0,sheet.width,sheet.height);
    g.drawImage(marks,0,0);
    const result={marks,sheet};cacheTexture(key,result);
    return result;
  }
  function base(to){
    if(index===to)return;
    index=to;onChange?.(to);
  }
  function clear() {
    if(frame)cancelAnimationFrame(frame);frame=0;
    active=null;fan=null;
    if(typeCase){typeCase.mount.remove();typeCase=null;}
    surface.removeAttribute('data-flip-under');
    canvas.style.visibility='hidden';
    context?.clear();
  }
  function begin(from,to,manual=false,corner=.84,live=true) {
    const dir=Math.sign(to-from);if(!dir)return null;
    resize();
    const turning=dir>0?'right':'left', still=dir>0?'left':'right';
    const front=imageFor(from,turning,live);
    const stationary=imageFor(from,still,live);
    base(to);
    const back=imageFor(to,still,live);
    canvas.style.visibility='visible';
    return {from,to,dir,front:front.sheet,back:back.sheet,stationary:stationary.marks,corner,manual,p:0};
  }

  function draw(layers) {
    if (!layers.length || !context) return;
    drewPaper=true;
    surface.setAttribute('data-flip-under', layers[0].dir > 0 ? 'left' : 'right');
    context.draw(layers, W, H, bleedX);
  }

  function requestTick() {if(!frame && !destroyed)frame=requestAnimationFrame(tick);}
  function settle(i){
    const finished=pendingReveal;
    pendingReveal=null;
    clear();base(i);
    try { onSettle?.(i); }
    finally { finished?.resolve(i===finished.target); }
  }
  function tick(now){
    frame=0;
    if(active){
      if(active.anim){
        const a=active.anim, elapsed=clamp((now-a.start)/a.duration);
        // Match the velocity at lift-off and let the paper arrive at rest.
        // Hermite interpolation makes a gentle release continuous with a fast flick.
        const carried=a.tangent*elapsed*(1-elapsed)*(1-elapsed);
        active.p=clamp(a.from+(a.to-a.from)*ease(elapsed)+carried);
        if(elapsed>=1){settle(a.to?active.to:active.from);return;}
      }
      draw([active]);if(active.anim)requestTick();return;
    }
    if(!fan)return;
    if(!fan.automatic){tickRail(now);return;}
    const count=Math.abs(fan.target-fan.start);
    const time=clamp((now-fan.started)/fan.duration);
    if(time>=1){settle(fan.target);return;}
    fan.pos=bookmarkPosition(time,count);
    const middle=clamp((time-.13)/.66);
    const overlap=Math.min(2.5,count/6)*Math.sin(Math.PI*middle)**2;
    const first=Math.floor(fan.pos), last=Math.min(count-1,Math.floor(fan.pos+overlap));
    base(fan.start+fan.dir*(last+1));
    const layers=[];
    for(let n=first;n<=last;n++){
      const from=fan.start+fan.dir*n,to=from+fan.dir;
      let sheet=fan.sheets.get(n);
      if(!sheet){
        const face=fan.dir>0?'right':'left', fixed=fan.dir>0?'left':'right';
        sheet={from,to,dir:fan.dir,front:imageFor(from,face).sheet,back:imageFor(to,fixed).sheet,
          stationary:imageFor(from,fixed).marks,corner:.75+((n%3)-1)*.035,p:0};
        fan.sheets.set(n,sheet);
      }
      sheet.p=clamp((fan.pos+overlap-n)/(1+overlap));
      layers.push(sheet);
    }
    for(const key of fan.sheets.keys())if(key<first)fan.sheets.delete(key);
    canvas.style.visibility='visible';
    draw(layers);requestTick();
  }

  // This is distance travelled, in printed leaves, rather than eased frame
  // numbers. Reserve time for a readable first turn and the final few leaves
  // independently of how many intervening pages the bookmark skipped.
  function bookmarkPosition(t,count) {
    const pickupTime=.21, brakeTime=.36;
    const firstLeaves=Math.min(1.15,count*.11);
    const lastLeaves=Math.min(3.4,count*.22);
    if(t<=pickupTime)return firstLeaves*(t/pickupTime)**2;
    if(t>=1-brakeTime)return count-lastLeaves*((1-t)/brakeTime)**2;
    // Match the two end velocities with a cubic Hermite segment. The middle
    // accelerates away and returns continuously to the slower braking speed.
    const span=1-pickupTime-brakeTime, u=(t-pickupTime)/span;
    const outSpeed=2*firstLeaves/pickupTime, inSpeed=2*lastLeaves/brakeTime;
    return firstLeaves+(count-lastLeaves-firstLeaves)*ease(u)
      +span*u*(1-u)*((1-u)*outSpeed-u*inSpeed);
  }

  function animate(to,velocity=0) {
    const s=active;if(!s)return;
    const gap=to-s.p;
    if(Math.abs(gap)<.0006){settle(to?s.to:s.from);return;}
    const duration=s.manual
      ? clamp(170+280*Math.sqrt(Math.abs(gap))-Math.abs(velocity)*24,135,460)
      : 510*Math.sqrt(Math.abs(gap));
    // A turn may have just reversed when released. A small opposing tangent
    // gives the leaf room to lift, then fall back, without a kink in its path.
    const slope=clamp(velocity*duration/1000/gap,-.45,2.85);
    s.anim={from:s.p,to,tangent:slope*gap,start:performance.now(),duration};
    requestTick();
  }
  function valid(i){return Number.isInteger(i)&&i>=0&&!!getPage(i);}
  function releaseCapture(id){
    try{if(surface.hasPointerCapture?.(id))surface.releasePointerCapture(id);}catch{}
  }
  function reset(i=0){
    pendingReveal?.resolve(false);pendingReveal=null;
    if(pointer){const id=pointer.id;pointer=null;releaseCapture(id);}
    clear();cache.clear();index=i;resize();
  }
  function go(i){
    if(!valid(i))return;
    if(motion.matches){settle(i);return;}
    if(active?.to===i){animate(1);return;}
    if(active?.from===i){animate(0);return;}
    if(i===index && !fan)return;
    if(pointer){const id=pointer.id;pointer=null;releaseCapture(id);}
    clear();const from=index;
    active=begin(from,i,false,.83);
    if(active){draw([active]);animate(1);}
  }
  function tickRail(now) {
    const r=fan;
    const dt=clamp((now-r.clock)/1000,.001,.040);
    r.clock=now;
    const gap=r.target-r.pos;
    // Ease into sustained motion, respond promptly to reversals and slow
    // continuously as the thumb holds still. Speeds are leaves per second.
    const wanted=clamp(gap*24,-12,12);
    r.speed+=(wanted-r.speed)*(-Math.expm1(-dt*33));
    const step=r.speed*dt;
    const previous=r.pos;
    if(gap===0 || (Math.sign(step)===Math.sign(gap) && Math.abs(step)>=Math.abs(gap))){
      r.pos=r.target;r.speed=0;
    }else r.pos+=step;
    r.pos=clamp(r.pos,0,r.max);
    const direction=Math.sign(r.pos-previous);
    const crossed=Math.floor(r.pos)!==Math.floor(previous);
    if(crossed && direction && r.dir!==direction){r.dir=direction;r.sheets.clear();}
    // A touch can jump from the first tick to the hundredth. Pass whole packs
    // as the free edge lands, preserving the curl phase of the visible sheets.
    if(crossed && Math.abs(r.target-r.pos)>3.2 && direction===Math.sign(gap)){
      r.pos+=direction*Math.floor(Math.abs(r.target-r.pos)-2.2);
    }
    const arrived=Math.abs(r.target-r.pos)<.002 && Math.abs(r.speed)<.22;
    if(arrived){r.pos=r.target;r.speed=0;}
    if(arrived && Math.abs(r.pos-Math.round(r.pos))<.002){clear();return;}
    const dir=r.dir;
    const travel=r.pos*dir;
    // At speed another edge is already lifting before its neighbour lands.
    // Slow dragging yields one two-sided sheet at the exact thumb fraction.
    const overlap=.36*clamp((Math.abs(r.speed)-2.5)/7);
    const first=Math.floor(travel-overlap),last=Math.floor(travel+overlap);
    const turning=dir>0?'right':'left',still=dir>0?'left':'right',layers=[];
    for(let n=first;n<=last;n++){
      const from=n*dir,to=from+dir;
      if(from<0 || to<0 || from>r.max || to>r.max)continue;
      let sheet=r.sheets.get(n);
      if(!sheet){
        const corner=.87+.018*Math.sin(n*2);
        sheet={from,to,dir,front:imageFor(from,turning).sheet,back:imageFor(to,still).sheet,
          stationary:imageFor(from,still).marks,corner,gripX:corner,gripY:1,p:0};
        r.sheets.set(n,sheet);
      }
      sheet.p=clamp((travel-n+overlap)/(1+2*overlap));
      sheet.exposed=null;
      layers.push(sheet);
    }
    for(const n of r.sheets.keys())if(n<first || n>last)r.sheets.delete(n);
    if(layers.length){
      const lastTo=layers[layers.length-1].to;
      // The live DOM tracks the selected rail number immediately. Cover the
      // revealed half with its own real page until the travelling leaves land.
      layers[0].exposed=imageFor(lastTo,turning).sheet;
      canvas.style.visibility='visible';draw(layers);
    }
    if(!arrived)requestTick();
  }
  function scrub(i,position=i) {
    if(!valid(i))return;
    if(pointer){const id=pointer.id;pointer=null;releaseCapture(id);}
    if(motion.matches || !context || document.hidden){clear();base(i);return;}
    if(!Number.isFinite(position))position=i;
    const firstFrame=!fan || fan.automatic;
    if(firstFrame){
      const start=index;
      if(start===i && Math.abs(position-start)<.002 && !active)return;
      clear();resize();
      const max=getPage(i).total-1;
      fan={automatic:false,pos:start,dir:Math.sign(position-start)||1,speed:0,max,
        clock:performance.now(),sheets:new Map()};
    }
    fan.target=clamp(position,0,fan.max);
    fan.released=false;
    base(i);
    if(firstFrame)tickRail(performance.now());else requestTick();
  }
  function finishScrub() {
    if(fan && !fan.automatic){
      if(fan.released)return;
      fan.released=true;fan.target=index;
      requestTick();
      // Commit the selected question now, even if the user leaves the reader
      // before the last edge comes to rest.
      onSettle?.(index);
    } else if(!active && !fan)onSettle?.(index);
  }
  function reveal(i) {
    if(destroyed || !valid(i))return Promise.resolve(false);
    if(active || fan || pointer || pendingReveal)reset(index);
    const distance=Math.abs(i-index);
    if(!distance || !context || motion.matches || document.hidden){
      settle(i);
      return Promise.resolve(true);
    }
    return new Promise(resolve=>{
      pendingReveal={target:i,resolve};
      if(distance===1){go(i);return;}
      resize();
      fan={start:index,target:i,dir:Math.sign(i-index),pos:0,sheets:new Map(),automatic:true,
        started:performance.now(),duration:Math.min(1230,650+100*Math.log2(distance))};
      requestTick();
    });
  }
  // Leave user zoom or unusually large accessibility text to native scrolling
  // when it exceeds the available space. Fitted questions turn from either leaf.
  const reading=surface.querySelector('#page-reading');
  const canScroll=()=>reading && reading.scrollHeight>reading.clientHeight+1;
  const binding=surface.closest('#book-cover')||surface;
  style.textContent+=' #book-cover,[data-flip-side="left"],[data-flip-side="right"]{touch-action:none}'
    +' #page-reading{touch-action:none} #page-reading[data-scrollable]{touch-action:pan-y}';
  function setScrollMode(){
    if(reading && !!reading.hasAttribute('data-scrollable')!==!!canScroll())
      reading.toggleAttribute('data-scrollable',!!canScroll());
  }
  function down(e) {
    if(destroyed || pointer || e.button!==0 || !e.isPrimary || pendingReveal)return;
    if(fan || e.target.closest?.('input,select,textarea,[contenteditable=true]'))return;
    if(e.pointerType==='touch' && reading?.contains(e.target) && canScroll())return;
    swallowClick=false;
    const rect=surface.getBoundingClientRect();
    pointer={id:e.pointerId,x:e.clientX,y:e.clientY,rect,lastTime:e.timeStamp,
      lastP:0,velocity:0,drag:false,corner:clamp((e.clientX-rect.left)/rect.width),
      gripY:clamp(Math.abs((e.clientY-rect.top)/rect.height-.5)*2)};
  }
  function followGrip(pt,dx,dy) {
    const halfHeight=pt.rect.height/2;
    const inward=Math.max(0,dx*(1-2*pt.corner));
    // A side corner can initially move across the sheet before it moves up.
    // Blend that sideways tug out as soon as the hand is travelling vertically.
    const lateral=.20*inward*clamp(1-Math.abs(dy)/(.55*Math.abs(dx)+1));
    const pull=-pt.dir*dy+lateral;
    const estimate=clamp(pt.initial+pull/(pt.rect.height*(.47+.34*pt.gripY)));
    if(!active || !context?.contactY)return estimate;
    const aspect=pt.rect.width/halfHeight;
    // Very close to the sewn edge the actual contact point cannot travel:
    // pick up a little paper beyond the seam to keep that strip usable too.
    const reach=Math.max(.32,active.gripY??1);
    const u=active.corner;
    if(pt.contactStart===undefined)
      pt.contactStart=context.contactY(active,pt.initial,u,reach,aspect);
    active.gripX=clamp((pt.existingGrip??pt.corner)+dx/pt.rect.width,-.15,1.15);
    const target=pt.contactStart-pull/halfHeight;
    if(target>=reach-.00001)return 0;
    if(target<=-reach+.00001)return 1;
    // Invert the projected position of the same printed point as the renderer.
    // The lift of the corner, perspective and oblique fold all affect it.
    let low=0,high=1;
    for(let i=0;i<12;i++){
      const mid=(low+high)/2;
      if(context.contactY(active,mid,u,reach,aspect)>target)low=mid;
      else high=mid;
    }
    const p=(low+high)/2;
    // The first few millimetres mostly lift the paper toward the viewer.
    // Keep that pickup gradual before locking the free edge to the fingertip.
    const pickup=ease(clamp(Math.abs(pull)/12));
    return estimate+(p-estimate)*pickup;
  }
  function move(e) {
    const pt=pointer;if(!pt||e.pointerId!==pt.id)return;
    const rect=pt.rect,dx=e.clientX-pt.x,dy=e.clientY-pt.y;
    const firstMove=!pt.drag;
    const inward=dx*(1-2*pt.corner);
    if(!pt.drag){
      if(Math.hypot(dx,dy)<5)return;
      // A diagonal pull from the very side can begin nearly horizontal.
      // In that case the touched half tells us which free corner was lifted.
      const vertical=Math.abs(dy)>=Math.max(3,Math.abs(dx)*.25);
      if(!vertical && inward<5)return;
      const dir=vertical?(dy<0?1:-1):(pt.y>=rect.top+rect.height/2?1:-1);
      if(active?.anim){
        pt.dir=active.dir;pt.from=active.from;pt.to=active.to;pt.initial=active.p;
        pt.existingGrip=active.gripX??active.corner;
        active.anim=null;active.manual=true;
      }else{
        if(!valid(index+dir))return;
        pt.dir=dir;pt.from=index;pt.to=index+dir;pt.initial=0;
        if(!motion.matches && context){
          active=begin(pt.from,pt.to,true,pt.corner);
          active.gripY=pt.gripY;
        }
      }
      pt.drag=true;pt.p=pt.lastP=pt.initial;
      const selection=window.getSelection?.();
      if(selection?.anchorNode && surface.contains(selection.anchorNode))selection.removeAllRanges();
      try{surface.setPointerCapture(e.pointerId);}catch{}
    }
    e.preventDefault();
    pt.p=followGrip(pt,dx,dy);
    const elapsed=e.timeStamp-pt.lastTime;
    if(elapsed>0){
      const speed=clamp(1000*(pt.p-pt.lastP)/elapsed,-6,6);
      pt.velocity+=(speed-pt.velocity)*(-Math.expm1(-Math.min(elapsed,100)/32));
    }
    pt.lastTime=e.timeStamp;pt.lastP=pt.p;
    if(active){
      active.gripX=clamp((pt.existingGrip??pt.corner)+dx/rect.width,-.15,1.15);
      active.p=pt.p;
      // begin() installs the destination beneath the moving sheet. Present its
      // cover in the same event, including on a cold first WebKit frame.
      if(firstMove)draw([active]);else requestTick();
    }
  }
  function up(e) {
    // iOS first releases the implicit capture owned by a label or button
    // when the already-moving sheet takes capture.
    if(e.type==='lostpointercapture' && e.target!==surface)return;
    const pt=pointer;if(!pt||pt.id!==e.pointerId)return;
    pointer=null;releaseCapture(pt.id);if(!pt.drag)return;
    const velocity=pt.velocity*Math.exp(-Math.max(0,e.timeStamp-pt.lastTime)/65);
    const projected=pt.p+clamp(velocity*.17,-.30,.37);
    const finish=e.type==='pointerup' && projected>.38;
    if(active)animate(finish?1:0,velocity);
    else settle(finish?pt.to:pt.from);
    // A gesture begun on “开始答题” may still synthesize a click after capture
    // is released. A subsequent intentional tap passes through from down().
    swallowClick=true;
  }
  function click(e){
    if((swallowClick && e.detail!==0)||active||fan){e.preventDefault();e.stopPropagation();}
    swallowClick=false;
  }
  // A fast mouse drag can leave the edge before the motion threshold is
  // crossed. Only the down must start on the book.
  const events=[[binding,'pointerdown',down],[window,'pointermove',move],[window,'pointerup',up],
    [window,'pointercancel',up],[binding,'lostpointercapture',up]];
  for(const [target,type,fn] of events)target.addEventListener(type,fn,{passive:false});
  binding.addEventListener('click',click,true);
  const onMotion=()=>{
    if(!motion.matches || !(active||fan))return;
    if(fan && !fan.automatic)clear();
    else settle(fan?.target??active.to);
  };
  const onVisibility=()=>{
    if(!document.hidden)return;
    if(pendingReveal){settle(pendingReveal.target);return;}
    if(fan){const committed=fan.released;clear();if(!committed)onSettle?.(index);}
    if(pointer){
      const pt=pointer;pointer=null;releaseCapture(pt.id);
      if(pt.drag)settle(pt.from);
    }else if(active)settle(active.anim?.to===0?active.from:active.to);
  };
  motion.addEventListener?.('change',onMotion);
  document.addEventListener('visibilitychange',onVisibility);
  const observer=new ResizeObserver(()=>{if(!surface.clientWidth || !surface.clientHeight)return;const running=!!(active||fan);resize();if(running)requestTick();});
  observer.observe(surface);
  const scrollObserver=new ResizeObserver(setScrollMode);
  if(reading){
    scrollObserver.observe(reading);
    for(const child of reading.children)scrollObserver.observe(child);
    setScrollMode();
  }
  canvas.style.visibility='hidden';
  function destroy(){
    destroyed=true;reset(index);observer.disconnect();scrollObserver.disconnect();style.remove();
    motion.removeEventListener?.('change',onMotion);
    document.removeEventListener('visibilitychange',onVisibility);
    context?.destroy?.();
    for(const [target,type,fn] of events)target.removeEventListener(type,fn);
    binding.removeEventListener('click',click,true);
  }
  return {
    reset, reveal, finishScrub, destroy,
    go(i) {if(pendingReveal)reset(index);go(i);},
    scrub(i,position) {if(pendingReveal)reset(index);scrub(i,position);}
  };
};
