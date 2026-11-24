(() => {
  'use strict';

  const width = 286, height = 127, faceX = 7, faceY = 35, inkY = 33;
  const raster = 2, padX = 90, padY = 22;
  const canvasWidth = 300 + padX * 2, canvasHeight = 194;
  const serif = '"Songti SC", "STSong", "Noto Serif CJK SC", "SimSun", serif';
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const wrap = (n, count) => (n % count + count) % count;
  const printedNumber = index => String(index + 1).padStart(2, '0');
  const ease = p => p * p * (3 - 2 * p);
  let grain, serial = 0;

  function getGrain() {
    if (grain) return grain;
    grain = document.createElement('canvas');
    grain.width = grain.height = 80;
    const c = grain.getContext('2d'), pixels = c.createImageData(80, 80);
    let seed = 23;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const tint = seed >>> 31 ? 255 : 72;
      pixels.data[i] = tint;
      pixels.data[i+1] = tint - 7;
      pixels.data[i+2] = tint - 12;
      pixels.data[i+3] = 2 + (seed >>> 27);
    }
    c.putImageData(pixels, 0, 0);
    return grain;
  }

  function printSheet(question, index, sheet = document.createElement('canvas')) {
    sheet.width = width * raster;
    sheet.height = height * raster;
    const c = sheet.getContext('2d');
    c.scale(raster, raster);
    const outline = new Path2D();
    outline.roundRect(.65, .65, width-1.3, height-1.3, [10, 10, 5, 5]);
    c.save();
    c.clip(outline);
    const paper = c.createLinearGradient(0, 0, 185, 142);
    paper.addColorStop(0, '#fbf2df');
    paper.addColorStop(.55, '#f2e7ce');
    paper.addColorStop(1, '#e9d8b7');
    c.fillStyle = paper;
    c.fillRect(0, 0, width, height);
    c.globalAlpha = .43;
    c.fillStyle = c.createPattern(getGrain(), 'repeat');
    c.fillRect(0, 0, width, height);
    c.restore();
    c.strokeStyle = '#bb9f76';
    c.lineWidth = .85;
    c.stroke(outline);
    c.strokeStyle = '#fff7e9';
    c.lineWidth = 1.5;
    c.beginPath();
    c.roundRect(2, 2, width-4, height-4, [8.5, 8.5, 4, 4]);
    c.stroke();
    c.fillStyle = '#263725';
    c.textBaseline = 'middle';
    c.font = '500 26px Georgia, "Times New Roman", serif';
    const number = printedNumber(index);
    c.fillText(number, 19, inkY);
    const titleX = Math.max(54, 19 + c.measureText(number).width + 8);
    let size = 20;
    c.font = '600 ' + size + 'px ' + serif;
    const available = width - titleX - 11;
    size = Math.min(size, size * available / Math.max(c.measureText(question.title).width, 1));
    c.font = '600 ' + size + 'px ' + serif;
    c.fillText(question.title, titleX, inkY+.3);
    return sheet;
  }

  function createFolioCards({
    host, questions, initialIndex=0, onDetent=()=>{}, onChoose=()=>{},
    onLiftStart=()=>false, onLiftProgress=()=>{}, onLiftEnd=()=>{}
  }) {
    const count = questions.length;
    const initial = count ? clamp(Math.round(initialIndex) || 0, 0, count - 1) : 0;
    const folder = host.closest('[data-folio-folder]') || host;
    const abort = new AbortController();
    const listen = (node, name, fn, options={}) =>
      node.addEventListener(name, fn, {...options, signal: abort.signal});
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const uid = 'folio-paper-' + (++serial);
    const canvas = document.createElement('canvas');
    canvas.className = 'folio-cards__paper';
    canvas.width = canvasWidth * raster;
    canvas.height = canvasHeight * raster;
    Object.assign(canvas.style, {
      left: -padX + 'px', top: -padY + 'px',
      width: canvasWidth + 'px', height: canvasHeight + 'px'
    });
    canvas.setAttribute('aria-hidden', 'true');
    const ctx = canvas.getContext('2d');
    host.classList.add('folio-cards');
    host.setAttribute('role', 'listbox');
    host.setAttribute('aria-label', '题卡');
    host.setAttribute('aria-orientation', 'horizontal');
    if (document.getElementById('pickerHelp')) host.setAttribute('aria-describedby', 'pickerHelp');
    host.tabIndex = 0;
    const needle = document.createElement('i');
    needle.className = 'fc-needle';
    needle.setAttribute('aria-hidden','true');
    const number = document.createElement('span');
    number.className = 'fc-number';
    number.setAttribute('aria-hidden','true');
    const options = questions.map((q, i) => {
      const btn = document.createElement('button');
      btn.className = 'folio-cards__option';
      btn.type = 'button';
      btn.id = uid + '-' + i;
      btn.tabIndex = -1;
      btn.setAttribute('role','option');
      btn.setAttribute('aria-label', printedNumber(i) + ' ' + q.title);
      btn.setAttribute('aria-selected', String(i === initial));
      btn.dataset.index = String(i);
      btn.hidden = i !== initial;
      return btn;
    });
    // Zero-size registration points resolve the printed sheet's transformed
    // vertices in viewport space, including the camera and phone scaling.
    const registration = [[faceX, faceY], [faceX + width, faceY], [faceX, faceY + height]].map(([x, y]) => {
      const mark = document.createElement('i');
      mark.className = 'fc-registration';
      mark.style.left = x + 'px';
      mark.style.top = y + 'px';
      mark.setAttribute('aria-hidden','true');
      return mark;
    });
    host.append(canvas, ...options, number, needle, ...registration);

    let aligned = initial, position = initial, goal = initial;
    let active = true, disposed = false, pointer = null, blockedClick = false, extracted = false;
    let frame = 0, plan = null, settle = 0;
    const surfaces = new Map();
    const indexAt = n => wrap(n, Math.max(1, count));

    function sheet(logical) {
      const i = indexAt(logical);
      if (!surfaces.has(i)) {
        // A turn shows up to four faces. Reprint old canvases as the deck advances.
        let reusable;
        if (surfaces.size === 8) {
          const [oldest, surface] = surfaces.entries().next().value;
          surfaces.delete(oldest);
          reusable = surface;
        }
        surfaces.set(i, printSheet(questions[i], i, reusable));
      }
      return surfaces.get(i);
    }

    // Sample the existing front cover silhouette in the flat sheet's own
    // coordinates. Its left-hand tab sits higher than the rest of the mouth.
    let lipPoints;
    function readLip() {
      if (lipPoints) return lipPoints;
      const front = folder.querySelector('.dw-front');
      const fallback = [[0,.57],[1,.57]];
      if (!front) return fallback;
      const style = getComputedStyle(front);
      const outline = style.clipPath.match(/^path\(["'](.*)["']\)$/);
      if (!outline) return fallback;
      const [ox, oy] = style.transformOrigin.split(' ').map(parseFloat);
      const matrix = new DOMMatrix().translate(front.offsetLeft + ox, front.offsetTop + oy)
        .multiply(new DOMMatrix(style.transform === 'none' ? undefined : style.transform))
        .translate(-ox, -oy).inverse();
      const cover = new Path2D(outline[1]);
      const mask = document.createElement('canvas').getContext('2d');
      const covered = (x, y) => {
        const point = matrix.transformPoint({x: host.offsetLeft + faceX + x, y: host.offsetTop + faceY + y});
        return mask.isPointInPath(cover, point.x, point.y);
      };
      lipPoints = Array.from({length: 41}, (_, i) => {
        const u = i / 40;
        let low = 0, high = height;
        for (let k = 0; k < 9; k++) {
          const middle = (low + high) / 2;
          if (covered(u * width, middle)) high = middle;
          else low = middle;
        }
        return [u, high / height];
      });
      return lipPoints;
    }
    function getPaperOrigin() {
      const [a,b,d] = registration.map(mark => {
        const {left,top} = mark.getBoundingClientRect();
        return {x:left,y:top};
      });
      const c = {x:b.x+d.x-a.x,y:b.y+d.y-a.y};
      const corners = [a,b,c,d];
      const w = Math.hypot(b.x-a.x,b.y-a.y), h = Math.hypot(d.x-a.x,d.y-a.y);
      const xs = corners.map(point => point.x), ys = corners.map(point => point.y);
      const left = Math.min(...xs), top = Math.min(...ys);
      const rect = new DOMRect(left, top, Math.max(...xs)-left, Math.max(...ys)-top);
      const lip = readLip();
      const visibleFraction = lip[Math.floor((lip.length-1)/2)][1];
      return {left:a.x,top:a.y,x:a.x,y:a.y,width:w,height:h,angle:Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI,
        centerX:(a.x+c.x)/2,centerY:(a.y+c.y)/2,visibleHeight:h*visibleFraction,visibleFraction,
        clipBottom:h*(1-visibleFraction),rect,corners,lipPoints:lip,
        clipEdge:lip.map(([x,y])=>({x,y})),texture:count ? sheet(aligned) : null};
    }
    function setExtracted(value) {
      const next = Boolean(value);
      if (disposed || extracted === next) return;
      extracted = next;
      host.dataset.extracted = String(extracted);
      draw();
    }
    function baseline() {
      ctx.setTransform(raster, 0, 0, raster, padX*raster, padY*raster);
    }
    function drawSheet(logical, depth, offsetX = 0, lift = 0, tilt = 0) {
      baseline();
      const w = width - depth * 2.3;
      const h = height - depth * 1.1;
      ctx.translate(faceX + depth * 1.65 + offsetX, faceY - depth * 5.5 - lift);
      // The short edge tips away slightly as the card clears the side of the pack.
      ctx.transform(1 - .26 * tilt, -.027 * tilt, .033 * tilt, 1 - .032 * tilt, 0, 0);
      ctx.fillStyle = tilt ? 'rgba(77,56,32,.22)' : 'rgba(85,62,28,.16)';
      ctx.beginPath();
      ctx.roundRect(-.2, 2.1 + 2 * tilt, w + .1, h, 9);
      ctx.fill();
      ctx.drawImage(sheet(logical), 0, 0, w, h);
    }

    function draw() {
      baseline();
      ctx.clearRect(-padX, -padY, canvasWidth, canvasHeight);
      if (!count) return;
      const base = Math.floor(position);
      const progress = position - base;
      const visibleDepth = Math.min(2, count - 1);
      if (!progress || count === 1) {
        for (let depth = visibleDepth; depth >= (extracted ? 1 : 0); depth--) drawSheet(base + depth, depth);
        return;
      }

      // One reversible path: slide left in front of the stack, round its exposed
      // edge, then travel home underneath. Order changes only at full clearance.
      const pass = .66;
      const behind = progress >= pass;
      const leg = behind ? (1 - progress) / (1 - pass) : progress / pass;
      const travel = behind ? ease(leg) : leg + leg * leg * (1 - leg);
      const restDepth = behind ? visibleDepth * (1 - travel) : 0;
      const slideX = -width * .82 * travel;
      const lift = 8 * travel;
      if (behind) drawSheet(base, restDepth, slideX, lift, travel);

      // The revealed packet yields a little to the right as the top sheet
      // pulls away. Its printed number returns to the needle at registration.
      const give = 25 * (4 * progress * (1 - progress));
      const nextSheets = Math.min(visibleDepth + 1, count - 1);
      for (let n = nextSheets; n >= 1; n--) {
        const depth = Math.min(visibleDepth, n) * (1 - progress) + (n - 1) * progress;
        drawSheet(base + n, depth, give / (1 + depth * .24), 0);
      }
      if (!behind) drawSheet(base, 0, slideX, lift, travel);
    }

    function publish(logical, notify) {
      const before = indexAt(aligned);
      aligned = logical;
      const i = indexAt(logical);
      if (options[before] && before!==i) {
        options[before].hidden = true;
        options[before].setAttribute('aria-selected','false');
      }
      if(options[i]) {
        options[i].hidden = false;
        options[i].setAttribute('aria-selected','true');
        host.setAttribute('aria-activedescendant',options[i].id);
      }
      host.dataset.selectedIndex = host.dataset.detentIndex = String(i);
      host.dataset.selectedId = questions[i]?.id || '';
      number.dataset.index = String(i);
      number.textContent = printedNumber(i);
      if (notify && i!==before && active) onDetent(i, questions[i]);
    }
    function move(next, notify=true) {
      const prev=position;
      // Present each whole, aligned face for a real frame, even during a flick.
      if(next>prev) next=Math.min(next,Math.floor(prev)+1);
      else if(next<prev) next=Math.max(next,Math.ceil(prev)-1);
      position=next;
      host.dataset.turning=Number.isInteger(position) ? 'false' : next>=prev?'forward':'backward';
      draw();
      if(Number.isInteger(position) && position!==aligned) publish(position, notify);
    }
    let wheel = null;

    function resetWheel() {
      clearTimeout(settle);
      settle = 0;
      wheel = null;
    }

    function stopFrame() {
      cancelAnimationFrame(frame);
      frame = 0;
      plan = null;
    }

    function requestDraw() {
      if (!frame && !disposed && active) frame = requestAnimationFrame(loop);
    }

    function loop(now) {
      frame = 0;
      if (disposed || !active) return;
      let next = goal;
      if (plan) {
        const t = clamp((now - plan.start) / plan.duration, 0, 1);
        next = t === 1 ? goal : plan.from + (goal - plan.from) * (1 - (1 - t) ** 3);
        if (t === 1) plan = null;
      }
      move(next);
      if (plan || Math.abs(position - goal) > .000001) requestDraw();
    }

    function tweenTo(logical) {
      if (!active || count < 2) return;
      goal = logical;
      const distance = Math.abs(goal - position);
      if (reduce.matches || distance < .0001) {
        stopFrame();
        position = goal;
        move(goal);
        return;
      }
      plan = {
        from: position, start: performance.now(),
        duration: Math.min(480, 115 + 220 * Math.sqrt(distance))
      };
      requestDraw();
    }

    function select(index, {immediate=false}={}) {
      if (!count) return;
      resetWheel();
      const at = Math.round(goal);
      const wanted = clamp(Math.round(index) || 0, 0, count - 1);
      let delta = wanted - indexAt(at);
      if (Math.abs(delta) > count / 2) delta -= Math.sign(delta) * count;
      if (!immediate) { tweenTo(at + delta); return; }
      stopFrame();
      position = goal = at + delta;
      move(goal, false);
    }

    function choose() {
      if (active && !extracted && count && position === aligned && goal === aligned)
        onChoose(indexAt(aligned), questions[indexAt(aligned)]);
    }

    function setActive(enabled) {
      if (disposed) return;
      active = Boolean(enabled);
      host.inert = !active;
      host.tabIndex = active ? 0 : -1;
      host.setAttribute('aria-disabled', String(!active));
      folder.dataset.folioCardInput = String(active);
      if (active) return;
      const previous = pointer;
      pointer = null;
      if (previous?.capture.hasPointerCapture?.(previous.id)) {
        try { previous.capture.releasePointerCapture(previous.id); } catch {}
      }
      blockedClick = false;
      stopFrame();
      resetWheel();
      position = goal = aligned;
      move(aligned, false);
    }

    // A touchpad continues sending deltas during inertia. Keep the burst latched
    // after committing so the decaying tail cannot advance the next sheet.
    listen(folder, 'wheel', e => {
      if (!active || extracted || count < 2 || e.ctrlKey || pointer) return;
      const now = performance.now();
      if (wheel && now - wheel.last > 185) resetWheel();
      const axis = wheel?.axis || (Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? 'x' : 'y');
      const unit = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 180 : 1;
      const delta = (axis === 'x' ? e.deltaX : e.deltaY) * unit;
      if (!delta) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();

      if (wheel?.committed && Math.sign(delta) !== Math.sign(wheel.total)) {
        wheel.reverse += Math.abs(delta);
        if (wheel.reverse >= 10) resetWheel();
      } else if (wheel) {
        wheel.reverse = 0;
      }
      if (!wheel) {
        const start = plan && Number.isInteger(goal) ? goal : aligned;
        wheel = {axis, start, total: 0, reverse: 0, committed: false};
      }
      wheel.last = now;
      clearTimeout(settle);
      settle = setTimeout(() => {
        if (wheel && !wheel.committed) tweenTo(wheel.start);
        resetWheel();
      }, 185);
      if (wheel.committed) return;

      wheel.total += delta;
      const threshold = clamp(host.getBoundingClientRect().width * .12, 28, 52);
      if (Math.abs(wheel.total) >= threshold) {
        wheel.committed = true;
        tweenTo(wheel.start + Math.sign(wheel.total));
      } else {
        plan = null;
        goal = wheel.start + .36 * wheel.total / threshold;
        requestDraw();
      }
    }, {passive:false});

    listen(folder, 'pointerdown', e => {
      if (!active || extracted || pointer || e.button !== 0 || !e.isPrimary) return;
      if (e.target.closest('button,a,input') && !host.contains(e.target)) return;
      const fallback = Number.isInteger(goal) ? goal : aligned;
      const eligibleTap = !plan && position === aligned && goal === aligned;
      resetWheel();
      stopFrame();
      goal = position;
      blockedClick = !eligibleTap;
      pointer = {
        id: e.pointerId, capture: e.target, x: e.clientX, y: e.clientY,
        liftEligible: eligibleTap && !!e.target.closest('.folio-cards__option'),
        lastX: e.clientX, lastTime: e.timeStamp, velocity: 0, axis: null,
        origin: aligned, start: position, fallback,
        travel: Math.max(72, host.getBoundingClientRect().width * .86)
      };
      // Capture the original hit target, preserving a native click for a tap.
      try { pointer.capture.setPointerCapture(e.pointerId); } catch {}
      host.focus({preventScroll:true});
    });

    listen(folder, 'pointermove', e => {
      if (pointer?.id !== e.pointerId || !active) return;
      const dx = pointer.x - e.clientX;
      const dy = pointer.y - e.clientY;
      if (!pointer.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
        blockedClick = true;
        if (Math.abs(dx) >= Math.abs(dy) * 1.1) pointer.axis = 'x';
        else if (Math.abs(dy) >= Math.abs(dx) * 1.1) {
          pointer.axis = 'y';
          if (pointer.liftEligible && dy > 0 && onLiftStart(indexAt(aligned), questions[indexAt(aligned)]) && pointer) {
            pointer.axis = 'lift';
            pointer.liftTravel = Math.max(90, host.getBoundingClientRect().width * .47);
            pointer.lastY = pointer.y;
            pointer.lastTime = e.timeStamp;
          }
        } else return;
      }
      if (pointer?.axis === 'lift') {
        if (e.cancelable) e.preventDefault();
        const elapsed = Math.max(1, e.timeStamp-pointer.lastTime);
        pointer.velocity = .65 * clamp((pointer.lastY-e.clientY)/elapsed,-3,3) + .35*pointer.velocity;
        pointer.lastY = e.clientY;
        pointer.lastTime = e.timeStamp;
        pointer.progress = clamp((dy-5)/pointer.liftTravel,0,1);
        onLiftProgress(pointer.progress);
        return;
      }
      if (pointer?.axis !== 'x' || count < 2) return;
      if (e.cancelable) e.preventDefault();
      // Logical progress remains short of the detent until release, so even a
      // full-width drag can be reversed silently before the finger comes up.
      goal = clamp(pointer.start + dx / pointer.travel, pointer.origin - .99, pointer.origin + .99);
      const elapsed = Math.max(1, e.timeStamp - pointer.lastTime);
      const speed = clamp((pointer.lastX - e.clientX) / elapsed, -3, 3);
      pointer.velocity = elapsed > 85 ? speed : .65 * speed + .35 * pointer.velocity;
      pointer.lastX = e.clientX;
      pointer.lastTime = e.timeStamp;
      requestDraw();
    });

    function release(e) {
      if (pointer?.id !== e.pointerId) return;
      const drag = pointer;
      pointer = null;
      if (drag.axis === 'lift') {
        blockedClick = true;
        const flick = e.timeStamp-drag.lastTime < 100 && drag.velocity > .48;
        const commit = e.type === 'pointerup' && (drag.progress >= .32 || (drag.progress >= .12 && flick));
        onLiftEnd(commit);
        return;
      }
      if (e.type !== 'pointerup') {
        blockedClick = true;
        tweenTo(drag.origin);
        return;
      }
      if (drag.axis !== 'x' || count < 2) {
        if (drag.fallback !== position) tweenTo(drag.fallback);
        return;
      }
      const progress = goal - drag.origin;
      const dx = drag.x - e.clientX;
      const fresh = e.timeStamp - drag.lastTime < 100;
      const directionalFlick = fresh && Math.abs(dx) >= 17 &&
        Math.abs(drag.velocity) > .42 && Math.sign(drag.velocity) === Math.sign(progress);
      const step = Math.abs(progress) >= .23 || directionalFlick ? Math.sign(progress) : 0;
      tweenTo(drag.origin + step);
    }

    listen(folder, 'pointerup', release);
    listen(folder, 'pointercancel', release);
    listen(folder, 'lostpointercapture', release);
    listen(folder, 'click', e => {
      if (!active) return;
      if (blockedClick) {
        blockedClick = false; e.preventDefault(); e.stopImmediatePropagation(); return;
      }
      if (e.target.closest('.folio-cards__option')) { e.preventDefault(); e.stopPropagation(); choose(); }
    }, {capture:true});
    listen(host, 'keydown', e => {
      if (!active || extracted || !count || pointer) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault(); e.stopPropagation(); choose(); return;
      }
      const step = {ArrowRight:1, ArrowLeft:-1, ArrowDown:1, ArrowUp:-1}[e.key];
      if (step || e.key === 'Home' || e.key === 'End') {
        e.preventDefault(); e.stopPropagation(); resetWheel();
        if (step) tweenTo(Math.round(goal) + step);
        else select(e.key === 'Home' ? 0 : count - 1);
      }
    });
    publish(initial,false);host.dataset.turning='false';draw();setActive(true);
    return {
      get index(){return indexAt(aligned);},
      select, setActive, setExtracted, getPaperOrigin,
      focus(){if(active)host.focus({preventScroll:true});},
      destroy({keepVisual=false}={}) {
        setActive(false);disposed=true;abort.abort();
        for (const surface of surfaces.values()) surface.width = 0;
        surfaces.clear();
        if(!keepVisual) {
          canvas.width = 0;
          host.replaceChildren();
          host.classList.remove('folio-cards');
          host.removeAttribute('role');host.removeAttribute('aria-activedescendant');
        }
        delete folder.dataset.folioCardInput;
      }
    };
  }
  window.createFolioCards=createFolioCards;
})();
