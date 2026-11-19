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

  function makeFolder(topic,position,index,onSelect) {
    const [x,y,s]=position;
    // Folder geometry is in a local 300-wide printing plane; only the camera and
    // this individual lift move. Buttons, printed tab, real cards stay together.
    const folder=node('div','dw-folder dw-'+pigments[index]);
    folder.dataset.topic=topic.id;folder.dataset.folioFolder='';
    folder.style.transform='matrix('+[s,-.105*s,.06*s,s,x,y].join(',')+')';
    const lift=node('div','dw-lift'),back=node('div','dw-backboard');
    const pages=node('div','dw-edge-stack');
    for(let i=0;i<4;i++){const edge=node('i','dw-edge');edge.style.setProperty('--i',i);pages.append(edge);}
    const slot=node('div','dw-paper-slot'),front=node('div','dw-front'),tab=node('span','dw-folder-tab');
    slot.setAttribute('aria-hidden','true');
    tab.textContent=topic.label;front.append(tab);
    const hit=node('button','dw-topic-hit');hit.type='button';hit.setAttribute('aria-label',topic.label);hit.hidden=true;
    hit.addEventListener('click',onSelect);
    lift.append(back,pages,slot,front,hit);folder.append(lift);
    return {el:folder,slot,hit,lift};
  }

  function createDeskWorld({host,catalog,onCategory,onTopic}) {
    const root=node('div','dw-root'),camera=node('div','dw-camera'),stage=node('div','dw-stage');
    const ground=node('div','dw-object-shadow'),tray=node('div','dw-case');
    tray.setAttribute('aria-hidden','true');stage.append(ground,tray);
    const optics=node('div','dw-focus-optics');optics.setAttribute('aria-hidden','true');
    camera.append(stage);root.append(camera,optics);host.append(root);
    const rows=new Map(catalog.map(cat=>[cat.id,cat]));
    const cells=new Map();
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
        const file=makeFolder(topic,bay.starts[i],i,()=>onTopic(id,topic.id));
        const sleeve=node('div','dw-file-plane');
        sleeve.style.setProperty('--dw-rest-clip',polygon([a,b,b,c,d,a]));
        sleeve.style.setProperty('--dw-lift-clip',polygon([[a[0]-14,a[1]-260],[b[0]-14,b[1]-260],[c[0]-14,c[1]-260],c,d,a]));
        sleeve.append(file.el);file.sleeve=sleeve;cuttingPlane.append(sleeve);files.set(topic.id,file);
      });
      well.append(cuttingPlane,rim,plate,hit);stage.append(well);cells.set(id,{well,files,hit,bay});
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
      camera.style.transform='matrix('+[scale,0,0,scale,w*.5-centerX*scale,destY-centerY*scale].join(',')+')';
    }
    function setRoute(categoryId,topicId,{immediate=false}={}){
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
    setRoute(null,null,{immediate:true});
    return {
      setRoute,finished:()=>finish,
      getTopicSlot:(category,topic)=>cells.get(category)?.files.get(topic)?.slot||null,
      getControl(category,topic){
        if(category)return topic?cells.get(category)?.files.get(topic)?.hit:cells.get(category)?.hit;
        if(activeTopic)return cells.get(activeCat).files.get(activeTopic).slot;
        if(activeCat)return cells.get(activeCat).files.values().next().value.hit;
        return cells.get('org').hit;
      },
      destroy(){ob.disconnect();clearTimeout(timeout);resolveMotion();root.remove();}
    };
  }
  window.createDeskWorld=createDeskWorld;
})();
