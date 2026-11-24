(() => {
  'use strict';

  const clamp = n => Math.max(0, Math.min(1, n));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = n => { const t = clamp(n); return t * t * (3 - 2 * t); };
  const ramp = (n, a, b) => smooth((n - a) / (b - a));
  const radians = n => n * Math.PI / 180;

  window.createPaperFlight = function createPaperFlight({phone, reader, onOpened, onClosed, onStartReturn}) {
    const sheet = reader.querySelector('.reader-sheet');
    const body = reader.querySelector('.reader-body');
    const shade = reader.querySelector('.reader-shade');
    const front = document.createElement('div');
    front.className = 'pf-front';
    front.setAttribute('aria-hidden', 'true');
    sheet.append(front);

    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let state = 'idle', progress = 0, frame = 0, context = null, geometry = null;
    let returnGesture = null, wheelEnd = 0, suppressClick = false;

    function changeState(value) {
      state = value;
      reader.dataset.flightState = value;
      sheet.inert = value !== 'reading' && value !== 'returning';
    }
    function cancelFrame() {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    function clearPaperSelection() {
      const selection = window.getSelection();
      if (selection?.rangeCount && (sheet.contains(selection.anchorNode) || sheet.contains(selection.focusNode))) {
        selection.removeAllRanges();
      }
    }
    function getAnchor() {
      const source = typeof context.source === 'function' ? context.source() : context.source;
      if (!source) return null;
      if (source.nodeType === 1) {
        return {rect: source.getBoundingClientRect(), element: source};
      }
      return source;
    }
    function measure() {
      const anchor = getAnchor();
      if (!anchor) return;
      const rect = anchor.rect || anchor;
      const phoneRect = phone.getBoundingClientRect();
      const scale = phoneRect.width / phone.clientWidth;
      if (!scale || !rect.width || !rect.height) return;
      const angle = radians(Number(anchor.angle) || 0);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      // Folder origins supply the real projected corners. The fallen paper has
      // a rotated bounding box and its unrotated face dimensions.
      let cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      let w = anchor.faceWidth, h = anchor.faceHeight, vx = -sin, vy = cos;
      if (anchor.corners?.length === 4) {
        const [tl, tr, br, bl] = anchor.corners;
        cx = (tl.x + br.x) / 2;
        cy = (tl.y + br.y) / 2;
        w = Math.hypot(tr.x - tl.x, tr.y - tl.y);
        h = Math.hypot(bl.x - tl.x, bl.y - tl.y);
        if (h) { vx = (bl.x - tl.x) / h; vy = (bl.y - tl.y) / h; }
      } else if (!w || !h) {
        // Recover the paper's sides from a rotated bounding rectangle.
        const a = Math.abs(cos), b = Math.abs(sin), d = a*a - b*b;
        w = d > .15 ? (rect.width*a - rect.height*b)/d : rect.width;
        h = d > .15 ? (rect.height*a - rect.width*b)/d : rect.height;
      }
      geometry = {
        cx: (cx - phoneRect.left) / scale, cy: (cy - phoneRect.top) / scale,
        w: w/scale, h: h/scale, angle, vx, vy,
        lip: anchor.lipPoints || [[0,anchor.visibleFraction ?? .58],[1,anchor.visibleFraction ?? .58]],
        visible: anchor.visibleFraction ?? .58,
        endW: sheet.offsetWidth, endH: sheet.offsetHeight,
        endX: sheet.offsetLeft + sheet.offsetWidth / 2, endY: sheet.offsetTop + sheet.offsetHeight / 2
      };
    }
    function makeFront(anchor) {
      front.replaceChildren();
      front.classList.remove('pf-front-copy');
      if (anchor?.texture) {
        const canvas = document.createElement('canvas');
        canvas.width = anchor.texture.width;
        canvas.height = anchor.texture.height;
        canvas.getContext('2d').drawImage(anchor.texture, 0, 0);
        front.append(canvas);
      } else if (anchor?.element) {
        const clone = anchor.element.cloneNode(true);
        clone.removeAttribute('id');
        clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
        clone.setAttribute('tabindex', '-1');
        clone.inert = true;
        clone.classList.add('pf-fallen-copy');
        clone.style.width = anchor.element.offsetWidth + 'px';
        clone.style.height = anchor.element.offsetHeight + 'px';
        clone.dataset.nativeWidth = anchor.element.offsetWidth;
        clone.dataset.nativeHeight = anchor.element.offsetHeight;
        front.classList.add('pf-front-copy');
        front.append(clone);
      } else {
        const label = document.createElement('div');
        label.className = 'pf-simple-face';
        const number = document.createElement('span');
        number.textContent = String(context.number ?? '').padStart(2,'0');
        label.append(number, document.createTextNode(context.shortTitle || ''));
        front.append(label);
      }
    }

    function paint(value) {
      progress = clamp(value);
      reader.dataset.flightProgress = progress.toFixed(4);
      const g = geometry;
      if (!g || !context) return;
      const p = progress, fallen = context.kind === 'fallen';
      const turn = Math.sin(Math.PI * p);
      const unfold = ramp(p, fallen ? .14 : .22, .97);
      const w = mix(g.w, g.endW, ramp(p,.06,.94));
      const h = mix(g.h, g.endH, unfold);
      const curve = smooth(p);
      let cx = mix(g.cx, g.endX, curve);
      let cy = mix(g.cy, g.endY, curve);
      let angle = g.angle * (1 - curve);
      if (fallen) {
        // The long edge lifts first; the printed ticket banks toward the reader.
        angle -= radians(13) * turn;
        cx += 13 * turn;
        cy -= 21 * turn;
      } else {
        // Slide the lower half clear of the sleeve before unfolding the card.
        const startTop = g.cy - g.h/2, endTop = g.endY - g.endH/2;
        const lift = Math.max(18, g.h * (1 - g.visible) + 12 - (startTop - endTop) * .32);
        cy = mix(startTop, endTop, curve) - lift * 1.55 * turn * (1-p) + h/2;
        angle -= radians(1.9) * turn;
      }

      const c = Math.cos(angle), s = Math.sin(angle);
      const yaw = fallen ? Math.cos(radians(42) * turn) : 1;
      const sx = w / g.endW * yaw, sy = h / g.endH;
      const vx = -s + (g.vx + Math.sin(g.angle)) * (1 - curve);
      const vy = c + (g.vy - Math.cos(g.angle)) * (1 - curve);
      const a = c*sx, b = s*sx, cc = vx*sy, d = vy*sy;
      const tx = cx - sheet.offsetLeft - (a*g.endW + cc*g.endH)/2;
      const ty = cy - sheet.offsetTop - (b*g.endW + d*g.endH)/2;
      sheet.style.transform = 'matrix(' + [a,b,cc,d,tx,ty].join(',') + ')';

      if (!fallen && p < .45) {
        // The sleeve stays on the desk. Project its lip back onto the moving
        // sheet, then release the mask as the cleared paper rises in front.
        const determinant = a*d - b*cc;
        const clear = ramp(p,.26,.45);
        const edge = g.lip.map(([u,v]) => {
          const dx = g.cx-cx + Math.cos(g.angle)*(u-.5)*g.w + g.vx*(v-.5)*g.h;
          const dy = g.cy-cy + Math.sin(g.angle)*(u-.5)*g.w + g.vy*(v-.5)*g.h;
          const x = .5 + (d*dx-cc*dy)/(determinant*g.endW);
          const y = .5 + (a*dy-b*dx)/(determinant*g.endH);
          return [x, mix(y,Math.max(y,1.02),clear)];
        });
        const edgePoint = ([x,y]) => (100*x).toFixed(2) + '% ' + (100*y).toFixed(2) + '%';
        const left = [-1,edge[0][1]], right = [2,edge[edge.length-1][1]];
        const points = [right,...edge.reverse(),left].map(edgePoint);
        sheet.style.clipPath = 'polygon(-100% -100%,200% -100%,' + points.join(',') + ')';
      } else sheet.style.clipPath = '';
      // Preserve the compact face's printed aspect as the paper gains height.
      const compactHeight = g.endH*g.h/g.w*w/h;
      front.style.height = compactHeight + 'px';
      if (fallen && front.firstElementChild?.dataset.nativeWidth) {
        const clone = front.firstElementChild;
        clone.style.transform = 'scale(' + g.endW/clone.dataset.nativeWidth + ',' + compactHeight/clone.dataset.nativeHeight + ')';
      }
      // Once the sleeve is clear, the short face's bottom edge blends into
      // the growing sheet. Keep its title from ghosting over the full title.
      front.style.maskImage = p < .24 || p > .55 ? '' :
        'linear-gradient(#000 58%,rgb(0 0 0 / ' + (1-ramp(p,.24,.38)) + ') 97%)';
      front.style.opacity = String(1 - ramp(p,.35,.55));
      sheet.style.setProperty('--pf-details', String(ramp(p,.435,.73)));
      sheet.style.setProperty('--pf-shadow', String(.05 + .23 * ramp(p,.07,.59)));
      shade.style.opacity = String(ramp(p,.12,.88));
    }

    function reset() {
      cancelFrame();
      clearTimeout(wheelEnd);
      wheelEnd = 0;
      returnGesture = null;
      clearPaperSelection();
      context?.onVisibility?.(true);
      reader.hidden = true;
      front.replaceChildren();
      sheet.style.removeProperty('transform');
      sheet.style.removeProperty('clip-path');
      shade.style.removeProperty('opacity');
      suppressClick = false;
      context = geometry = null;
      progress = 0;
      reader.dataset.flightProgress = '0';
      changeState('idle');
    }

    function begin(options) {
      reset();
      context = options;
      reader.dataset.origin = options.kind || 'folder';
      reader.hidden = false;
      body.scrollTop = 0;
      makeFront(getAnchor());
      measure();
      if (!geometry) { reset(); return false; }
      changeState('extracting');
      paint(0);
      context.onVisibility?.(false);
      return true;
    }
    function setProgress(value) {
      if (!context) return;
      cancelFrame();
      paint(value);
    }
    function settle(open) {
      if (!context || (open && state === 'reading')) return;
      if (!open && state !== 'returning') onStartReturn?.();
      changeState(open ? 'opening' : 'returning');
      cancelFrame();
      clearTimeout(wheelEnd);
      wheelEnd = 0;
      const start = performance.now(), from = progress, to = open ? 1 : 0;
      const duration = reduce.matches ? 0 : (open ? 640 : 530) * Math.sqrt(Math.abs(to-from));
      const tick = now => {
        const t = duration ? clamp((now-start)/duration) : 1;
        // A card released mid-drag should carry on immediately rather than
        // starting a new slow-in transition from its release position.
        const e = from > .005 && from < .995 ? 1 - (1-t)**3 : smooth(t);
        paint(mix(from,to,e));
        if (t < 1) { frame = requestAnimationFrame(tick); return; }
        frame = 0;
        if (open) {
          changeState('reading');
          onOpened?.();
        } else {
          const ended = context;
          reset();
          onClosed?.(ended);
        }
      };
      tick(start);
    }

    // A scroll that begins partway through a long question belongs to its text.
    // Starting a fresh downward pull at the first line picks up the paper itself.
    function down(id, x, y, target) {
      if (state !== 'reading' || returnGesture) return;
      suppressClick = false;
      if (target.closest('button,summary,a,input,table')) return;
      if (body.contains(target) && body.scrollTop > 1) return;
      returnGesture = {id,x,y,dragging:false,blocked:false,dist:0};
    }
    function drag(id, x, y, event) {
      const g = returnGesture;
      if (!g || id !== g.id || g.blocked) return;
      const dy = y-g.y, dx = x-g.x;
      if (!g.dragging) {
        if (Math.max(Math.abs(dx),Math.abs(dy)) < 7) return;
        if (dy <= 0 || dy < Math.abs(dx)*1.15) { g.blocked = true; return; }
        g.dragging = true;
        onStartReturn?.();
        changeState('returning');
        clearPaperSelection();
        if (event.pointerId != null) {
          try { sheet.setPointerCapture(event.pointerId); } catch {}
        }
      }
      if (event.cancelable) event.preventDefault();
      const distance = Math.max(105, phone.getBoundingClientRect().height*.23);
      g.dist = Math.max(0, dy) / distance;
      setProgress(1 - clamp(g.dist));
    }
    function release(id, cancelled = false) {
      const g = returnGesture;
      if (!g || id !== g.id) return;
      returnGesture = null;
      if (!g.dragging) return;
      suppressClick = true;
      settle(cancelled || g.dist < .24);
    }

    sheet.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'touch' && e.isPrimary && e.button === 0) down(e.pointerId,e.clientX,e.clientY,e.target);
    });
    sheet.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') drag(e.pointerId,e.clientX,e.clientY,e); });
    sheet.addEventListener('pointerup', e => release(e.pointerId));
    sheet.addEventListener('pointercancel', e => release(e.pointerId,true));
    sheet.addEventListener('lostpointercapture', e => release(e.pointerId,true));
    sheet.addEventListener('pointerleave', e => {
      if (!returnGesture?.dragging && e.pointerType !== 'touch') release(e.pointerId,true);
    });
    sheet.addEventListener('touchstart', e => {
      if (e.touches.length > 1) { if (returnGesture) release(returnGesture.id,true); return; }
      const touch = e.changedTouches[0];
      if (touch) down('touch-'+touch.identifier,touch.clientX,touch.clientY,e.target);
    },{passive:true});
    sheet.addEventListener('touchmove', e => {
      for (const t of e.changedTouches) drag('touch-'+t.identifier,t.clientX,t.clientY,e);
    },{passive:false});
    for (const type of ['touchend','touchcancel']) sheet.addEventListener(type,e => {
      for (const t of e.changedTouches) release('touch-'+t.identifier,type==='touchcancel');
    });
    sheet.addEventListener('click', e => {
      if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopImmediatePropagation(); }
    },true);
    // Trackpads report negative deltaY when the fingers pull the paper down.
    sheet.addEventListener('wheel', e => {
      if (!context || e.ctrlKey || returnGesture || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if (state !== 'reading' && !(state === 'returning' && wheelEnd)) return;
      if (!wheelEnd && (e.deltaY >= 0 || (body.contains(e.target) && body.scrollTop > 1))) return;
      if (e.cancelable) e.preventDefault();
      if (!wheelEnd) { onStartReturn?.(); changeState('returning'); }
      clearTimeout(wheelEnd);
      const units = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 180 : 1;
      const distance = Math.max(115,phone.getBoundingClientRect().height*.24);
      setProgress(clamp(progress + e.deltaY*units/distance));
      wheelEnd = setTimeout(() => { wheelEnd = 0; settle(progress > .76); },100);
    },{passive:false});

    const resize = new ResizeObserver(() => {
      if (context) { measure(); paint(progress); }
    });
    resize.observe(sheet);
    window.addEventListener('resize', () => {
      if (context) { measure(); paint(progress); }
    });
    changeState('idle');
    reader.dataset.flightProgress = '0';
    return {begin,setProgress,settle,reset,get state(){return state;},get progress(){return progress;}};
  };
})();
