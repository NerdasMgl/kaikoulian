(() => {
  'use strict';

  // Measured on the original photograph. Positions run from the front lip
  // to the back well. The additional stations let a real sheet disappear
  // behind the wooden rim at one end and into the stack at the other.
  const stations = [
    // top left, width, slope, text baseline, title inset, numeral size, title size
    [-67,1574,771,.145,90,167,70,43],
    [-14,1312,758,.132,99,180,67,42],
    [51,1174,720,.115,96,172,68,45],
    [116,879,704,.093,163,179,96,63],
    [179,765,658,.077,78,153,64,44],
    [250,677,625,.068,73,149,55,40],
    [278,699,580,.061,60,130,47,34]
  ];
  const W=852, H=1846, artTop=630, artBottom=1720;
  const nativeAssets={empty:'art/picker-empty.webp',front:'art/picker-front.webp',paper:'art/picker-paper.webp'};
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const turn=(a,b)=>a*b>0 ? 2*a*b/(a+b) : 0;
  const closest=i=>String(i+1).padStart(2,'0');

  // Monotone Hermite interpolation keeps the paper travelling at continuous
  // speed through each station, including the deep gap around the active card.
  function pose(z){
    const t=clamp(z+3,0,6);
    const i=Math.min(5,Math.floor(t)),u=t-i,v=1-u;
    const a=stations[i],b=stations[i+1],p=stations[Math.max(0,i-1)],n=stations[Math.min(6,i+2)];
    return a.map((x,k)=>{
      const d=b[k]-x;
      const m=i===0?d:turn(x-p[k],d),m1=i===5?d:turn(d,n[k]-b[k]);
      return v*v*(1+2*u)*x+v*v*u*m + u*u*(3-2*u)*b[k]-u*u*v*m1;
    });
  }
  function imageOf(source){
    if(!source)return Promise.resolve(null);
    if(typeof source!=='string')return Promise.resolve(source);
    return new Promise(resolve=>{
      const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>resolve(null);img.src=source;
    });
  }
  function createCardPicker({host,questions,onDetent=()=>{},onChoose=()=>{},initialIndex=2,assets={}}){
    const limit=Math.max(0,questions.length-1);
    const start=clamp(Math.round(initialIndex)||0,0,limit);
    const canvas=document.createElement('canvas'),touch=document.createElement('div');
    const ctx=canvas.getContext('2d',{alpha:true});
    const narrow=window.matchMedia('(prefers-reduced-motion: reduce)');
    canvas.className='card-picker__art';canvas.width=W;canvas.height=artBottom-artTop;canvas.setAttribute('aria-hidden','true');
    touch.className='card-picker__touch';
    host.classList.add('card-picker');
    host.setAttribute('role','listbox');host.setAttribute('aria-label','题卡');host.setAttribute('aria-orientation','vertical');
    if(document.getElementById('pickerHelp'))host.setAttribute('aria-describedby','pickerHelp');
    host.tabIndex=0;
    host.append(canvas,touch);

    let position=start,target=start,aligned=start,active=-1,frame=0,clock=0;
    let empty,front,grain=null,settleTimer=0,pointer=null,skipClick=false,dead=false;
    const abort=new AbortController();
    const listen=(object,name,fn,options={})=>object.addEventListener(name,fn,{...options,signal:abort.signal});
    const choose=i=>{if(questions[i])onChoose(i,questions[i]);};
    const uid='sc-'+Math.random().toString(36).slice(2,10);
    const options=questions.map((q,i)=>{
      const btn=document.createElement('button');
      btn.type='button';btn.className='card-picker__option';btn.id=uid+'-'+i;
      btn.setAttribute('role','option');btn.setAttribute('aria-label',closest(i)+' '+q.title);btn.tabIndex=-1;
      btn.setAttribute('aria-selected','false');
      btn.dataset.index=i;btn.dataset.question=q.id||String(i);
      touch.append(btn);
      return btn;
    });
    host.dataset.detentIndex=String(start);
    function updateSelection(){
      const next=clamp(Math.round(position),0,limit);
      if(next===active)return;
      if(options[active])options[active].setAttribute('aria-selected','false');
      active=next;
      if(!options[next])return;
      options[next].setAttribute('aria-selected','true');
      host.setAttribute('aria-activedescendant',options[next].id);
      host.dataset.selectedIndex=String(next);host.dataset.selectedId=questions[next].id||String(next);
    }
    function detent(i,notify){
      if(i<0||i>limit||i===aligned)return;
      aligned=i;host.dataset.detentIndex=String(i);
      if(notify)onDetent(i,questions[i]);
    }
    function move(raw,notify=true){
      const val=clamp(raw,0,limit),prev=position;
      position=val;
      // At most a few pixels before the actual registration mark. Crossing the
      // same mark twice without visiting another card never doubles the click.
      const margin=.018;
      if(val>prev){
        for(let i=Math.floor(prev+margin)+1;i<=Math.floor(val+margin);i++)detent(i,notify);
      }else if(val<prev){
        for(let i=Math.ceil(prev-margin)-1;i>=Math.ceil(val-margin);i--)detent(i,notify);
      }
      if(Number.isInteger(val))detent(val,notify);
      render();
    }
    function drawSheet(index,z,s){
      const [x,y,width,slope,baseline,titleX,numSize,titleSize]=s;
      const h=width*.70;
      const strength=clamp(1-Math.abs(z)/.80,0,1);
      const ink='#1c351d',edgeRadius=clamp(width*.054,23,39);
      ctx.save();ctx.transform(1,slope,-.105,1,x,y);
      const outline=new Path2D();outline.roundRect(0,0,width,h,edgeRadius);
      ctx.shadowColor='rgba(58,37,10,.30)';ctx.shadowBlur=9;ctx.shadowOffsetX=2;ctx.shadowOffsetY=6;
      ctx.fillStyle='#edddbf';ctx.fill(outline);ctx.shadowColor='transparent';
      ctx.save();ctx.clip(outline);
      if(grain){ctx.fillStyle=grain;ctx.fillRect(0,0,width,h);}
      const shade=ctx.createLinearGradient(0,0,width*.65,h);
      shade.addColorStop(0,'rgba(255,249,229,.29)');shade.addColorStop(.5,'rgba(241,222,188,.08)');shade.addColorStop(1,'rgba(148,111,65,.23)');
      ctx.fillStyle=shade;ctx.fillRect(0,0,width,h);
      if(strength>0){
        ctx.fillStyle='rgba(193,72,38,'+(.91*strength)+')';ctx.fillRect(8,0,7,h);
        ctx.fillStyle='rgba(255,238,190,'+(.74*strength)+')';ctx.fillRect(15,0,2,h);
      }
      ctx.restore();
      ctx.lineWidth=2.3;ctx.strokeStyle='rgba(128,99,61,.32)';ctx.stroke(outline);
      const glint=new Path2D();glint.roundRect(2.1,2.1,width-4.2,h-4.2,edgeRadius-1.5);
      ctx.lineWidth=3.1;ctx.strokeStyle='rgba(255,251,235,.85)';ctx.stroke(glint);
      ctx.fillStyle=ink;ctx.textBaseline='alphabetic';
      ctx.font='500 '+numSize+'px Georgia, "Times New Roman", serif';
      ctx.fillText(closest(index),52,baseline);
      const family='"Songti SC","STSong","Noto Serif CJK SC","Source Han Serif SC",serif';
      let fs=titleSize;ctx.font='600 '+fs+'px '+family;
      const available=width-titleX-30;
      if(ctx.measureText(questions[index].title).width>available){
        fs=Math.max(24,fs*available/ctx.measureText(questions[index].title).width);
        ctx.font='600 '+fs+'px '+family;
      }
      ctx.fillText(questions[index].title,titleX,baseline-2);
      ctx.restore();
    }
    function render(){
      if(dead)return;
      updateSelection();
      ctx.setTransform(1,0,0,1,0,-artTop);ctx.clearRect(0,artTop,W,artBottom-artTop);
      if(empty)ctx.drawImage(empty,0,0,W,H);
      const allowed=new Set();
      for(let i=Math.min(limit,Math.ceil(position+3));i>=Math.max(0,Math.floor(position-3));i--){
        const z=i-position;
        if(z>2.98||z< -2.98)continue;
        const s=pose(z);drawSheet(i,z,s);
        // Project the interaction area onto the exposed band of each sheet.
        const f=pose(z-1),frontAt=x=>i===0?Infinity:f[1]+(x-f[0])*f[3]+3;
        const polygonX=[s[0]+4,s[0]+s[2]-4];
        const polygonY=polygonX.map(x=>{
          const top=s[1]+(x-s[0])*s[3];
          return [top,Math.min(frontAt(x),1451+.136*x,top+s[2]*.66)];
        });
        if(polygonY.every(([top,bottom])=>bottom-top<2))continue;
        const corners=[[polygonX[0],polygonY[0][0]],[polygonX[1],polygonY[1][0]],
          [polygonX[1]-.105*(polygonY[1][1]-polygonY[1][0]),polygonY[1][1]],
          [polygonX[0]-.105*(polygonY[0][1]-polygonY[0][0]),polygonY[0][1]]];
        const left=Math.min(...corners.map(p=>p[0])),right=Math.max(...corners.map(p=>p[0]));
        const top=Math.min(...corners.map(p=>p[1])),bottom=Math.max(...corners.map(p=>p[1]));
        if(bottom-top<2)continue;
        const btn=options[i];
        btn.hidden=false;btn.style.left=(left/W*100)+'%';btn.style.width=((right-left)/W*100)+'%';
        btn.style.top=((top/H*100-34.13)/55.87*100)+'%';btn.style.height=(((bottom-top)/H*100)/55.87*100)+'%';
        btn.style.clipPath='polygon('+corners.map(([x,y])=>(100*(x-left)/(right-left))+'% '+(100*(y-top)/(bottom-top))+'%').join(',')+')';
        btn.style.zIndex=String(1000-i);allowed.add(i);
      }
      for(let i=0;i<options.length;i++)if(!allowed.has(i))options[i].hidden=true;
      if(front)ctx.drawImage(front,0,0,W,H);
    }

    function loop(now){
      frame=0;
      const delta=clamp(now-clock,1,40);clock=now;
      const diff=target-position;
      if(Math.abs(diff)<.0013){move(target);return;}
      const tau=pointer?.dragging?18:52;
      move(position+diff*(-Math.expm1(-delta/tau)));
      frame=requestAnimationFrame(loop);
    }
    function requestDraw(){
      if(dead||frame)return;
      clock=performance.now();frame=requestAnimationFrame(loop);
    }
    function cancelSettle(){clearTimeout(settleTimer);settleTimer=0;}
    function stepTo(i,{immediate=false}={}){
      cancelSettle();target=clamp(Math.round(i),0,limit);
      if(immediate||narrow.matches){cancelAnimationFrame(frame);frame=0;move(target,!immediate);}
      else requestDraw();
    }
    function finishSelection(){stepTo(Math.round(target));}

    listen(touch,'wheel',e=>{
      if(!questions.length || e.ctrlKey)return;
      if(e.cancelable)e.preventDefault();e.stopPropagation();
      const d=Math.abs(e.deltaY)>=Math.abs(e.deltaX)?e.deltaY:e.deltaX;
      const units=e.deltaMode===1?30:e.deltaMode===2?86:1;
      if(!d)return;
      cancelSettle();target=clamp(target+clamp(d*units,-300,300)/86,0,limit);
      requestDraw();settleTimer=setTimeout(finishSelection,105);
    },{passive:false});
    listen(touch,'pointerdown',e=>{
      if(e.button!==0||!e.isPrimary)return;
      cancelSettle();target=position;
      pointer={id:e.pointerId,x:e.clientX,y:e.clientY,offset:position,dragging:false};
      skipClick=false;
      // Keep the original hit button through capture so a stationary tap
      // remains a native button click.
      try{e.target.setPointerCapture(e.pointerId);}catch{}
    });
    listen(touch,'pointermove',e=>{
      if(e.pointerId!==pointer?.id)return;
      const dy=e.clientY-pointer.y;
      if(!pointer.dragging && Math.hypot(dy,e.clientX-pointer.x)<5)return;
      pointer.dragging=true;skipClick=true;touch.classList.add('is-dragging');
      if(e.cancelable)e.preventDefault();
      const pixelsPerCard=Math.max(28,host.getBoundingClientRect().width*.175);
      target=clamp(pointer.offset+dy/pixelsPerCard,0,limit);requestDraw();
    });
    function release(e){
      if(e.pointerId!==pointer?.id)return;
      const dragged=pointer.dragging;pointer=null;touch.classList.remove('is-dragging');
      if(dragged||e.type==='pointercancel')finishSelection();
    }
    listen(touch,'pointerup',release);listen(touch,'pointercancel',release);
    listen(touch,'click',e=>{
      if(skipClick){skipClick=false;e.preventDefault();return;}
      const btn=e.target.closest('.card-picker__option');
      if(!btn)return;
      const i=Number(btn.dataset.index);
      if(i===active && Math.abs(position-i)<.13)choose(i);else stepTo(i);
    });
    listen(host,'keydown',e=>{
      const key=e.key;
      if(!['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Home','End','Enter',' '].includes(key))return;
      e.preventDefault();e.stopPropagation();
      if(key==='Enter'||key===' '){choose(active);return;}
      if(key==='Home'||key==='End'){stepTo(key==='Home'?0:limit);return;}
      stepTo(Math.round(target)+(key==='ArrowDown'||key==='ArrowRight'?1:-1));
    });
    render();
    const art={...nativeAssets,...assets};
    const ready=Promise.all([imageOf(art.empty),imageOf(art.front),imageOf(art.paper)]).then(([a,b,c])=>{
      if(dead)return;
      empty=a;front=b;
      if(c)grain=ctx.createPattern(c,'repeat');
      render();
    });
    return {ready,get index(){return active;},select:stepTo,focus(){host.focus({preventScroll:true});},
      destroy({keepVisual=false}={}){
        dead=true;abort.abort();cancelAnimationFrame(frame);cancelSettle();
        if(!keepVisual){host.replaceChildren();host.classList.remove('card-picker');}
        host.removeAttribute('aria-activedescendant');
      }};
  }
  window.createCardPicker=createCardPicker;
})();
