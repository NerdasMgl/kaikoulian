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

  function wavURL(samples) {
    const bytes = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(bytes);
    const tag = (offset, value) => {
      for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
    };
    tag(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true);
    tag(8, 'WAVE'); tag(12, 'fmt '); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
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

    function startFallback() {
      fallbackURL = wavURL(makeClick(0));
      for (let i = 0; i < 4; i++) {
        const audio = new Audio(fallbackURL);
        audio.preload = 'auto';
        audio.volume = 0;
        const player = {audio, used: false};
        players.push(player);
        // Prime each media element within the same actual user gesture.
        audio.play().then(() => {
          if (!player.used) { audio.pause(); audio.currentTime = 0; }
        }).catch(() => {});
      }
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
          buffers = [0, 1, 2].map(v => {
            const samples = makeClick(v);
            const buffer = context.createBuffer(1, samples.length, sampleRate);
            buffer.getChannelData(0).set(samples);
            return buffer;
          });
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

    function stop() {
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
      if (master) master.gain.value = muted ? 0 : 0.84;
      if (!muted) unlock();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      if (context) context.close().catch(() => {});
      if (fallbackURL) URL.revokeObjectURL(fallbackURL);
    }
    return {unlock, tick, stop, setMuted, dispose};
  };
})();
