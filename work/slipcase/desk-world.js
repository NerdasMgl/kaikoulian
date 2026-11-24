(() => {
  'use strict';

  // Affine registration of the four bays on the 1040 × 940 cloth tray.
  const stagePoint = (u,v) => [55+774*u+185*v,128-75*u+673*v];
  const cornersOf = (u,v,width,depth) => [
    stagePoint(u,v),stagePoint(u+width,v),stagePoint(u+width,v+depth),stagePoint(u,v+depth)
  ];
  const bays = {analysis:[0,0],people:[.5,0],urgent:[0,.5],org:[.5,.5]};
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
  const stagePivot=[537,670], filePivot=[150,225*.85];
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

  function makeFolder(topic,position,pigment,onSelect) {
    const [x,y,s]=position;
    // Buttons, the printed tab and the real cards share a 300-wide folder plane.
    const folder=node('div','dw-folder dw-'+pigment);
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

    function addDivider(parent,u,v,endU,endV,main=false){
      const start=stagePoint(u,v), end=stagePoint(endU,endV);
      const thickness=main?8:4.5, drop=main?11:7.5;
      const alongSide=u===endU;
      const lip=alongSide?[thickness,-.097*thickness]:[.275*thickness,thickness];
      const front=[start[0]+lip[0],start[1]+lip[1]], far=[end[0]+lip[0],end[1]+lip[1]];
      const face=(name,points)=>{
        const surface=node('i','dw-divider '+name);
        const xs=points.map(point=>point[0]),ys=points.map(point=>point[1]);
        const left=Math.min(...xs),top=Math.min(...ys);
        surface.setAttribute('aria-hidden','true');
        Object.assign(surface.style,{left:left+'px',top:top+'px',width:Math.max(...xs)-left+'px',
          height:Math.max(...ys)-top+'px',clipPath:polygon(points.map(([x,y])=>[x-left,y-top]))});
        parent.append(surface);
      };
      face('dw-divider-face',[front,far,[far[0],far[1]+drop],[front[0],front[1]+drop]]);
      face('dw-divider-edge',[start,end,far,front]);
    }

    for(const [id,[u,v]] of Object.entries(bays)){
      const category=rows.get(id);
      if(!category)continue;
      const well=node('div','dw-well'), files=new Map();
      well.dataset.category=id;
      const corners=cornersOf(u,v,.5,.5);
      const gridU=u+.012, gridV=v+.017, pocketWidth=.238, pocketDepth=.212;
      let offset=0;
      for(let index=0;index<4;index++){
        const column=index%2,row=Math.floor(index/2);
        const pocketU=gridU+column*pocketWidth,pocketV=gridV+row*pocketDepth;
        const pocket=node('div','dw-pocket');
        pocket.dataset.pocket=String(index);
        well.append(pocket);
        const [a,b,c,d]=cornersOf(pocketU+.003,pocketV+.003,pocketWidth-.006,pocketDepth-.006);
        // Put the spare folders into successive pockets, in catalog order. The
        // rear title remains above its neighbour's cover and is independently tappable.
        const count=Math.floor(category.topics.length/4)+(index<category.topics.length%4?1:0);
        const topics=category.topics.slice(offset,offset+count);
        offset+=count;
        topics.forEach((topic,depth)=>{
          const frontness=count>1?depth/(count-1):.5;
          const [x,y]=stagePoint(pocketU+.009,pocketV+.028+.073*frontness);
          const position=[x,y,.595];
          const pigment=id==='org'&&topic.id==='events'?'clay':(index+depth)%2===0?'moss':'buff';
          const file=makeFolder(topic,position,pigment,()=>onTopic(id,topic.id));
          file.el.dataset.depth=String(depth);
          if(depth<count-1){
            // The following folder covers the lower part of this one. Keep the
            // button's centre on the exposed band for touch and accessibility.
            const step=.073/(count-1);
            const exposed=step*(673+.105*185)/position[2];
            file.hit.style.height=Math.min(194,Math.floor(exposed-4))+'px';
          }
          file.position=position;
          file.lag=.036+.017*(1-frontness)+.01*(1-pocketV);
          file.flex=4.1+1.6*(1-frontness);
          inserts.push(file);
          const sleeve=node('div','dw-file-plane');
          sleeve.style.setProperty('--dw-rest-clip',polygon([a,b,b,c,d,a]));
          // When lifted, the paper can clear the side walls. Preserve the far
          // front lip during the entire transition, including reverse motion.
          sleeve.style.setProperty('--dw-lift-clip',polygon([[a[0]-190,a[1]-240],
            [b[0]+190,b[1]-240],[c[0]+190,c[1]-8],c,d,[d[0]-190,d[1]-8]]));
          const lipY=px=>y-.105*(px-x);
          const atLip=(back,front)=>{
            const backGap=lipY(back[0])-back[1],frontGap=lipY(front[0])-front[1];
            const f=backGap/(backGap-frontGap),px=back[0]+(front[0]-back[0])*f;
            return [px,lipY(px)];
          };
          sleeve.style.setProperty('--dw-throw-clip',polygon([[-1000,-1000],[1950,-1000],
            [1950,lipY(1950)],atLip(b,c),c,d,atLip(a,d),[-1000,lipY(-1000)]]));
          sleeve.append(file.el);file.sleeve=sleeve;pocket.append(sleeve);files.set(topic.id,file);
        });
      }
      addDivider(well,gridU+pocketWidth,gridV,gridU+pocketWidth,gridV+pocketDepth*2);
      addDivider(well,gridU,gridV+pocketDepth,gridU+pocketWidth*2,gridV+pocketDepth);
      const plate=node('div','dw-name-plate');plate.setAttribute('aria-hidden','true');
      const [px,py]=stagePoint(u+.041,v+.418);
      plate.style.transform=new DOMMatrix([1.08,-.105,.14,.77,px,py]).toString();
      if(id==='org')plate.append(node('i','dw-cinnabar'));
      const plateText=node('span','dw-plate-print');plateText.textContent=category.label;plate.append(plateText);
      const hit=node('button','dw-category-hit');hit.type='button';hit.setAttribute('aria-label',category.label);
      const xs=corners.map(point=>point[0]),ys=corners.map(point=>point[1]);
      const left=Math.min(...xs),top=Math.min(...ys);
      Object.assign(hit.style,{left:left+'px',top:top+'px',width:(Math.max(...xs)-left)+'px',height:(Math.max(...ys)-top)+'px'});
      hit.style.clipPath=polygon(corners.map(([x,y])=>[x-left,y-top]));
      hit.addEventListener('click',()=>onCategory(id));
      well.append(plate,hit);stage.append(well);
      const back=stagePoint(gridU+.009,gridV),front=stagePoint(gridU+pocketWidth*2,gridV+pocketDepth*2);
      cells.set(id,{well,files,hit,corners,back,front});
    }
    addDivider(stage,.496,0,.496,.993,true);
    addDivider(stage,.004,.494,.995,.494,true);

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
        scale=Math.min(w/1046,h*.66/910);
        centerX=516;centerY=455;destY=h*.535;
      }else{
        const cell=cells.get(activeCat),file=cell.files.get(activeTopic);
        if(file){
          const [x,y,s]=file.position;
          // All scales refer to the same tab. In the close-up, the original
          // 300-unit folio fills most of the width and still has room to lift.
          scale=Math.min(w/(s*337),h*.65/(s*335));
          centerX=x+s*150;centerY=y-s*61;destY=h*.54;
        }else{
          const [a,b,c,d]=cell.corners;
          scale=Math.min((w-5)/(cell.front[0]-cell.back[0]),h*.70/(d[1]-b[1]));
          centerX=(cell.back[0]+cell.front[0])*.5;centerY=(a[1]+c[1])*.5;destY=h*.54;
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
      getTopicSlot:(category,topic)=>cells.get(category)?.files.get(topic)?.slot || null,
      getControl(category,topic){
        if(category)return topic?cells.get(category)?.files.get(topic)?.hit:cells.get(category)?.hit;
        if(activeTopic)return cells.get(activeCat).files.get(activeTopic).slot;
        if(activeCat)return cells.get(activeCat).files.values().next().value?.hit;
        return cells.values().next().value?.hit;
      },
      destroy(){clearShakePose();reduced.removeEventListener('change',motionPreference);ob.disconnect();clearTimeout(timeout);resolveMotion();root.remove();}
    };
  }
  window.createDeskWorld=createDeskWorld;
})();
