(() => {
  'use strict';

  window.transcribePracticeRecording = async function (audio) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 300000);
    try {
      let response;
      try {
        const endpoint = window.kaikoulianIOS ? '/api/transcribe' : 'http://127.0.0.1:45472/api/transcribe';
        response = await fetch(endpoint, {
          method:'POST', body:audio, headers:{...window.kaikoulianIOS?.headers,'Content-Type':audio.type || 'application/octet-stream'},
          credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', signal:controller.signal
        });
      } catch (error) {
        const failure = new Error(error.name === 'AbortError' ? '这段录音转写超时。' : '暂时连不上语音识别服务。');
        failure.retryable=true;
        throw failure;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        const error = new Error(result?.error || '这次转写没有完成。');
        error.retryable=response.status===408 || response.status===429 || response.status>=500;
        throw error;
      }
      if (typeof result?.text !== 'string' || !Array.isArray(result.segments)) throw new Error('转写结果不完整。');
      const events = result.segments.map(({start,end,text}) => {
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start ||
            typeof text !== 'string' || !text.trim()) throw new Error('转写片段无法与录音对齐。');
        const startMs = Math.round(start * 1000);
        return {kind:'transcript', startMs, atMs:startMs, endMs:Math.round(end * 1000), text:text.trim(), final:true};
      });
      const text = result.text.trim();
      if (Boolean(text) !== Boolean(events.length)) throw new Error('转写结果缺少原话或时间标记。');
      return {text,events};
    } finally {
      clearTimeout(timeout);
    }
  };
})();
