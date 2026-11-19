(() => {
  'use strict';

  const sampleRate = 44100;

  // A spring tip catches a paper edge, then seats against the wooden stop.
  // The two transients are only eight milliseconds apart and read as one click.
  function makeClick(variation) {
    const samples = new Float32Array(Math.ceil(sampleRate * 0.040));
    const pitch = [1, 1.035, 0.978][variation];
    const ring = (t, hz, decay) => Math.sin(2 * Math.PI * hz * pitch * t) * Math.exp(-t / decay);
    let seed = [57, 193, 311][variation];
    let smoothNoise = 0;
    let slowNoise = 0;
    for (let i = 0; i < samples.length; i++) {
      const t = i / sampleRate;
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      smoothNoise += 0.43 * (noise - smoothNoise);
      slowNoise += 0.13 * (smoothNoise - slowNoise);
      const grain = smoothNoise - slowNoise;
      const attack = 1 - Math.exp(-t / 0.00023);
      const snap = 0.33 * ring(t, 1460, 0.0021) + 0.16 * ring(t, 2660, 0.0011);
      const body = 0.25 * ring(t, 735, 0.0042) + 0.09 * ring(t, 386, 0.0059);
      const paper = 0.43 * grain * Math.exp(-t / 0.0024);
      const u = t - 0.0078;
      const seat = u <= 0 ? 0 : (1 - Math.exp(-u / 0.00034)) *
        (0.26 * ring(u, 935, 0.0030) + 0.15 * ring(u, 510, 0.0047) + 0.18 * grain * Math.exp(-u / 0.0016));
      samples[i] = (attack * (snap + body + paper) + seat) * Math.min(1, (samples.length - 1 - i) / 96);
    }
    return samples;
  }

  const foleyRate = 24000;

  // Changes in grip break up a soft rush of fibres into the little dry
  // catches of one sheet rubbing against another.
  function brush(samples, at, duration, level, seed, softness) {
    const start = Math.round(at * foleyRate), length = Math.round(duration * foleyRate);
    let fast = 0, mid = 0, low = 0, grip = .5, target = .5, until = 0;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      if (i >= until) {
        target = .22 + .78 * noise * noise;
        until = i + 39 + (seed >>> 25);
      }
      grip += .031 * (target - grip);
      fast += softness * (noise - fast);
      mid += .18 * (noise - mid);
      low += .045 * (noise - low);
      const arch = Math.sin(Math.PI * i / length);
      samples[start+i] += level * arch * arch * grip * ((fast-mid)*.83 + (mid-low)*1.45);
    }
  }

  // Heavily damped, inharmonic wood and board resonances die within one tap.
  function contact(samples, at, level, pitch, decay) {
    const start = Math.round(at * foleyRate), length = Math.ceil(7 * decay * foleyRate);
    for (let i = 0; i < length && start+i < samples.length; i++) {
      const t = i / foleyRate, phase = 2 * Math.PI * pitch * t;
      const body = .58 * Math.sin(phase) * Math.exp(-t / decay)
        + .34 * Math.sin(phase * 2.63) * Math.exp(-t / (decay * .49))
        + .16 * Math.sin(phase * 5.18) * Math.exp(-t / (decay * .23));
      samples[start+i] += level * (1 - Math.exp(-t / .00065)) * body;
    }
  }

  function makeFoley() {
    const shake = new Float32Array(Math.ceil(foleyRate * .85));
    // Folders scuff during a stroke and tap the tray as it reverses. The
    // final, harder stroke also dislodges the loose card.
    const beats = [
      [.012,.120,.47,.18,248], [.141,.270,.65,.25,219],
      [.290,.405,.75,.24,237], [.425,.525,.84,.31,204]
    ];
    for (const [from, turn, friction, knock, pitch] of beats) {
      brush(shake, from, turn-from+.012, friction, pitch, .72);
      contact(shake, turn, knock, pitch, .012);
      brush(shake, turn+.007, .031, knock*1.7, pitch+17, .85);
    }
    brush(shake, .502, .169, .69, 5813, .85);
    brush(shake, .609, .094, .54, 4103, .96);
    brush(shake, .671, .052, .25, 173, .61);
    contact(shake, .661, .095, 226, .010);
    brush(shake, .741, .060, .16, 757, .58);
    const land = new Float32Array(Math.ceil(foleyRate * .155));
    // First the near corner touches, then the broad face of the paper lies flat.
    contact(land, 0, .12, 310, .006);
    contact(land, .013, .19, 156, .015);
    brush(land, 0, .023, .74, 273, .95);
    brush(land, .009, .057, .67, 417, .67);
    brush(land, .037, .088, .25, 811, .59);
    return {shake, land};
  }

  function wavURL(samples, rate = sampleRate) {
    const bytes = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(bytes);
    const tag = (offset, value) => {
      for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
    };
    tag(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true);
    tag(8, 'WAVE'); tag(12, 'fmt '); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    tag(36, 'data'); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.round(samples[i] * 32767), true);
    return URL.createObjectURL(new Blob([bytes], {type: 'audio/wav'}));
  }

  window.createDetentSound = function createDetentSound() {
    let context, master, buffers, fallbackURL;
    let muted = false, armed = false, disposed = false, serial = 0, nextStart = 0;
    const active = new Set();
    const players = [];
    let foley, foleyBuffers, scene, generation = 0, landingTimer;
    const foleyPlayers = {};

    function prepareFoley() {
      if (!disposed && !foley) foley = makeFoley();
    }
    // Do the grain synthesis between interactions, never on an animation frame.
    if (window.requestIdleCallback) window.requestIdleCallback(prepareFoley, {timeout:1000});
    else setTimeout(prepareFoley, 0);

    function primePlayer(url) {
      const audio = new Audio(url);
      audio.preload = 'auto';
      audio.volume = 0;
      const player = {audio, used: false};
      audio.play().then(() => {
        if (!player.used) { audio.pause(); audio.currentTime = 0; }
      }).catch(() => {});
      return player;
    }
    function startFallback() {
      fallbackURL = wavURL(makeClick(0));
      for (let i = 0; i < 4; i++) players.push(primePlayer(fallbackURL));
      prepareFoley();
      for (const name of ['shake','land']) {
        foleyPlayers[name] = primePlayer(wavURL(foley[name], foleyRate));
      }
    }
    function bufferFor(samples, rate) {
      const buffer = context.createBuffer(1, samples.length, rate);
      buffer.getChannelData(0).set(samples);
      return buffer;
    }

    function unlock() {
      if (disposed || muted) return;
      if (!armed) {
        armed = true;
        const AudioEngine = window.AudioContext || window.webkitAudioContext;
        try {
          if (!AudioEngine) { startFallback(); return; }
          context = new AudioEngine({latencyHint: 'interactive'});
          master = context.createGain();
          master.gain.value = 0.84;
          master.connect(context.destination);
          buffers = [0, 1, 2].map(v => bufferFor(makeClick(v), sampleRate));
          prepareFoley();
          foleyBuffers = {shake:bufferFor(foley.shake,foleyRate), land:bufferFor(foley.land,foleyRate)};
          // Silent priming handles WebKit's user-gesture gate without a click
          // when the user opens a compartment or a folder.
          const silent = context.createBufferSource();
          silent.buffer = context.createBuffer(1, 1, sampleRate);
          silent.connect(master); silent.onended = () => silent.disconnect(); silent.start();
        } catch {
          if (context) context.close().catch(() => {});
          context = null;
          startFallback();
          return;
        }
      }
      if (context && context.state !== 'running' && context.state !== 'closed') {
        context.resume().catch(() => {});
      }
    }

    function tick() {
      if (muted || !armed || disposed) return;
      if (!context) {
        const player = players[serial++ % players.length];
        if (!player) return;
        player.used = true;
        player.audio.volume = 0.84;
        player.audio.currentTime = 0;
        player.audio.play().catch(() => {});
        return;
      }
      if (context.state !== 'running') return;
      const voice = context.createBufferSource();
      voice.buffer = buffers[serial++ % buffers.length];
      // Separate two notches crossed in the same animation frame so they
      // remain audible as two detents instead of one unexpectedly loud pulse.
      const at = Math.max(context.currentTime, nextStart);
      nextStart = at + 0.010;
      active.add(voice);
      voice.connect(master);
      voice.onended = () => { active.delete(voice); voice.disconnect(); };
      voice.start(at);
    }

    function stopShake() {
      generation++;
      clearTimeout(landingTimer);
      for (const {audio} of Object.values(foleyPlayers)) audio.pause();
      if (!scene) return;
      const {bus, voices} = scene;
      scene = null;
      const now = context.currentTime;
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(bus.gain.value, now);
      bus.gain.linearRampToValueAtTime(0, now+.008);
      for (const voice of voices) voice.stop(now+.009);
    }

    function playShake({releaseAt=.62, landAt=1.41}={}) {
      stopShake();
      if (muted || !armed || disposed || document.hidden) return;
      const rate = .62/Math.max(.01, releaseAt);
      if (!context) {
        const play = (name, speed) => {
          const player = foleyPlayers[name];
          if (!player || document.hidden) return;
          player.used = true;
          player.audio.currentTime = 0;
          player.audio.volume = .84;
          player.audio.playbackRate = speed;
          player.audio.play().catch(() => {});
        };
        if (landAt > 0) {
          play('shake', rate);
          landingTimer = setTimeout(() => play('land', 1), landAt*1000);
        } else play('land', 1);
        return;
      }
      const ticket = generation, start = performance.now();
      function schedule() {
        if (ticket !== generation || context.state !== 'running' || document.hidden) return;
        const now = context.currentTime, elapsed = (performance.now()-start)/1000;
        if (elapsed >= landAt+.155) return;
        const bus = context.createGain(), voices = new Set();
        bus.connect(master);
        bus.gain.setValueAtTime(0,now);
        bus.gain.linearRampToValueAtTime(1,now+.004);
        scene = {bus, voices};
        function cue(buffer, time, speed) {
          // A first-gesture audio unlock can take a few frames. Join the motion
          // already on screen instead of playing the entire sequence late.
          const offset = Math.max(0, elapsed-time)*speed;
          if (offset >= buffer.duration) return;
          const voice = context.createBufferSource();
          voice.buffer = buffer;
          voice.playbackRate.value = speed;
          voices.add(voice);
          voice.connect(bus);
          voice.onended = () => {
            voice.disconnect();
            voices.delete(voice);
            if (!voices.size) {
              bus.disconnect();
              if (scene?.bus === bus) scene = null;
            }
          };
          voice.start(now+Math.max(0,time-elapsed),offset);
        }
        if (landAt > 0) cue(foleyBuffers.shake,0,rate);
        cue(foleyBuffers.land,landAt,1);
      }
      if (context.state === 'running') schedule();
      else if (context.state !== 'closed') context.resume().then(schedule).catch(() => {});
    }

    function stop() {
      stopShake();
      nextStart = 0;
      for (const voice of active) {
        try { voice.stop(); } catch {}
      }
      active.clear();
      for (const {audio} of players) audio.pause();
    }

    function setMuted(value) {
      const next = Boolean(value);
      if (muted === next) return;
      muted = next;
      if (muted) stop();
      if (master) {
        const now = context.currentTime;
        master.gain.cancelScheduledValues(now);
        master.gain.setTargetAtTime(muted ? 0 : .84, now, .002);
      }
      if (!muted) unlock();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      if (context) context.close().catch(() => {});
      if (fallbackURL) URL.revokeObjectURL(fallbackURL);
      for (const {audio} of Object.values(foleyPlayers)) URL.revokeObjectURL(audio.src);
    }
    return {unlock, tick, playShake, stopShake, stop, setMuted, dispose};
  };
})();
