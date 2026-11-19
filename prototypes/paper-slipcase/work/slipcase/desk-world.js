(() => {
  'use strict';

  // Registration points on the sloped archive tray photograph, in millimetre-like
  // stage units. The outer rails, category nameplates and file pockets share this plane.
  const bays = {
    urgent:   {corners:[[82,110],[289,94],[350,235],[144,251]], starts:[[101,127,.646],[115,164,.66]]},
    career:   {corners:[[304,93],[488,76],[552,212],[368,228]], starts:[[322,109,.585],[337,143,.598]]},
    work:     {corners:[[151,255],[354,237],[424,384],[210,406]], starts:[[164,275,.667],[180,310,.685]]},
    people:   {corners:[[372,238],[555,219],[625,368],[436,386]], starts:[[388,249,.595],[401,279,.61],[415,309,.615]]},
    org:      {corners:[[213,412],[427,389],[508,577],[292,601]], starts:[[231,421,.692],[247,461,.70],[262,501,.711]]},
    analysis: {corners:[[444,392],[625,372],[705,551],[529,574]], starts:[[455,402,.617],[470,438,.633],[488,473,.638]]}
  };
  const pigments = ['moss','clay','sage'];
  const nameplates={
    urgent:[131,207,204,46],career:[358,187,181,44],work:[201,360,207,46],
    people:[431,344,185,43],org:[282,550,212,51],analysis:[515,526,177,50]
  };
  const node = (tag,cls) => {const el=document.createElement(tag);el.className=cls;return el;};
  const polygon = points => 'polygon('+points.map(p=>p[0]+'px '+p[1]+'px').join(',')+')';

  // Extremes of one wrist shake, in seconds. The last full forward stroke
  // reverses at .525s. A loose page keeps travelling as the case recoils.
  const rockStops = [
    [0,0], [.12,-.57], [.27,.76], [.405,-.92], [.525,1],
    [.652,-.65], [.78,.30], [.885,-.13], [.99,.042], [1.075,0]
  ];
  function caseRock(seconds) {
    if (seconds <= 0) return 0;
    for (let i=1; i<rockStops.length; i++) {
      const [end,to]=rockStops[i];
      if (seconds > end) continue;
      const [start,from]=rockStops[i-1];
      const phase=(seconds-start)/(end-start);
      return from+(to-from)*(.5-.5*Math.cos(Math.PI*phase));
    }
    return 0;
  }

  const shakeSeconds=1.14, shakeSegments=64;
  const stagePivot=[367,552], filePivot=[150,225*.85];
  function stagePose(swing) {
    return [12*swing,-8*swing*swing-2*swing,4.2*swing];
  }
  function filePose(file,seconds,swing,sign) {
    const bend=caseRock(seconds-file.lag)*sign-swing;
    return [3.4*bend,-3.8*bend*bend,bend*file.flex];
  }
  const transformText=([x,y,angle])=>'translate('+x+'px,'+y+'px) rotate('+angle+'deg)';
  function around([x,y,angle],[ox,oy]) {
    return new DOMMatrix().translate(x+ox,y+oy).rotate(angle).translate(-ox,-oy);
  }

  function makeFolder(topic,position,index,onSelect) {
    const [x,y,s]=position;
    // Buttons, the printed tab and the real cards share a 300-wide folder plane.
    const folder=node('div','dw-folder dw-'+pigments[index]);
    folder.dataset.topic=topic.id;folder.dataset.folioFolder='';
    const placement=new DOMMatrix([s,-.105*s,.06*s,s,x,y]);
    folder.style.transform=placement.toString();
    const lift=node('div','dw-lift'),back=node('div','dw-backboard');
    const pages=node('div','dw-edge-stack');
    for(let i=0;i<4;i++){const edge=node('i','dw-edge');edge.style.setProperty('--i',i);pages.append(edge);}
    const slot=node('div','dw-paper-slot'),front=node('div','dw-front'),tab=node('span','dw-folder-tab');
    slot.setAttribute('aria-hidden','true');
    tab.textContent=topic.label;front.append(tab);
    const hit=node('button','dw-topic-hit');hit.type='button';hit.setAttribute('aria-label',topic.label);hit.hidden=true;
    hit.addEventListener('click',onSelect);
    lift.append(back,pages,slot,front,hit);folder.append(lift);
    return {el:folder,slot,hit,lift,placement};
  }

  function createDeskWorld({host,catalog,onCategory,onTopic}) {
    const root=node('div','dw-root'),camera=node('div','dw-camera'),stage=node('div','dw-stage');
    const ground=node('div','dw-object-shadow'),tray=node('div','dw-case');
    tray.setAttribute('aria-hidden','true');stage.append(tray);
    const optics=node('div','dw-focus-optics');optics.setAttribute('aria-hidden','true');
    camera.append(ground,stage);root.append(camera,optics);host.append(root);
    const rows=new Map(catalog.map(cat=>[cat.id,cat]));
    const cells=new Map();
    const inserts=[];
    let cameraMatrix=new DOMMatrix(), running=null;
    const reels=new Map();
    let activeCat=null,activeTopic=null,finish=Promise.resolve(),resolveMotion=()=>{},timeout=0;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');

    for(const [id,bay] of Object.entries(bays)){
      const cat=rows.get(id);if(!cat)continue;
      const well=node('div','dw-well');well.dataset.category=id;
      const cuttingPlane=node('div','dw-floor-cut'),rim=node('div','dw-rim');
      const [a,b,c,d]=bay.corners;
      const slope=(c[1]-d[1])/(c[0]-d[0]);
      const floorY=x=>d[1]+(x-d[0])*slope;
      cuttingPlane.style.clipPath=polygon([[-1000,-1000],[1700,-1000],[1700,floorY(1700)],[-1000,floorY(-1000)]]);
      // The photographed rim of this well only. Other rows never get redrawn on top.
      rim.style.backgroundImage='url("art/desk-lip-'+id+'.webp")';
      rim.setAttribute('aria-hidden','true');
      const plate=node('div','dw-name-plate');plate.setAttribute('aria-hidden','true');
      const [px,py,pw,ph]=nameplates[id];
      plate.style.transform='matrix('+[pw/300,-.108*pw/300,.16*ph/64,ph/64,px,py].join(',')+')';
      if(id==='org')plate.append(node('i','dw-cinnabar'));
      const plateText=node('span','dw-plate-print');plateText.textContent=cat.label;plate.append(plateText);
      const hit=node('button','dw-category-hit');hit.type='button';hit.setAttribute('aria-label',cat.label);
      const xs=bay.corners.map(p=>p[0]),ys=bay.corners.map(p=>p[1]);
      const left=Math.min(...xs),top=Math.min(...ys);
      Object.assign(hit.style,{left:left+'px',top:top+'px',width:(Math.max(...xs)-left)+'px',height:(Math.max(...ys)-top)+'px'});
      hit.style.clipPath=polygon(bay.corners.map(([x,y])=>[x-left,y-top]));
      hit.addEventListener('click',()=>onCategory(id));
      const files=new Map();
      cat.topics.forEach((topic,i)=>{
        const position=bay.starts[i];
        const file=makeFolder(topic,position,i,()=>onTopic(id,topic.id));
        // Tall rear files have more exposed paper and a longer inertial lag.
        const backness=1-i/(cat.topics.length-1 || 1);
        const rowDepth=1-a[1]/500;
        file.lag=.036+.017*backness+.010*rowDepth;
        file.flex=4.1+1.6*backness;
        inserts.push(file);
        const sleeve=node('div','dw-file-plane');
        sleeve.style.setProperty('--dw-rest-clip',polygon([a,b,b,c,d,a]));
        sleeve.style.setProperty('--dw-lift-clip',polygon([[a[0]-14,a[1]-260],[b[0]-14,b[1]-260],[c[0]-14,c[1]-260],c,d,a]));
        // The side walls stop at the opening of this particular folder.
        // Above its lip, a loose card is free to move sideways into the air.
        const lipY=x=>position[1]-.105*(x-position[0]);
        const atLip=(back,front)=>{
          const backGap=lipY(back[0])-back[1], frontGap=lipY(front[0])-front[1];
          const fraction=backGap/(backGap-frontGap);
          const x=back[0]+(front[0]-back[0])*fraction;
          return [x,lipY(x)];
        };
        sleeve.style.setProperty('--dw-throw-clip',polygon([[-1000,-1000],[1700,-1000],
          [1700,lipY(1700)],atLip(b,c),c,d,atLip(a,d),[-1000,lipY(-1000)]]));
        sleeve.append(file.el);file.sleeve=sleeve;cuttingPlane.append(sleeve);files.set(topic.id,file);
      });
      well.append(cuttingPlane,rim,plate,hit);stage.append(well);cells.set(id,{well,files,hit,bay});
    }

    // Prepare both directions once. Every part runs on the same compositor
    // clock without JavaScript moving or measuring each folder on every frame.
    function buildReel(sign) {
      const stageFrames=[], groundFrames=[], files=inserts.map(()=>[]);
      for(let i=0;i<=shakeSegments;i++){
        const seconds=shakeSeconds*i/shakeSegments, swing=caseRock(seconds)*sign;
        const weight=swing*swing;
        stageFrames.push({transform:transformText(stagePose(swing))});
        groundFrames.push({
          transform:'translateX('+3.5*swing+'px) rotate(-7deg) scaleX('+(1-.038*weight)+')',
          opacity:1-.2*weight
        });
        inserts.forEach((file,f)=>files[f].push({transform:transformText(filePose(file,seconds,swing,sign))}));
      }
      const clip=(el,frames)=>new Animation(new KeyframeEffect(el,frames,shakeSeconds*1000),document.timeline);
      return [clip(stage,stageFrames),clip(ground,groundFrames),...inserts.map((file,f)=>clip(file.lift,files[f]))];
    }
    function clearShakePose() {
      if(!running)return;
      const animations=running;
      running=null;
      for(const animation of animations)animation.cancel();
    }
    function startShakeMotion(sign=1,start=document.timeline.currentTime) {
      clearShakePose();
      if(activeCat || reduced.matches)return start;
      const animations=reels.get(sign);
      running=animations;
      for(const animation of animations)animation.startTime=start;
      animations[0].finished.then(()=>{
        if(running===animations)clearShakePose();
      },()=>{});
      return start;
    }
    function getShakeMatrix(categoryId,topicId,seconds,sign=1) {
      const file=cells.get(categoryId)?.files.get(topicId);
      if(!file)return null;
      // The paper leaves between two compositor keyframes. Interpolate the
      // same translations and angles as the browser for an exact handoff.
      const n=Math.max(0,Math.min(shakeSegments,seconds/shakeSeconds*shakeSegments));
      const left=Math.floor(n), blend=n-left;
      const sample=index=>{
        const t=shakeSeconds*index/shakeSegments, swing=caseRock(t)*sign;
        return [stagePose(swing),filePose(file,t,swing,sign)];
      };
      const a=sample(left), b=sample(Math.ceil(n));
      const pose=i=>a[i].map((value,k)=>value+(b[i][k]-value)*blend);
      return cameraMatrix.multiply(around(pose(0),stagePivot)).multiply(file.placement).multiply(around(pose(1),filePivot));
    }
    function frame(){
      const w=host.clientWidth||440,h=host.clientHeight||953.33;
      let scale,centerX,centerY,destY;
      if(!activeCat){
        scale=w/730;centerX=377;centerY=353;destY=h*.535;
      }else{
        const cell=cells.get(activeCat),corners=cell.bay.corners;
        const starts=cell.bay.starts;
        const middle=starts[Math.floor(starts.length/2)];
        const file=activeTopic ? rows.get(activeCat).topics.findIndex(t=>t.id===activeTopic) : -1;
        // At normal zoom the selected bay occupies almost the phone's width;
        // the small additional approach when opening leaves the front divider visible.
        const chosen = file<0?middle:starts[file];
        scale=w/(middle[2]*(file<0?340:320));
        centerX=chosen[0]+chosen[2]*146;
        if(file<0){
          centerY=(starts[0][1]+corners[3][1])*.5;
          destY=h*.56;
        }else{
          centerY=chosen[1]-chosen[2]*91;
          destY=h*.542;
        }
      }
      cameraMatrix=new DOMMatrix([scale,0,0,scale,w*.5-centerX*scale,destY-centerY*scale]);
      camera.style.transform=cameraMatrix.toString();
    }
    function setRoute(categoryId,topicId,{immediate=false}={}){
      clearShakePose();
      const current=cells.get(categoryId),file=current?.files.get(topicId);
      const previousCat=activeCat;
      activeCat=current?categoryId:null;activeTopic=file?topicId:null;
      clearTimeout(timeout);resolveMotion();
      const instant=immediate||reduced.matches;
      const duration=activeCat===previousCat?900:1320;
      root.classList.toggle('dw-instant',instant);
      root.dataset.scope=activeTopic?'question':activeCat?'category':'overview';
      camera.style.transitionDuration=instant?'0ms':duration+'ms';
      for(const [id,cell] of cells){
        const selected=id===activeCat;
        cell.well.classList.toggle('dw-current',selected);
        cell.hit.hidden=!!activeCat;
        for(const [key,item] of cell.files){
          const open=selected&&key===activeTopic;
          item.el.classList.toggle('dw-open',open);
          item.sleeve.classList.toggle('dw-raised-plane',open);
          item.hit.hidden=!selected||!!activeTopic;
          item.slot.setAttribute('aria-hidden',String(!open));
        }
      }
      frame();
      if(instant){finish=Promise.resolve();}
      else{
        finish=new Promise(resolve=>{resolveMotion=resolve;timeout=setTimeout(resolve,duration+40);});
      }
      return finish;
    }
    const ob=new ResizeObserver(()=>{frame();});ob.observe(host);
    const motionPreference=()=>{if(reduced.matches)clearShakePose();};
    reduced.addEventListener('change',motionPreference);
    for(const sign of [-1,1])reels.set(sign,buildReel(sign));
    setRoute(null,null,{immediate:true});
    return {
      setRoute,startShakeMotion,getShakeMatrix,clearShakePose,finished:()=>finish,
      getTopicSlot:(category,topic)=>cells.get(category)?.files.get(topic)?.slot||null,
      getControl(category,topic){
        if(category)return topic?cells.get(category)?.files.get(topic)?.hit:cells.get(category)?.hit;
        if(activeTopic)return cells.get(activeCat).files.get(activeTopic).slot;
        if(activeCat)return cells.get(activeCat).files.values().next().value.hit;
        return cells.get('org').hit;
      },
      destroy(){clearShakePose();reduced.removeEventListener('change',motionPreference);ob.disconnect();clearTimeout(timeout);resolveMotion();root.remove();}
    };
  }
  window.createDeskWorld=createDeskWorld;
})();
