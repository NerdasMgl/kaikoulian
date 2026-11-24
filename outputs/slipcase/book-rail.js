// Keep a native range for keyboard and assistive technology. Pointer input
// maps the printed index directly to pages, including both end ticks.
window.createBookRail = function createBookRail(input) {
  const rail=input.closest('.turn-nav');
  const track=rail.querySelector('.rail-track');
  const ticks=track.querySelector('.rail-ticks');
  const label=track.querySelector('.rail-number');
  let pointer=null, keyActive=false, hapticGesture=false;
  let touchFraction=null, paintedFraction=null, tickCount=0;
  const clamp=(n,low,high)=>Math.max(low,Math.min(high,n));
  const dispatch=(type,position)=>input.dispatchEvent(new CustomEvent(type,{bubbles:true,detail:{position}}));

  function shapeTicks(fraction) {
    if(paintedFraction===fraction)return;
    const previousCenter=paintedFraction===null?null:paintedFraction*(tickCount-1);
    paintedFraction=fraction;
    const center=fraction*(tickCount-1);
    for(let i=0;i<tickCount;i++){
      const distance=Math.abs(i-center);
      if(distance>=4 && (previousCenter===null || Math.abs(i-previousCenter)>=4))continue;
      // A soft shoulder on either side of the thumb. Fade the printed line
      // underneath the moving current mark so the crest stays a single line.
      const wave=distance<4?Math.exp(-distance*distance/3.4):0;
      const tick=ticks.children[i];
      tick.style.setProperty('--wave',wave.toFixed(3));
      tick.style.setProperty('--visibility',Math.min(1,distance/.62).toFixed(3));
    }
  }

  function render(index,total) {
    const count=Math.min(total,31);
    if(count!==tickCount){
      const marks=document.createDocumentFragment();
      for(let i=0;i<count;i++){
        const tick=document.createElement('i');
        tick.style.setProperty('--tick',(count<2?0:i*100/(count-1))+'%');
        marks.append(tick);
      }
      ticks.replaceChildren(marks);
      tickCount=count;
      paintedFraction=null;
    }
    const value=clamp(index+1,1,Math.max(1,total));
    input.max=Math.max(1,total);
    input.value=value;
    input.setAttribute('aria-valuetext','第 '+value+' 题，共 '+total+' 题');
    rail.hidden=total<=1;
    const fraction=total>1?(value-1)/(total-1):0;
    rail.style.setProperty('--rail-position',(fraction*100)+'%');
    shapeTicks(touchFraction??fraction);
    label.textContent='第 '+String(value).padStart(3,'0')+' 题';
  }

  function choose(value) {
    if(Number(input.value)===value)return;
    input.value=value;dispatch('input');
  }

  function point(event) {
    const rect=track.getBoundingClientRect();
    if(!rect.height)return;
    const fraction=clamp((event.clientY-rect.top)/rect.height,0,1);
    if(fraction===touchFraction)return;
    touchFraction=fraction;
    rail.style.setProperty('--rail-touch-y',(fraction*100)+'%');
    shapeTicks(fraction);
    // The thumb selects an integer, but the sheet follows the space between
    // ticks too. Reversing a few pixels can lay the very same leaf back down.
    const position=fraction*(Number(input.max)-1);
    const value=1+Math.round(position), changed=value!==Number(input.value);
    input.value=value;
    dispatch('input',position);
    if(changed && hapticGesture && event.isTrusted && event.type==='pointermove')
      window.kaikoulianIOS?.railHaptic?.('change');
  }

  function cancel() {
    const previous=pointer;
    if(hapticGesture)window.kaikoulianIOS?.railHaptic?.('end');
    pointer=null;keyActive=false;hapticGesture=false;touchFraction=null;
    rail.removeAttribute('data-adjusting');
    rail.style.removeProperty('--rail-touch-y');
    shapeTicks((Number(input.value)-1)/Math.max(1,Number(input.max)-1));
    if(previous!==null && rail.hasPointerCapture(previous))rail.releasePointerCapture(previous);
  }

  rail.addEventListener('pointerdown',event=>{
    if(pointer!==null || !event.isPrimary || event.button!==0 || input.disabled)return;
    event.preventDefault();
    pointer=event.pointerId;
    rail.setPointerCapture(pointer);
    hapticGesture=event.isTrusted && event.pointerType==='touch';
    if(hapticGesture)window.kaikoulianIOS?.railHaptic?.('begin');
    rail.setAttribute('data-adjusting','');
    point(event);
  });
  // The range remains a full-sized VoiceOver target. Some engines also run
  // a native thumb drag from touchstart after our pointerdown was handled.
  input.addEventListener('touchstart',event=>{
    if(pointer!==null)event.preventDefault();
  },{passive:false});
  rail.addEventListener('pointermove',event=>{
    if(event.pointerId===pointer)point(event);
  });
  function finish(event) {
    if(event.pointerId!==pointer || (event.type==='lostpointercapture' && event.target!==rail))return;
    if(event.type==='pointerup')point(event);
    cancel();dispatch('change');
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'])rail.addEventListener(type,finish);

  function finishKey() {
    if(!keyActive)return;
    cancel();dispatch('change');
  }
  input.addEventListener('keydown',event=>{
    if(pointer!==null || event.altKey || event.metaKey || event.ctrlKey)return;
    const value=Number(input.value),max=Number(input.max),jump=Math.max(1,Math.round(max/10));
    let next;
    switch(event.key){
      case 'ArrowDown': case 'ArrowRight': next=value+1;break;
      case 'ArrowUp': case 'ArrowLeft': next=value-1;break;
      case 'PageDown': next=value+jump;break;
      case 'PageUp': next=value-jump;break;
      case 'Home': next=1;break;
      case 'End': next=max;break;
      default: return;
    }
    event.preventDefault();
    keyActive=true;
    rail.setAttribute('data-adjusting','');
    choose(clamp(next,1,max));
  });
  input.addEventListener('keyup',finishKey);
  input.addEventListener('blur',finishKey);
  return {render,cancel};
};
