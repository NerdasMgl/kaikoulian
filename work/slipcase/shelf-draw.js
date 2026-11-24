// A book is carried from the photographed spine to the hinge of the real reader.
window.createShelfDraw = function createShelfDraw({root,art,reader,cover}) {
  const shelf = art.parentElement;
  const labels = art.querySelector('#shelf-buttons');
  const leafRepair = art.querySelector('#leaf-repair');
  const paper = art.querySelector('.shelf-paper');
  const nativeWidth=851, nativeHeight=1848;
  // Front faces on the four sloping shelf boards, in the artwork's coordinates.
  const rows = [
    {edges:[137,224,314,410,496,581,666,752], top:341, bottom:588, slope:.034, topDepth:24, plate:[336,567,243,57]},
    {edges:[157,247,343,440,538,635,734], top:671, bottom:900, slope:.032, topDepth:24, plate:[336,878,243,58]},
    {edges:[169,273,388,505,626,742], top:984, bottom:1215, slope:.032, topDepth:25, plate:[336,1194,243,60]},
    {edges:[154,241,332,420,509,598,687,780], top:1299, bottom:1524, slope:.032, topDepth:25, plate:[338,1499,241,59]}
  ];
  let current = null;
  let weave;
  function element(name,parent){
    const el=document.createElement('div');el.className=name;
    if(parent)parent.append(el);
    return el;
  }
  function setBox(el,x,y,w,h){
    Object.assign(el.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
  }
  // Sample one unlettered patch of the original cloth for the broad cover face.
  const source = getComputedStyle(art).backgroundImage.match(/^url\(["']?(.*?)["']?\)$/);
  if(source){
    const image=new Image();
    image.onload=()=>{
      try {
        const tile=document.createElement('canvas');tile.width=tile.height=48;
        tile.getContext('2d').drawImage(image,62,841,48,48,0,0,48,48);
        weave='url("'+tile.toDataURL('image/png')+'")';
      } catch { /* CSS supplies the weave if canvas export is unavailable. */ }
    };
    image.src=source[1];
  }

  function spineBox(button,width,height) {
    const group=button.parentElement;
    const rowIndex=[...labels.children].indexOf(group),row=rows[rowIndex];
    const column=[...group.querySelectorAll('button')].indexOf(button);
    const left=row.edges[column],right=row.edges[column+1];
    const rise=(left-row.edges[0])*row.slope;
    const top=row.top-rise;
    const bottom=row.bottom-rise;
    return {
      x:left/nativeWidth*width, y:top/nativeHeight*height,
      w:(right-left)/nativeWidth*width,h:(bottom-top)/nativeHeight*height,
      dx:21/nativeWidth*width,dy:row.topDepth/nativeHeight*height,rowIndex
    };
  }
  function plaqueInFront(cabinet, rowIndex, width, height){
    const [x,y,w,h]=rows[rowIndex].plate;
    const plate=element('sd-plaque',cabinet);
    setBox(plate,x/nativeWidth*width,y/nativeHeight*height,w/nativeWidth*width,h/nativeHeight*height);
    const skin=element('sd-skin',plate);
    setBox(skin,-x/nativeWidth*width,-y/nativeHeight*height,width,height);
    const patches=element('shelf-paper',skin);
    if(paper?.children[25+rowIndex])patches.append(paper.children[25+rowIndex].cloneNode(true));
    const heading=labels.children[rowIndex].querySelector('h2').cloneNode(true);
    heading.removeAttribute('id');skin.append(heading);
    plate.setAttribute('aria-hidden','true');
  }

  function spineSkin(face,button,sourceBox,artWidth,artHeight,depth,bookHeight){
    const skin=element('sd-skin',face);
    setBox(skin,0,0,artWidth,artHeight);
    skin.style.transform='scale('+depth/sourceBox.w+','+bookHeight/sourceBox.h+') translate('+
      -sourceBox.x+'px,'+-sourceBox.y+'px)';
    const clean=element('shelf-paper',skin);
    const index=[...labels.querySelectorAll('button')].indexOf(button);
    if(paper?.children[index]) clean.append(paper.children[index].cloneNode(true));
    const copy=element('shelf-spot',skin);
    copy.dataset.cat=button.dataset.cat;
    copy.style.cssText=button.style.cssText;
    copy.append(button.querySelector('.shelf-spine-title').cloneNode(true));
  }
  // Split the full binding at the reader's actual horizontal gutter. The
  // printed faces are the two original DOM pages, including their type layout.
  function bindFlightPages(title,button,src,aw,ah,rect,units) {
    const surface=cover.querySelector('#page-surface');
    const upper=surface.querySelector('.page-left'), lower=surface.querySelector('.page-right');
    const upperRect=upper.getBoundingClientRect(), lowerRect=lower.getBoundingClientRect();
    const area=surface.getBoundingClientRect(), canvas=surface.querySelector('#flip-canvas');
    const width=rect.width*units.x, height=rect.height*units.y;
    const hinge=(lowerRect.top-rect.top)*units.y;
    const x=(rect.left-area.left)*units.x, y=(rect.top-area.top)*units.y;
    const nodes=[];
    function board(name,top,boardHeight) {
      const leaf=element(name,surface);nodes.push(leaf);
      setBox(leaf,x,y+top,width,boardHeight);
      return leaf;
    }
    function bindPage(page,box,boardTop,holder) {
      const mount=element('sd-page-mount',holder);
      setBox(mount,(box.left-rect.left)*units.x,(box.top-rect.top)*units.y-boardTop,
             box.width*units.x,box.height*units.y);
      mount.append(page);
    }
    const lowerBoard=board('sd-lower-leaf',hinge,height-hinge);
    lowerBoard.style.backgroundSize=width+'px '+height+'px';
    bindPage(lower,lowerRect,hinge,lowerBoard);
    const upperBoard=board('sd-upper-leaf',0,hinge);
    const leafFace=element('sd-page-face',upperBoard);
    leafFace.style.backgroundSize=width+'px '+height+'px';
    bindPage(upper,upperRect,0,leafFace);
    const cloth=element('sd-front',upperBoard);
    const print=element('sd-cover-label',cloth);
    print.textContent=title;print.style.fontSize=hinge*.10+'px';
    if(weave)cloth.style.setProperty('--sd-weave',weave);
    const depth=Math.max(10,width*.055);
    upperBoard.style.setProperty('--cover-depth',depth+'px');
    const spine=board('sd-spine',hinge,depth);
    // Turn the original photographed spine into local book coordinates. Its
    // title is still upright when the book leaves the shelf edge-on.
    const spinePrint=element('sd-spine-print',spine);
    setBox(spinePrint,0,0,depth,width);
    spinePrint.style.transform='translateY('+depth+'px) rotate(-90deg)';
    spineSkin(spinePrint,button,src,aw,ah,depth,width);
    const lip=element('sd-pages',lowerBoard);lip.style.height=depth+'px';
    let bound=true;
    return {upperBoard,spine,lip,depth,hinge,restore(){
      if(!bound)return;
      bound=false;
      surface.insertBefore(upper,canvas);surface.insertBefore(lower,canvas);
      nodes.forEach(node=>node.remove());
    }};
  }
  function cancel(){
    if(!current)return;
    const state=current;current=null;
    state.aborted=true;state.cleanup();
  }
  async function play({button,title,prepareReader,showReader,onShake,onDrop,reduced=false}){
    cancel();
    if(!button||!button.isConnected)return false;
    const state={animations:[],aborted:false,cleanup:()=>{}};
    current=state;
    const animate=(node,frames,duration,easing='linear')=>{
      const a=node.animate(frames,{duration,easing,fill:'forwards'});
      a.finished.catch(()=>{});
      state.animations.push(a);
      return a.finished;
    };
    const phase=p=>{root.dataset.drawPhase=p;};
    root.classList.add('sd-running');
    const origin=root.getBoundingClientRect();
    const aw=art.clientWidth,ah=art.clientHeight;
    const src=spineBox(button,aw,ah);
    const oldLabelParent=labels.parentNode,afterLabels=labels.nextSibling;
    const oldLeafParent=leafRepair.parentNode,afterLeaf=leafRepair.nextSibling;
    const fill=element('sd-desk-fill'),cabinet=element('sd-cabinet');
    const air=element('sd-air'),ground=element('sd-ground');
    [air,ground,fill].forEach(node=>node.setAttribute('aria-hidden','true'));
    const cabinetPaper=paper?.cloneNode(true);
    art.prepend(fill,ground,cabinet);
    if(cabinetPaper)cabinet.append(cabinetPaper);
    cabinet.append(leafRepair,labels);
    root.append(air);
    const watchSize=new ResizeObserver(()=>{
      if(current!==state)return;
      const now=root.getBoundingClientRect();
      if(Math.abs(now.width-origin.width)>2 || Math.abs(now.height-origin.height)>2)cancel();
    });
    watchSize.observe(root);
    let cleaned=false,assembly=null,sway=null;
    state.cleanup=()=>{
      if(cleaned)return;cleaned=true;
      watchSize.disconnect();
      for(const a of state.animations)a.cancel();
      sway?.destroy();assembly?.restore();
      if(oldLabelParent)oldLabelParent.insertBefore(labels,afterLabels?.parentNode===oldLabelParent?afterLabels:null);
      if(oldLeafParent)oldLeafParent.insertBefore(leafRepair,afterLeaf?.parentNode===oldLeafParent?afterLeaf:null);
      button.classList.remove('sd-book-away');
      cover.classList.remove('sd-flight-book');cover.style.removeProperty('--sd-hinge');delete cover.dataset.open;
      fill.remove();cabinet.remove();air.remove();ground.remove();root.style.removeProperty('--sd-desk-texture');
      root.classList.remove('sd-running','sd-airborne','sd-arrived');
      delete root.dataset.drawPhase;
    };
    try {
      phase('shake');prepareReader();
      const rect=cover.getBoundingClientRect();
      // Convert displayed pixels back to CSS pixels in the desktop phone preview.
      const units={x:root.clientWidth/origin.width,y:root.clientHeight/origin.height};
      const w=rect.width*units.x,h=rect.height*units.y;
      if(reduced||!aw||!ah||!w||!h||typeof cover.animate!=='function'){
        showReader();return true;
      }
      const slot=element('sd-slot',cabinet);slot.hidden=true;
      setBox(slot,src.x-src.dx,src.y-src.dy,src.w+src.dx,src.h+src.dy);
      plaqueInFront(cabinet,src.rowIndex,aw,ah);
      assembly=bindFlightPages(title,button,src,aw,ah,rect,units);
      cover.classList.add('sd-flight-book');
      const grain=getComputedStyle(reader).getPropertyValue('--book-desk-texture');
      ground.style.setProperty('--sd-floor-texture',grain);
      root.style.setProperty('--sd-desk-texture',grain);
      const shadow=element('sd-shadow',air);
      const x=src.x+src.w/2,y=src.y+src.h/2;
      const landX=aw*.51,landY=ah*.835;
      const sign=x>aw*.54?-1:1;
      const restScale=Math.min(.52,ah*.35/h);
      const restWidth=Math.min(.62,restScale*1.25);
      const bookLeft=(rect.left-origin.left)*units.x,bookTop=(rect.top-origin.top)*units.y;
      const midX=bookLeft+w/2,midY=bookTop+assembly.hinge;
      cover.style.setProperty('--sd-hinge',assembly.hinge+'px');
      // A quarter turn lets the shelf's vertical spine become the reader's
      // horizontal gutter. All poses share this physical line of attachment.
      const pose=(cx,cy,sx,sy,sz,pitch,roll,yaw=0)=>
        'translate3d('+(cx-midX)+'px,'+(cy-midY)+'px,0) perspective(1250px) '+
        'rotateZ('+roll+'deg) rotateX('+pitch+'deg) rotateY('+yaw+'deg) '+
        'scale3d('+sx+','+sy+','+sz+')';
      const cabinetPose=(dx,dy,angle,scale=1)=>
        'translate('+dx+'px,'+dy+'px) rotate('+angle+'deg) scale('+scale+')';
      const rocking=n=>cabinetPose(n*aw*.016,0,n*1.65);
      const retreat=cabinetPose(0,-ah*.16,-.55,.76);
      const dock=pose(midX,midY,1,1,1,0,0);
      const highY=Math.min(landY-Math.max(68,ah*.115),y+(landY-y)*.60);
      const shelfScale=src.h/w,thicknessScale=src.w/assembly.depth;
      const release=pose(x+sign*aw*.036,y+ah*.018,shelfScale*1.1,shelfScale*1.1,thicknessScale*.85,-68,74);
      const opening=pose(x+(landX-x)*.48,y+(highY-y)*.40,restWidth*.81,restScale*.85,restScale,-8,33);
      const above=pose(landX-sign*aw*.015,highY,restWidth*.96,restScale,restScale,43,sign*5);
      const contact=pose(landX,landY,restWidth,restScale,restScale,55,sign*4);
      const rest=pose(landX,landY-1,restWidth,restScale,restScale,53,sign*4);
      setBox(shadow,bookLeft,bookTop,w,h);
      shadow.style.transformOrigin='50% '+assembly.hinge+'px';
      shadow.style.transform=contact;
      const shakeTime=700,releaseTime=210,unfoldTime=620,descentTime=320;
      const landAt=shakeTime+releaseTime+unfoldTime+descentTime;
      onShake?.({releaseAt:shakeTime,landAt});
      sway=window.createShelfRock({art,cabinet,labels,paper,leafRepair,button,spineBox,shakeTime});
      await animate(cabinet,[
        {transform:rocking(0)},{transform:rocking(-.55)},{transform:rocking(.9)},
        {transform:rocking(-1)},{transform:rocking(.65)},{transform:rocking(0)}
      ],shakeTime,'ease-in-out');
      if(state.aborted)return false;
      const exit=sway.release();
      const lean=exit.roll*Math.PI/180;
      const start=pose(x+exit.dx+src.w/2*Math.cos(lean),y+exit.dy+src.w/2*Math.sin(lean),
        shelfScale,shelfScale,thicknessScale,-90,90+exit.roll);
      button.classList.add('sd-book-away');slot.hidden=false;
      phase('release');root.classList.add('sd-airborne');
      animate(cabinet,[{transform:rocking(0)},{transform:rocking(-.26),offset:.10},
        {transform:rocking(.14),offset:.22},{transform:retreat}],releaseTime+unfoldTime,'cubic-bezier(.32,0,.33,1)');
      animate(ground,[{opacity:0},{opacity:1}],releaseTime+unfoldTime*.45);
      if(paper)animate(paper,[{opacity:1},{opacity:0}],releaseTime);
      for(const chrome of art.querySelectorAll(':scope > .shelf-title,:scope > button')) {
        animate(chrome,[{opacity:1},{opacity:0}],releaseTime);
      }
      await animate(cover,[{transform:start},{transform:release}],releaseTime,'cubic-bezier(.22,.14,.76,.87)');
      if(state.aborted)return false;
      phase('unfold');
      animate(shadow,[{opacity:0,filter:'blur(24px)'},{opacity:.13,filter:'blur(19px)'}],unfoldTime);
      animate(assembly.spine,[{opacity:1},{opacity:0}],unfoldTime*.67);
      animate(assembly.lip,[{opacity:1},{opacity:0}],unfoldTime*.85);
      await Promise.all([
        animate(assembly.upperBoard,[{transform:'translateZ('+assembly.depth+'px) rotateX(-180deg)'},
          {transform:'translateZ('+assembly.depth*.82+'px) rotateX(-150deg)',offset:.18},
          {transform:'translateZ('+assembly.depth*.22+'px) rotateX(-45deg)',offset:.65},
          {transform:'translateZ(0px) rotateX(0deg)'}],unfoldTime,'cubic-bezier(.32,.06,.21,1)'),
        animate(cover,[{transform:release},{transform:opening,offset:.48},{transform:above}],unfoldTime,'cubic-bezier(.3,.02,.45,1)')
      ]);
      if(state.aborted)return false;
      // Both printed faces are fully up now. The last part of the fall is still
      // in the air; contact does not hinge a board or turn a page.
      assembly.restore();cover.dataset.open='true';phase('descend');
      animate(shadow,[{opacity:.13,filter:'blur(19px)'},
        {opacity:.47,filter:'blur(7px)'}],descentTime,'ease-in');
      await animate(cover,[{transform:above},{transform:contact}],descentTime,'cubic-bezier(.36,.08,.72,.62)');
      if(state.aborted)return false;
      phase('land');onDrop?.();
      await animate(cover,[{transform:contact},{transform:rest}],120,'ease-out');
      if(state.aborted)return false;
      phase('hold');
      await animate(cover,[{transform:rest},{transform:rest}],520);
      if(state.aborted)return false;
      phase('approach');showReader();
      const pushTime=1420;
      animate(shadow,[{opacity:.47,transform:rest},{opacity:0,transform:dock}],pushTime,'cubic-bezier(.38,.04,.25,1)');
      animate(cabinet,[{transform:retreat},{transform:cabinetPose(0,-ah*.31,-.5,.96)}],pushTime);
      animate(shelf,[{opacity:1},{opacity:.99,offset:.13},{opacity:0}],pushTime*.92,'ease-in-out');
      await animate(cover,[{transform:rest},{transform:dock}],pushTime,'cubic-bezier(.38,.04,.25,1)');
      if(state.aborted)return false;
      phase('ready');root.classList.add('sd-arrived');
      const controls=[reader.querySelector('.book-nav'),reader.querySelector('.turn-nav'),reader.querySelector('#answer-btn')];
      await Promise.all(controls.map(el=>animate(el,[{opacity:0},{opacity:1}],150,'ease-out')));
      return !state.aborted;
    } catch(error) {
      if(state.aborted || error.name==='AbortError')return false;
      throw error;
    } finally {
      state.cleanup();
      if(current===state)current=null;
    }
  }
  const take = window.createShelfTake?.({
    root, art, shelf, reader, cover, element, setBox, spineBox, plaqueInFront, bindFlightPages
  });
  return {play,cancel,take};
};
