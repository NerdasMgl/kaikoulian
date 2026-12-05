(() => {
  'use strict';

  // All timestamps in evidence are milliseconds from the beginning of the recording.
  // A low-level interval is an acoustic observation, never a fluency score.
  function quietIntervals(audio, minQuietMs) {
    const frameSeconds = 0.04;
    const frameSize = Math.round(audio.sampleRate * frameSeconds);
    const levels = new Float32Array(Math.ceil(audio.length / frameSize));
    for (let ch = 0; ch < audio.numberOfChannels; ch++) {
      const samples = audio.getChannelData(ch);
      for (let i = 0; i < levels.length; i++) {
        const start = i * frameSize, end = Math.min(start + frameSize, samples.length);
        let sum = 0;
        for (let j = start; j < end; j++) sum += samples[j] * samples[j];
        levels[i] = Math.max(levels[i], Math.sqrt(sum / (end - start)));
      }
    }
    const sorted = levels.slice().sort();
    const floor = sorted[Math.floor(sorted.length * 0.2)] || 0;
    const loud = sorted[Math.floor(sorted.length * 0.95)] || 0;
    const threshold = Math.max(0.004, Math.min(floor * 2.5, loud * 0.35, 0.025));
    const msAt = i => Math.round(1000 * Math.min(i * frameSize, audio.length) / audio.sampleRate);
    const events = [];
    let sinceSound = null, quietStart = null, hasEarlierSound = false;
    for (let i = 0; i < levels.length; i++) {
      if (levels[i] < threshold) {
        if (hasEarlierSound && quietStart === null) quietStart = i;
        sinceSound = null;
        continue;
      }
      if (sinceSound === null) sinceSound = i;
      // Ignore isolated clicks when deciding whether a quiet interval is inside an answer.
      if (msAt(i + 1) - msAt(sinceSound) < 160) continue;
      if (quietStart !== null && msAt(sinceSound) - msAt(quietStart) >= minQuietMs) {
        events.push({kind:'quiet', startMs:msAt(quietStart), endMs:msAt(sinceSound)});
      }
      hasEarlierSound = true;
      quietStart = null;
    }
    return {events, thresholdDbFS:Math.round(20 * Math.log10(threshold) * 10) / 10};
  }

  window.createRecordingEvidence = function () {
    return {
      version:1, durationMs:0, events:[], quietStatus:'unavailable', transcriptStatus:'unavailable',
      timeOrigin:'recording-start', transcriptTimeBasis:'recognition-result-arrival',
      quietThresholdMs:2000, quietScope:'between-audible-intervals',
      quietMethod:'adaptive-rms-40ms', minAudibleRunMs:160
    };
  };

  async function measure(answer) {
    const evidence = answer.evidence;
    const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Decoder || !answer.audio?.size) return;
    try {
      const decoder = new Decoder(1, 1, 16000);
      const audio = await decoder.decodeAudioData(await answer.audio.arrayBuffer());
      if (!audio.length) return;
      evidence.durationMs = Math.round(audio.duration * 1000);
      const measurement = quietIntervals(audio, evidence.quietThresholdMs);
      evidence.events.push(...measurement.events);
      evidence.quietThresholdDbFS = measurement.thresholdDbFS;
      evidence.quietStatus = 'measured';
    } catch {
      // Even when this browser cannot decode its own recording, keep the original blob.
    }
  }

  window.measureAnswerEvidence = measure;
})();
