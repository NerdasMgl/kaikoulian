// Picking a book uses the very same cloth boards, spine and two printed
// pages as the shake animation. Only its path and the moment it opens differ.
window.createShelfTake = function createShelfTake({
  root, art, shelf, reader, cover, element, setBox, spineBox, plaqueInFront, bindFlightPages
}) {
  let current = null;

  function cancel() {
    current?.abort();
  }

  async function play({button, title, prepareReader, showReader, reduced = false}) {
    cancel();
    if (!button?.isConnected) return false;
    const state = new AbortController();
    current = state;
    const animations = [];
    let binding, opening, hole, observer;
    function animate(node, frames, duration, easing = 'linear') {
      const animation = node.animate(frames, {duration, easing, fill:'both'});
      animations.push(animation);
      // Cancellations also stop shelf and binding animations running in parallel.
      animation.finished.catch(() => {});
      return animation.finished;
    }
    function cleanup() {
      observer?.disconnect();
      animations.forEach(animation => animation.cancel());
      binding?.restore();
      opening?.remove();
      hole?.remove();
      button.classList.remove('sd-book-away');
      cover.classList.remove('sd-flight-book');
      cover.style.removeProperty('--sd-hinge');
      root.style.removeProperty('--st-paper');
      delete root.dataset.takePhase;
    }
    state.signal.addEventListener('abort', cleanup, {once:true});
    try {
      root.dataset.takePhase = 'pull';
      prepareReader();
      const origin = root.getBoundingClientRect();
      const rect = cover.getBoundingClientRect();
      if (reduced || !origin.width || !rect.width || !art.clientWidth || !cover.animate) {
        showReader();
        return true;
      }
      observer = new ResizeObserver(() => {
        const now = root.getBoundingClientRect();
        if (Math.abs(now.width - origin.width) > 2 || Math.abs(now.height - origin.height) > 2) state.abort();
      });
      observer.observe(root);
      const units = {x:root.clientWidth / origin.width, y:root.clientHeight / origin.height};
      const artRect = art.getBoundingClientRect();
      const aw = art.clientWidth, ah = art.clientHeight;
      const src = spineBox(button, aw, ah);
      binding = bindFlightPages(title, button, src, aw, ah, rect, units);
      cover.style.setProperty('--sd-hinge', binding.hinge + 'px');
      cover.classList.add('sd-flight-book');
      root.style.setProperty('--st-paper', getComputedStyle(reader).getPropertyValue('--book-desk-texture'));
      hole = element('st-shelf-hole', art);
      hole.setAttribute('aria-hidden', 'true');
      const slot = element('sd-slot', hole);
      setBox(slot, src.x-src.dx, src.y-src.dy, src.w+src.dx, src.h+src.dy);
      plaqueInFront(hole, src.rowIndex, aw, ah);
      button.classList.add('sd-book-away');

      // The line shared by both boards is the vertical spine on the shelf and
      // the horizontal gutter at the destination. Only this hinge is positioned.
      const width = rect.width * units.x;
      const hingeX = (rect.left-origin.left)*units.x + width/2;
      const hingeY = (rect.top-origin.top)*units.y + binding.hinge;
      const x = (artRect.left-origin.left)*units.x + src.x + src.w;
      const y = (artRect.top-origin.top)*units.y + src.y + src.h/2;
      const shelfScale = src.h / width;
      const spineScale = src.w / binding.depth;
      const pose = (px, py, scale, depthScale, pitch, roll) =>
        'translate3d('+(px-hingeX)+'px,'+(py-hingeY)+'px,0) perspective(1350px) '+
        'rotateZ('+roll+'deg) rotateX('+pitch+'deg) scale3d('+scale+','+scale+','+depthScale+')';
      const rest = pose(hingeX,hingeY,1,1,0,0);
      animate(shelf, [{opacity:1}, {opacity:1,offset:.2}, {opacity:0}], 620,'ease-in-out');
      await animate(cover, [
        {transform:pose(x,y,shelfScale,spineScale,-90,90), easing:'ease-in'},
        {transform:pose(x+(hingeX-x)*.15,y+(hingeY-y)*.1,shelfScale*1.19,spineScale*.86,-74,79),offset:.23,
          easing:'cubic-bezier(.23,.38,.25,1)'},
        {transform:rest,offset:.94}, {transform:rest}
      ], 620);
      if (state.signal.aborted) return false;
      root.dataset.takePhase = 'open';
      // Opening time and curve are identical for page 1 and for a saved page.
      // The shadow retreats along the lower sheet as the real upper board lifts.
      opening = element('st-cover-shadow', cover.querySelector('.sd-lower-leaf'));
      animate(opening, [
        {opacity:.40,transform:'scaleY(1)'}, {opacity:.24,transform:'scaleY(.8)',offset:.30},
        {opacity:.13,transform:'scaleY(.21)',offset:.58}, {opacity:0,transform:'scaleY(.025)'}
      ], 800,'ease-out');
      animate(binding.spine,[{opacity:1},{opacity:0}],350);
      animate(binding.lip,[{opacity:1},{opacity:0}],460);
      animate(reader.querySelector('.book-nav'),[{opacity:0},{opacity:0,offset:.46},{opacity:1}],800);
      await animate(binding.upperBoard, [
        {transform:'translateZ('+binding.depth+'px) rotateX(-180deg)'},
        {transform:'translateZ(0px) rotateX(0deg)'}
      ], 800, 'cubic-bezier(.43,.045,.22,1)');
      if (state.signal.aborted) return false;
      showReader();
      return true;
    } catch (error) {
      if (state.signal.aborted || error.name === 'AbortError') return false;
      throw error;
    } finally {
      // An aborted animation may have already been replaced by a later tap.
      if (!state.signal.aborted) cleanup();
      if (current === state) current = null;
    }
  }
  return {play, cancel};
};
