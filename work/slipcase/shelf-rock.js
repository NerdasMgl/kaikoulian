// The moving pieces occupy only the bounds of their own book. They all take
// their pixels from the same shelf texture and carry the original live type.
window.createShelfRock = function createShelfRock({art,cabinet,labels,paper,leafRepair,button,spineBox,shakeTime}) {
  const width=art.clientWidth, height=art.clientHeight;
  const sx=width/851, sy=height/1848;
  const chosenTopic=button.dataset.topic;
  const layer=make('sr-layer',cabinet);
  layer.setAttribute('aria-hidden','true');
  const books=[];
  const groups=Array.from(labels.children);
  const plateTops=[[336,579,567],[336,579,878],[336,579,1194],[338,579,1499]];
  const rowTops=[253,602,909,1225], rowBottoms=[605,924,1235,1550];
  let chosen;
  function make(className,parent) {
    const node=document.createElement('div');
    node.className=className;
    parent.append(node);
    return node;
  }
  function box(node,x,y,w,h) {
    Object.assign(node.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
  }
  function point(node,x,y) {
    node.style.left=x+'px'; node.style.top=y+'px';
  }
  function crop(node,x,y) {
    node.style.backgroundSize=width+'px '+height+'px';
    node.style.backgroundPosition=(-x)+'px '+(-y)+'px';
  }
  function copyPercentBox(from,to,x,y) {
    const n=key=>parseFloat(from.style[key]);
    box(to,n('left')*width/100-x,n('top')*height/100-y,n('width')*width/100,n('height')*height/100);
  }
  function polygon(points) {
    return 'polygon('+points.map(([x,y])=>x+'px '+y+'px').join(',')+')';
  }
  function transform(x,y,angle) {
    return 'translate('+x.toFixed(3)+'px,'+y.toFixed(3)+'px) rotate('+angle.toFixed(3)+'deg)';
  }
  function bounds(button) {
    const src=spineBox(button,width,height);
    const {x,y,w,h,dx,dy}=src;
    return {src,x:x-dx,y:y-dy,w:w+dx,h:h+dy};
  }
  let patchIndex=0;
  for(const [rowIndex,group] of groups.entries()){
    const row=make('sr-row',layer);
    const [left,right,top]=plateTops[rowIndex];
    const rowTop=rowTops[rowIndex]*sy, rowHeight=rowBottoms[rowIndex]*sy-rowTop;
    Object.assign(row.style,{top:rowTop+'px',height:rowHeight+'px',bottom:'auto'});
    // The fixed label projects in front of the spines at the bottom of the bay.
    row.style.clipPath=polygon([[0,0],[width,0],[width,rowHeight],[right*sx,rowHeight],
      [right*sx,(top+2)*sy-rowTop],[left*sx,(top+8)*sy-rowTop],[left*sx,rowHeight],[0,rowHeight]]);
    const inRow=Array.from(group.querySelectorAll('button'));
    const sockets=make('sr-sockets',row);
    for(const [col,original] of inRow.entries()){
      const b=bounds(original), s=b.src;
      const slope=s.w*.032*sy/sx;
      const outline=polygon([[0,0],[s.w,-slope],[b.w,s.dy-slope],
        [b.w,b.h-slope],[s.dx,b.h],[col===0?0:s.dx,col===0?b.h-s.dy*.52:s.dy]]);
      const socket=make('sr-row-piece',sockets);
      box(socket,b.x,b.y-rowTop,b.w,b.h);socket.style.clipPath=outline;
      const wrap=make('sr-book',row);
      wrap.dataset.rockTopic=original.dataset.topic;
      box(wrap,b.x,b.y-rowTop,b.w,b.h);
      const pivotX=s.dx+s.w*(.44+((col+rowIndex)%3)*.055);
      wrap.style.transformOrigin=pivotX+'px '+(b.h-1)+'px';
      const face=make('sr-face',wrap);face.style.clipPath=outline;crop(face,b.x,b.y);
      const patch=paper.children[patchIndex++].cloneNode(true);
      const patchLayer=make('shelf-paper',face);patchLayer.append(patch);
      copyPercentBox(patch,patch,b.x,b.y);
      const sourceTitle=original.querySelector('.shelf-spine-title');
      const titleBox=make('shelf-spot',face);titleBox.dataset.cat=original.dataset.cat;
      copyPercentBox(original,titleBox,b.x,b.y);
      titleBox.append(sourceTitle.cloneNode(true));
      // The printed ginkgo and its repair have a different origin than the spine.
      if(original.dataset.topic==='quote'){
        const repair=make('shelf-leaf-repair',face);
        box(repair,leafRepair.offsetLeft-b.x,leafRepair.offsetTop-b.y,
          leafRepair.offsetWidth,leafRepair.offsetHeight);
      }
      if(!original.querySelector('.shelf-leaf').hidden){
        const bookmarkBox=make('shelf-spot',wrap);copyPercentBox(original,bookmarkBox,b.x,b.y);
        bookmarkBox.append(original.querySelector('.shelf-leaf').cloneNode(true));
      }
      const hinge=make('sr-hinge',wrap);
      point(hinge,s.dx+s.w/2,s.dy+s.h/2);
      const book={wrap,hinge,socket,src:s,rowIndex,col};
      const picked=original.dataset.topic===chosenTopic;
      if(picked)chosen=book;
      books.push(book);
      // Delayed compressions travel along each row. Every book has a slightly
      // different mass, delay and pivot. The departing one builds a forward lean.
      const keyframes=[];
      const lag=(col*.022+rowIndex*.031)%0.13;
      const amplitude=2.9+((rowIndex+col*2)%5)*.43;
      const direction=col===0?1:-1;
      for(let k=0;k<=24;k++){
        const t=k/24;
        const phase=Math.max(0,t-lag);
        const forced=Math.sin(phase*Math.PI*5)*Math.min(1,phase*10)*Math.sin(Math.PI*t*.94);
        const slip=Math.max(0,(t-.58)/.42);
        const angle=amplitude*forced+(picked?direction*slip*5.1:0);
        const x=forced*width*.004+(picked?direction*slip*width*.006:0);
        const y=-Math.abs(forced)*height*.001-(picked?slip*height*.003:0);
        keyframes.push({offset:t,transform:transform(x,y,angle)});
      }
      book.animation=wrap.animate(keyframes,{duration:shakeTime,easing:'linear',fill:'forwards'});
    }
  }
  cabinet.classList.add('sr-active');
  function release(){
    const at=chosen.hinge.getBoundingClientRect();
    const origin=art.getBoundingClientRect();
    const matrix=new DOMMatrixReadOnly(getComputedStyle(chosen.wrap).transform);
    const roll=Math.atan2(matrix.b,matrix.a)*180/Math.PI;
    const dx=(at.left-origin.left)*width/origin.width-chosen.src.x-chosen.src.w/2;
    const dy=(at.top-origin.top)*height/origin.height-chosen.src.y-chosen.src.h/2;
    chosen.wrap.hidden=true;
    chosen.socket.classList.add('sr-vacant');
    // The immediately adjacent books settle partway into the vacated space.
    for(const book of books){
      if(book===chosen)continue;
      const last=getComputedStyle(book.wrap).transform;
      const distance=chosen.col-book.col;
      const near=chosen.rowIndex===book.rowIndex && Math.abs(distance)===1;
      const lean=near?Math.sign(distance)*2.2:0;
      const nudge=near?Math.sign(distance)*width*.003:0;
      book.animation.cancel();
      book.animation=book.wrap.animate([{transform:last},
        {transform:transform(nudge*.75,0,lean*1.35),offset:.6},
        {transform:transform(nudge,0,lean)}],{duration:420,easing:'ease-out',fill:'forwards'});
    }
    return {dx,dy,roll};
  }
  function destroy(){
    for(const book of books)book.animation.cancel();
    layer.remove();cabinet.classList.remove('sr-active');
  }
  return {release,destroy};
};
