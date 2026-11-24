(() => {
  'use strict';

  const W = 286, H = 99;
  const releaseAt = .62, airTime = .79, settleTime = .19;
  const drawTime = releaseAt + airTime + settleTime;
  const clamp = n => Math.max(0, Math.min(1, n));
  const smooth = n => { const t = clamp(n); return t * t * (3 - 2 * t); };
  const mix = (a,b,t) => a + (b-a)*t;
  const rand = n => Math.floor(Math.random()*n);

  // Pick unique questions first. A question printed under two topics still gets
  // one ticket, then one of its physical homes is selected for this draw.
  function makePicker(catalog) {
    const locations = new Map();
    for (const category of catalog) for (const topic of category.topics) {
      topic.questions.forEach((question,index) => {
        if (!locations.has(question.id)) locations.set(question.id, []);
        locations.get(question.id).push({category,topic,question,index});
      });
    }
    let bag = [], last = null;
    return () => {
      if (!bag.length) {
        bag = [...locations.keys()];
        for (let i=bag.length-1; i>0; i--) {
          const j=rand(i+1);
          [bag[i],bag[j]]=[bag[j],bag[i]];
        }
        if (bag.length>1 && bag[bag.length-1]===last)
          [bag[0],bag[bag.length-1]]=[bag[bag.length-1],bag[0]];
      }
      if (!bag.length) return null;
      last=bag.pop();
      const homes=locations.get(last);
      return homes[rand(homes.length)];
    };
  }

  function el(tag, name, value) {
    const item=document.createElement(tag);
    item.className=name;
    if (value!==undefined) item.textContent=value;
    return item;
  }
  function buildPaper(choice) {
    const {category,topic,question,index}=choice;
    const card=el('button','sd-card');
    card.type='button';
    card.setAttribute('aria-label','阅读'+question.title);
    Object.assign(card.dataset,{category:category.id,topic:topic.id,index,question:question.id});
    const number=el('span','sd-card__number',String(index+1).padStart(2,'0'));
    const copy=el('span','sd-card__copy');
    copy.append(el('span','sd-card__path',category.label+' / '+topic.label),el('span','sd-card__title',question.title));
    card.append(number,copy);
    return card;
  }

  const pocketX = 7, pocketY = 48, pocketTravel = pocketY + H + 8;
  const cssMatrix = m => 'matrix(' + m.join(',') + ')';

  function slip(sign,seconds) {
    const loosen=smooth((seconds-.30)/.13);
    const u=clamp((seconds-.445)/(releaseAt-.445));
    const up=2.12*u*u-1.12*u*u*u;
    return {x:sign*(3*loosen+64*u*u+16*u**6),y:-9*loosen-(pocketTravel-9)*up,
      angle:sign*(.7*loosen+6.5*u*u)};
  }
  function slipTransform(pose) {
    return 'translate('+pose.x+'px,'+pose.y+'px) rotate('+pose.angle+'deg)';
  }

  // Sample the continuous paper trajectory up front. The browser interpolates
  // transforms on its animation timeline at the display's actual refresh rate.
  function frames(count,transformAt) {
    return Array.from({length:count+1},(_,i)=>({transform:transformAt(i/count)}));
  }
  function landing(phone) {
    const scale=Math.min(1.08,(phone.clientWidth-62)/W);
    const angle=-3.3*Math.PI/180;
    const a=Math.cos(angle)*scale,b=Math.sin(angle)*scale;
    const cx=phone.clientWidth*.50,cy=phone.clientHeight*.836;
    return [a,b,-b,a,cx-a*W/2+b*H/2,cy-b*W/2-a*H/2];
  }
  function center(m) {
    return {x:m[4]+(m[0]*W+m[2]*H)/2,y:m[5]+(m[1]*W+m[3]*H)/2};
  }

  // Carry the velocity at the moving lip into the first airborne frame.
  function travel(from,to,startVelocity,endVelocity,t) {
    return mix(from,to,smooth(t)) + t*(1-t)*((1-t)*startVelocity-t*endVelocity);
  }
  function paperPose(from,to,amount,cx,cy,roll=0,foreshorten=1) {
    const [a,b,c,d]=from.slice(0,4).map((value,i)=>mix(value,to[i],amount));
    const cos=Math.cos(roll),sin=Math.sin(roll);
    const xx=a*cos-b*sin, xy=a*sin+b*cos;
    const yx=(c*cos-d*sin)*foreshorten, yy=(c*sin+d*cos)*foreshorten;
    return [xx,xy,yx,yy,cx-(xx*W+yx*H)/2,cy-(xy*W+yy*H)/2];
  }

  function freePaper(item,end,seconds) {
    const {pose,velocity,spin}=item.launch;
    const t=clamp(seconds/airTime), from=center(pose), to=center(end);
    const wind=Math.sin(Math.PI*t), flutter=wind*wind;
    const bounce=clamp((seconds-airTime)/settleTime);
    const impact=Math.sin(Math.PI*bounce)*(1-bounce)**2;
    const cx=travel(from.x,to.x,velocity.x*airTime,0,t);
    const cy=travel(from.y,to.y,velocity.y*airTime,
      Math.min(260,Math.max(115,(to.y-from.y)*.7))*airTime,t)-8*impact;
    // The loose leading corner rolls over once while the broad face catches air.
    const roll=spin*airTime*t*(1-t)**3
      + item.sign*(flutter*(.19*Math.cos(Math.PI*t)-.08)+.025*impact);
    return paperPose(pose,end,smooth(t),cx,cy,roll,1-.22*flutter);
  }

  window.createShakeDraw=function createShakeDraw({phone,button,world,catalog,sound,onChoose,onLanded,canDraw=()=>true}) {
    const pick=makePicker(catalog), reduce=matchMedia('(prefers-reduced-motion: reduce)');
    const layer=el('div','sd-layer');layer.id='shake-draw-layer';layer.dataset.state='idle';
    phone.querySelector('#surround').append(layer);
    const announcements=el('span','sr-only');
    announcements.setAttribute('role','status');announcements.setAttribute('aria-live','polite');
    layer.append(announcements);
    button.innerHTML='<svg viewBox="0 0 26 26" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><rect x="8.1" y="5.2" width="9.8" height="15.4" rx="2.1" transform="rotate(13 13 13)"/><path d="m11.2 16.9 2.7.6M4.4 7.3c-1.3 1.7-1.7 3.4-1.5 5.2m17.7 6.4c1.4-1.5 2.1-3.2 2.1-5.1"/></g></svg><span>摇一摇</span>';
    const abort=new AbortController(),signal=abort.signal;
    let current=null,visible=false,animation=null;
    let permission='unknown',monitoring=false,previousImpulse=null,gravity=null,lastShake=-Infinity;
    const isReady=()=>visible && !document.hidden && canDraw();
    const mode=()=>layer.dataset.state;
    function status(value) {
      layer.dataset.state=value;
      button.setAttribute('aria-busy',String(value==='drawing'||value==='refiling'));
    }
    function clear() {
      animation?.cancel();
      animation=null;
      sound.stopShake();
      if(current) {
        const {folder,sleeve,card,mount}=current;
        world.clearShakePose();
        folder.classList.remove('dw-shake-source');
        sleeve.classList.remove('dw-shake-sleeve');card.remove();mount.remove();
      }
      current=null;announcements.textContent='';status('idle');
    }

    function registeredPose(item,seconds,local) {
      const {category,topic}=item.choice;
      const m=world.getShakeMatrix(category.id,topic.id,seconds,item.sign)
        .translate(pocketX+W*.5+local.x,pocketY+H*.85+local.y)
        .rotate(local.angle).translate(-W*.5,-H*.85);
      return [m.a,m.b,m.c,m.d,m.e,m.f];
    }

    function releasePose(item) {
      // The same geometry drives the rendered folder and the departing sheet.
      // This captures position and velocity without measuring a moving DOM node.
      const dt=.008;
      const last=registeredPose(item,releaseAt-dt,slip(item.sign,releaseAt-dt));
      const pose=registeredPose(item,releaseAt,slip(item.sign,releaseAt));
      const from=center(last), to=center(pose);
      return {pose,velocity:{x:(to.x-from.x)/dt,y:(to.y-from.y)/dt},
        spin:(Math.atan2(pose[1],pose[0])-Math.atan2(last[1],last[0]))/dt};
    }

    async function play(element,keyframes,seconds,start) {
      const track=element.animate(keyframes,{duration:seconds*1000,fill:'both',easing:'linear'});
      animation=track;
      track.startTime=start;
      try {
        await track.finished;
      } catch (error) {
        if(error.name==='AbortError')return false;
        throw error;
      }
      if(animation!==track)return false;
      element.style.transform=keyframes[keyframes.length-1].transform;
      track.cancel();
      animation=null;
      return true;
    }

    async function animateDraw(item) {
      const {card,mount}=item;
      const end=landing(phone);
      if(reduce.matches) {
        layer.append(card);
        card.style.transform=cssMatrix(end);
        sound.playShake({releaseAt:0,landAt:0});
        return true;
      }

      item.launch=releasePose(item);
      const sleeveFrames=frames(42,p=>slipTransform(slip(item.sign,p*releaseAt)));
      const flightTime=drawTime-releaseAt;
      const airFrames=frames(60,p=>cssMatrix(freePaper(item,end,p*flightTime)));
      // Start the two paper phases and the rig from one clock. If a frame is
      // late, the airborne sheet resumes at the corresponding point on its arc.
      // On an idle page the document timeline can still show the previous
      // painted frame. Use the live clock shared with the audio cues.
      const start=world.startShakeMotion(item.sign,performance.now());
      sound.playShake({releaseAt,landAt:releaseAt+airTime});
      if(!await play(mount,sleeveFrames,releaseAt,start) || current!==item)return false;
      layer.append(card);
      return play(card,airFrames,flightTime,start+releaseAt*1000);
    }

    async function animateReturn(item) {
      if(reduce.matches)return true;
      const {card,mount}=item;
      const aboveLip={x:0,y:-pocketTravel,angle:0};
      const from=landing(phone), dock=registeredPose(item,0,aboveLip);
      const a=center(from), b=center(dock);
      const toFolder=frames(32,f=>{
        const p=smooth(f), bow=Math.sin(Math.PI*p);
        return cssMatrix(paperPose(from,dock,p,mix(a.x,b.x,p),mix(a.y,b.y,p)-19*bow,item.sign*.07*bow));
      });
      const intoFolder=frames(14,f=>slipTransform({x:0,y:-pocketTravel*(1-smooth(f)),angle:0}));
      const start=performance.now();
      if(!await play(card,toFolder,.62,start) || current!==item)return false;
      mount.style.transform=slipTransform(aboveLip);
      card.style.transform='none';
      mount.append(card);
      return play(mount,intoFolder,.24,start+620);
    }
    async function refile() {
      if(mode()!=='landed' || !current || current.lifted) return false;
      const refocus=current.card===document.activeElement;
      current.card.disabled=true;status('refiling');
      if(!await animateReturn(current)) return false;
      clear();if(refocus && visible)button.focus({preventScroll:true});
      return true;
    }
    function choose() {
      const item=current;
      if(!item || !isReady() || item.lifted || mode()!=='landed')return;
      const source=()=>{
        const rect=item.card.getBoundingClientRect(),unit=phone.getBoundingClientRect().width/phone.offsetWidth;
        const end=landing(phone),scale=Math.hypot(end[0],end[1])*unit;
        return {left:rect.left,top:rect.top,width:rect.width,height:rect.height,angle:-3.3,
          faceWidth:W*scale,faceHeight:H*scale,element:item.card};
      };
      onChoose({...item.choice,source,setLifted(value){
        if(current!==item)return;
        item.lifted=!!value;item.card.style.visibility=value?'hidden':'';
      },focus(){if(current===item&&!item.lifted)item.card.focus({preventScroll:true});}});
    }
    async function draw() {
      if(!isReady() || current?.lifted || mode()==='drawing' || mode()==='refiling')return false;
      if(current && !await refile())return false;
      if(!isReady())return false;
      const choice=pick();
      if (!choice) return false;
      const slot=world.getTopicSlot(choice.category.id,choice.topic.id);
      if (!slot) return false;
      const lift=slot.parentElement, folder=lift.closest('.dw-folder'),sleeve=folder.closest('.dw-file-plane');
      const mount=el('div','sd-registration');
      mount.setAttribute('aria-hidden','true');
      const card=buildPaper(choice);
      const item={choice,folder,sleeve,card,mount,sign:1,lifted:false,launch:null};
      const origin=registeredPose(item,0,{x:0,y:0,angle:0});
      item.sign=center(origin).x < phone.clientWidth*.5 ? 1 : -1;
      card.disabled=true;
      mount.append(card);lift.append(mount);card.addEventListener('click',choose);
      folder.classList.add('dw-shake-source');sleeve.classList.add('dw-shake-sleeve');
      current=item;
      status('drawing');
      if(!await animateDraw(item) || current!==item)return false;
      status('landed');card.disabled=false;
      onLanded?.(choice);
      announcements.textContent='抽到'+choice.category.label+'，'+choice.topic.label+'，'+choice.question.title+'。点题卡读题。';
      if(document.activeElement===button)card.focus({preventScroll:true});
      return true;
    }

    function motion(e) {
      if(!isReady() || mode()==='drawing' || mode()==='refiling' || current?.lifted){previousImpulse=null;return;}
      const now=performance.now();
      if(now-lastShake<1550)return;
      const vector=v=>v&&[v.x,v.y,v.z].every(Number.isFinite)?[v.x,v.y,v.z]:null;
      let force=vector(e.acceleration);
      if (!force) {
        const sample=vector(e.accelerationIncludingGravity);if(!sample)return;
        gravity=gravity?gravity.map((n,i)=>.85*n+.15*sample[i]):sample;
        force=sample.map((n,i)=>n-gravity[i]);
      }
      const length=Math.hypot(...force);if(length<11)return;
      const direction=force.map(n=>n/length);
      if(previousImpulse){
        const dt=now-previousImpulse.at;
        const dot=direction.reduce((sum,n,i)=>sum+n*previousImpulse.direction[i],0);
        if(dt>=35 && dt<=520 && dot<-.38) {
          previousImpulse=null;lastShake=now;draw();return;
        }
        if(dt<250 && dot>.1)return;
      }
      previousImpulse={at:now,direction};
    }
    function listenMotion(){
      if(monitoring)return;
      monitoring=true;window.addEventListener('devicemotion',motion,{passive:true,signal});
    }
    function armMotion() {
      const Device=window.DeviceMotionEvent;
      if(window.kaikoulianIOS || !Device || permission!=='unknown')return;
      if(typeof Device.requestPermission!=='function'){permission='granted';listenMotion();return;}
      permission='pending';
      try {
        Promise.resolve(Device.requestPermission()).then(value=>{
          permission=value;if(value==='granted' && !signal.aborted)listenMotion();
        }).catch(()=>{permission='denied';});
      } catch {permission='denied';}
    }
    if(window.DeviceMotionEvent && typeof window.DeviceMotionEvent.requestPermission!=='function')armMotion();
    button.addEventListener('click',event=>{
      if(!isReady())return;
      if(event.isTrusted)armMotion();
      draw();
    },{signal});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden)sound.stopShake();
    },{signal});
    const resize=new ResizeObserver(()=>{
      if(current && mode()==='landed')current.card.style.transform=cssMatrix(landing(phone));
    });
    resize.observe(phone);
    function setVisible(value) {
      visible=!!value;
      button.hidden=!visible;layer.hidden=!visible;
      if(!visible){clear();previousImpulse=null;gravity=null;}
    }
    setVisible(false);
    return {setVisible,clear,draw,refile,destroy(){
      abort.abort();resize.disconnect();clear();layer.remove();
    }};
  };
})();
