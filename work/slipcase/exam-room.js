(() => {
  'use strict';

  const READ_SECONDS = 60, ANSWER_SECONDS = 180;
  const PRACTICE_SECONDS = READ_SECONDS + ANSWER_SECONDS;
  const two = number => String(number).padStart(2, '0');
  const mmss = seconds => two(Math.floor(seconds / 60)) + ':' + two(seconds % 60);
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function makeButton(action, title, cls) {
    const node = el('button', cls, title);
    node.type = 'button';
    node.dataset.act = action;
    return node;
  }
  function paperFor(question, index, total) {
    const paper = el('section', 'er-paper');
    const number = el('div', 'er-paper-number');
    number.append(el('span', '', '面试题纸'), el('span', '', two(index + 1) + ' / ' + two(total)));
    paper.append(number);
    const title = window.readerQuestionTitle ? window.readerQuestionTitle(question) : question.title;
    if (title) paper.append(el('h2', '', title));
    if (window.renderQuestionBody) {
      const copy = el('div', 'er-question-copy');
      window.renderQuestionBody(copy, question.paragraphs);
      paper.append(copy);
    } else {
      for (const text of question.paragraphs) paper.append(el('p','',text));
    }
    const material = question.material;
    if (material) {
      const details = el('details', 'er-material');
      details.open = true;
      details.append(el('summary', '', material.title || '对照材料'));
      const table = el('table');
      const header = table.createTHead().insertRow();
      for (const name of material.columns) header.append(el('th', '', name));
      const body = table.createTBody();
      for (const values of material.rows) {
        const row = body.insertRow();
        values.forEach(value => row.append(el('td', '', value)));
      }
      details.append(table);
      if (material.note) details.append(el('small', '', material.note));
      paper.append(details);
    }
    return paper;
  }

  window.createExamRoom = function createExamRoom({host, onExit, onFinish, onReveal}) {
    host.setAttribute('role','dialog');
    host.setAttribute('aria-modal','true');
    host.setAttribute('aria-label','模拟考场');
    host.innerHTML = `
      <div class="er-layout">
        <header class="er-bar"><button type="button" data-act="exit" class="er-exit" aria-label="退出考场"><i aria-hidden="true"></i><span>退出考场</span></button><span class="er-mode"></span></header>
        <div class="er-scene" role="group"><img alt="" draggable="false"><img class="er-room-overview" alt="" draggable="false"><div class="er-scene-edge"></div></div>
        <div class="er-sheet">
          <div class="er-strip"><span class="er-stage-label"></span><span class="er-timing"><span class="er-read-duration" hidden></span><span class="er-answer-method" hidden></span><span class="er-time-label" hidden></span><time class="er-clock"></time></span></div>
          <div class="er-content" tabindex="-1"></div>
          <footer class="er-footer"><p class="er-message" role="status" hidden></p><div class="er-actions"></div></footer>
        </div>
      </div>
      <span class="sr-only er-answer-announcement" role="status" aria-atomic="true"></span>
      <div class="er-exit-shade" hidden><section role="alertdialog" aria-label="退出本场面试" aria-modal="true" class="er-dialog">
        <h2>退出本场面试？</h2><p>退出会放弃本场尚未保存的作答。</p>
        <button type="button" data-act="stay" class="er-primary">继续本场面试</button>
        <button type="button" data-act="quit" class="er-link">退出考场</button>
      </section></div>`;
    const one = selector => host.querySelector(selector);
    const layout = one('.er-layout'), content = one('.er-content');
    const stageLabel = one('.er-stage-label'), clock = one('.er-clock'), actions = one('.er-actions');
    const strip = one('.er-strip'), sheet = one('.er-sheet'), bar = one('.er-bar');
    const answerMethod = one('.er-answer-method'), timeLabel = one('.er-time-label'), readDuration = one('.er-read-duration');
    const announcement = one('.er-answer-announcement');
    const alert = one('.er-message'), confirm = one('.er-exit-shade');
    const scene = one('.er-scene'), phone = host.closest('#phone');
    let questions = [], mode, index, input, stage = 'closed', stream = null, micToken = 0;
    let answers = [], current = null, recorder = null, speech = null, stopRecording = null;
    let captureHadGap = false;
    let interval = 0, session = 0, requesting = false, paperToggle = null;
    let localSpeech = null;
    let speechEnd = null;
    let readingMedia = null, resumeReading = false, handoffFrame = null;
    let mediaForQuestion = {};
    let retryTarget = null, retryReminder = null;
    let filmRequest = null, filmBlobURL = null;
    let seatTimer = 0, entryTimer = 0;

    function immersive() { return host.classList.contains('er-interview-film'); }
    function state(next) {
      stage = next;
      host.dataset.state = next;
      const answering = next === 'answer';
      const reading = next === 'reading' || next === 'arming';
      const inHeader = reading || answering;
      if (inHeader && strip.parentElement !== bar) bar.append(strip);
      else if (!inHeader && strip.parentElement !== sheet) sheet.prepend(strip);
      answerMethod.hidden = !answering;
      readDuration.hidden = !reading;
      timeLabel.hidden = !inHeader;
      timeLabel.textContent = reading ? '已读' : '剩余';
      if (!answering) {
        delete answerMethod.dataset.recording;
        answerMethod.textContent = '';
        announcement.textContent = '';
      }
      const landscape = immersive() && ['reading','arming','answer','saving','save-error'].includes(next);
      if (phone && phone.classList.contains('er-landscape') !== landscape) {
        phone.classList.toggle('er-landscape',landscape);
        window.dispatchEvent(new Event('examlayoutchange'));
      }
      if (next === 'seat' || next === 'closed') window.removeEventListener('beforeunload',guardDeparture);
      else window.addEventListener('beforeunload',guardDeparture);
    }
    function guardDeparture(event) {
      event.preventDefault();
      event.returnValue = '';
    }
    function message(text = '') {
      alert.textContent = text;
      alert.hidden = !text;
    }
    function setPanel(next, label) {
      clearInterval(interval);
      retryReminder?.remove();
      state(next);
      stageLabel.textContent = label;
      message();
      clock.hidden = true;
      clock.classList.remove('er-last-seconds');
      actions.replaceChildren();
      content.replaceChildren();
      content.scrollTop = 0;
      content.focus({preventScroll:true});
      host.classList.remove('er-reading-up','er-paper-open');
      paperToggle = null;
    }
    function primary(action, text) {
      const button = makeButton(action, text, 'er-primary');
      actions.append(button);
      return button;
    }
    function stopTracks() {
      if (stream) stream.getTracks().forEach(track => track.stop());
      stream = null;
    }
    function cancelSpeech() {
      if (!speech) return;
      const old = speech;
      speech = null;
      old.onresult = old.onerror = old.onend = old.onstart = null;
      speechEnd?.();
      speechEnd = null;
      try { old.abort(); } catch {}
    }
    function releaseMedia() {
      cancelSpeech();
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch {}
      }
      recorder = null;
      stopRecording = null;
      stopTracks();
    }
    function stopReading() {
      const media = readingMedia;
      readingMedia = null;
      resumeReading = false;
      delete host.dataset.cue;
      filmRequest?.abort();
      filmRequest = null;
      if (!media) return;
      if (handoffFrame !== null) media.cancelVideoFrameCallback(handoffFrame);
      handoffFrame = null;
      media.onended = media.onerror = media.onplaying = media.onpause = null;
      media.ontimeupdate = media.onloadedmetadata = null;
      media.pause();
      media.removeAttribute('src');
      media.load();
      media.remove();
      if (filmBlobURL) URL.revokeObjectURL(filmBlobURL);
      filmBlobURL = null;
    }
    function close() {
      session++;
      micToken++;
      requesting = false;
      clearInterval(interval);
      clearTimeout(seatTimer);
      clearTimeout(entryTimer);
      entryTimer = 0;
      host.classList.remove('er-seated');
      stopReading();
      releaseMedia();
      host.hidden = true;
      confirm.hidden = true;
      layout.inert = false;
      content.replaceChildren();
      actions.replaceChildren();
      retryReminder?.remove();
      retryReminder = null;
      retryTarget = null;
      questions = []; answers = []; current = null;
      state('closed');
    }
    function open(config) {
      close();
      if (!config.questions?.length) return;
      questions = config.questions.slice();
      mode = config.mode === 'mock' ? 'mock' : 'practice';
      index = 0;
      const target = config.retryTarget;
      if (mode === 'practice' && questions.length === 1 && target?.questionId === questions[0].id &&
          typeof target.advice === 'string' && target.advice.trim()) {
        retryTarget = {...target};
        retryReminder = el('aside','er-retry-focus');
        retryReminder.setAttribute('aria-label','本遍练习重点');
        retryReminder.append(el('strong','','这一遍练什么'),document.createTextNode(retryTarget.advice));
      }
      input = navigator.mediaDevices?.getUserMedia && window.MediaRecorder ? 'audio' : 'text';
      one('.er-mode').textContent = mode === 'mock' ? '未知题模考' : '单题练习';
      host.dataset.mode = mode;
      host.hidden = false;
      mediaForQuestion = mode === 'practice' ? (window.practiceQuestionAssets?.[questions[0].id] || {}) : {};
      const useFilm = !!mediaForQuestion.film;
      const poster = useFilm && mediaForQuestion.poster;
      host.classList.toggle('er-interview-film',useFilm);
      scene.setAttribute('aria-label',poster ? '考生座位前方的七位考官' : '考场全景，考生桌在左侧，考官席在对面');
      one('.er-scene img').src = poster || 'art/room-seated.webp';
      one('.er-room-overview').src = poster || 'art/room-entry.webp';
      if (useFilm) {
        // Use the question-card tap for audible playback, before requesting the microphone.
        reveal();
        if (input === 'audio') requestFilmMicrophone();
      } else seat();
    }
    function seat() {
      setPanel('seat','入场前');
      const title = el('h2','er-title','准备入场');
      const guide = mode === 'mock'
        ? '入座后依次揭开 ' + questions.length + ' 道题，答完整场再复盘。'
        : mediaForQuestion.audio
          ? '入座后听主考官念题。题目念完，你可以先想一会儿，准备好就直接开口。'
          : '入座后阅读桌上的题纸。你可以先想一会儿，再完整回答。';
      const schedule = el('dl','er-schedule');
      const timing = mode === 'practice'
        ? [['本次练习','1 道题'], ['思考与作答','共 4 分钟']]
        : [['每题审题','1 分钟'],['每题作答','3 分钟']];
      for (const [label, value] of timing) {
        const part = el('div');
        part.append(el('dt','',label), el('dd','',value));
        schedule.append(part);
      }
      const choices = el('div','er-choices');
      choices.setAttribute('role','group'); choices.setAttribute('aria-label','选择作答方式');
      choices.append(makeButton('voice','录音作答','er-choice'),makeButton('type','文字作答','er-choice'));
      content.append(title);
      if (retryReminder) content.append(retryReminder);
      content.append(el('p','er-copy',guide),schedule,choices,el('p','er-method-note'));
      primary('sit', '进入考场');
      updateMethod();
    }
    function updateMethod() {
      for (const [action,value] of [['voice','audio'],['type','text']]) {
        one('[data-act="'+action+'"]').setAttribute('aria-pressed',String(input === value));
      }
      const note = one('.er-method-note');
      note.textContent = input === 'audio'
        ? (mode === 'practice' ? '入场前确认麦克风权限。思考与作答计时开始时自动录音，保存在本机。' : '入场前确认麦克风权限，作答时录音并保存在本机。')
        : '用键盘写下你的完整回答。';
      const sit = one('[data-act="sit"]');
      sit.disabled = requesting;
      sit.textContent = requesting ? '等待麦克风权限…' : '进入考场';
    }
    async function sit() {
      if (stage !== 'seat' || requesting) return;
      if (input === 'audio') {
        if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
          message('此浏览器无法录音，请选择文字作答。');
          return;
        }
        requesting = true; updateMethod(); message();
        const token = ++micToken;
        try {
          const acquired = await navigator.mediaDevices.getUserMedia({audio:true,video:false});
          if (token !== micToken || stage !== 'seat') {
            acquired.getTracks().forEach(track => track.stop());
            return;
          }
          if (!acquired.getAudioTracks().some(track => track.readyState === 'live')) {
            acquired.getTracks().forEach(track => track.stop());
            throw new Error('empty stream');
          }
          stream = acquired;
          stream.getAudioTracks().forEach(track => {track.enabled=false;});
          prepareSpeech();
        } catch {
          if (token === micToken && stage === 'seat') {
            requesting = false; updateMethod();
            message('麦克风未开启。可重试，或选择文字作答后入座。');
          }
          return;
        }
        requesting = false;
      }
      setPanel('entering','入场');
      content.append(el('h2','er-title','请坐。'));
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      seatTimer = setTimeout(() => {
        host.classList.add('er-seated');
        scene.setAttribute('aria-label','入座后平视长桌对面的七位考官');
      }, still ? 0 : 600);
      entryTimer = setTimeout(() => {
        entryTimer = 0;
        finishEntry();
      }, still ? 100 : 1550);
    }
    async function requestFilmMicrophone() {
      const token = ++micToken;
      requesting = true;
      try {
        const acquired = await navigator.mediaDevices.getUserMedia({audio:true,video:false});
        if (token !== micToken || (stage !== 'reading' && stage !== 'arming')) {
          acquired.getTracks().forEach(track => track.stop());
          return;
        }
        if (!acquired.getAudioTracks().some(track => track.readyState === 'live')) {
          acquired.getTracks().forEach(track => track.stop());
          throw new Error('No audio track');
        }
        stream = acquired;
        stream.getAudioTracks().forEach(track => {track.enabled=false;});
        prepareSpeech();
      } catch {
        if (token === micToken && (stage === 'reading' || stage === 'arming')) {
          input = 'text';
          updateFilmMethod();
          message('麦克风未开启，本题可用文字作答。');
        }
      } finally {
        if (token === micToken) {
          requesting = false;
          armRecorder();
        }
      }
    }
    function updateFilmMethod() {
      const method = one('.er-film-method');
      if (!method) return;
      const voice = input === 'audio';
      method.dataset.act = voice ? 'type' : 'voice';
      method.textContent = voice ? '文字作答' : '录音作答';
      method.disabled = !voice && !(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
    }
    function filmPaper(paper, opened = false) {
      paper.id = 'er-current-paper';
      paper.hidden = !opened;
      const toggle = makeButton('paper',opened ? '收起题纸' : '题纸','er-link er-paper-switch');
      toggle.setAttribute('aria-controls',paper.id);
      toggle.setAttribute('aria-expanded',String(opened));
      host.classList.toggle('er-paper-open',opened);
      paperToggle = {paper,toggle};
      actions.append(toggle);
    }
    function finishEntry() {
      if (stage === 'entering' && !entryTimer && confirm.hidden && !document.hidden) reveal();
    }
    function updateReadingClock(media) {
      const elapsed = Math.floor(media.currentTime);
      const total = media instanceof HTMLVideoElement ? Math.ceil(mediaForQuestion.speechEnd)
        : Number.isFinite(media.duration) ? Math.round(media.duration) : null;
      readDuration.textContent = total === null ? '' : '共 ' + mmss(total);
      clock.textContent = mmss(elapsed);
      clock.setAttribute('aria-label','读题已播放 '+elapsed+' 秒'+(total === null ? '' : '，共 '+total+' 秒'));
    }
    function tick(seconds, expire, started = performance.now()) {
      const phase = stage;
      const deadline = started + seconds * 1000;
      clock.hidden = false;
      const update = () => {
        if (stage !== phase) return;
        const left = Math.max(0,Math.ceil((deadline-performance.now())/1000));
        clock.textContent = mmss(left);
        clock.setAttribute('aria-label', (phase === 'answer' ? '本题' : stageLabel.textContent)+'剩余'+left+'秒');
        clock.classList.toggle('er-last-seconds',left <= 10);
        if (!left) { clearInterval(interval); expire(); }
      };
      update();
      interval = setInterval(update, 250);
    }
    function reveal() {
      const question = questions[index];
      onReveal?.(question);
      const film = mode === 'practice' && mediaForQuestion.film;
      if (film || mediaForQuestion.audio) {
        setPanel('reading','考官读题');
        const paper = paperFor(question,index,questions.length);
        if (retryReminder) {
          if (immersive()) one('.er-footer').prepend(retryReminder);
          else content.append(retryReminder);
        }
        content.append(paper);
        if (immersive()) filmPaper(paper);
        actions.append(makeButton('reading-play','播放读题','er-reading-control'));
        if (immersive()) {
          const more = el('details','er-more');
          const summary = el('summary','','⋯');
          summary.setAttribute('aria-label','更多选项');
          const menu = el('div','er-more-menu');
          menu.append(makeButton('type','文字作答','er-film-method'),makeButton('skip-reading','跳过朗读',''));
          more.append(summary,menu);
          actions.append(more);
          updateFilmMethod();
          clock.hidden = false;
          startReading(film,true);
          return;
        }
        primary('skip-reading','跳过朗读');
        startReading(film || mediaForQuestion.audio, !!film);
      } else prepare();
    }
    function prepare(skipReading = false) {
      if (readingMedia instanceof HTMLVideoElement) {
        const film = readingMedia;
        film.muted = true;
        if (skipReading && film.currentTime < mediaForQuestion.speechEnd) seekFilm(film,mediaForQuestion.speechEnd);
        if (film.paused && !film.ended) playReading();
      } else stopReading();
      if (mode === 'practice') { startAnswer(); return; }
      setPanel('prepare', '审题');
      content.append(paperFor(questions[index],index,questions.length));
      primary('answer','开始作答');
      tick(READ_SECONDS,startAnswer);
    }
    function playReading() {
      const media = readingMedia;
      if (!media?.src || document.hidden || !confirm.hidden) return;
      media.play().catch(error => {
        if (media !== readingMedia || error.name === 'AbortError' || media.error) return;
        if (stage === 'reading') message('点「播放读题」即可听题。');
      });
    }
    function seekFilm(media,time) {
      if (filmBlobURL && media.src !== filmBlobURL && (!media.seekable.length || media.seekable.end(media.seekable.length-1) < time)) {
        media.src = filmBlobURL;
      }
      media.currentTime = time;
    }
    async function prepareFilmSeeking(media, src) {
      if (location.protocol === 'http:' || location.protocol === 'https:') {
        // A plain static host can return the entire MP4 for a range request.
        // Its URL is then unseekable in Chrome; a local blob can still loop it.
        filmRequest = new AbortController();
        try {
          const response = await fetch(src, {headers:{Range:'bytes=0-1'},signal:filmRequest.signal});
          if (response.status === 200) {
            const blob = await response.blob();
            if (readingMedia !== media) return;
            filmBlobURL = URL.createObjectURL(blob);
          }
        } catch {
          // The native player also handles file URLs and servers that reject fetch.
        }
      }
      if (readingMedia !== media) return;
      filmRequest = null;
      if ((stage === 'arming' || stage === 'answer') && media.currentTime < mediaForQuestion.speechEnd && filmBlobURL) {
        seekFilm(media,mediaForQuestion.speechEnd);
        playReading();
      }
    }
    function offerReadingRecovery() {
      clock.hidden = true;
      if (paperToggle?.paper.hidden) paperToggle.toggle.click();
      const button = one('[data-act="reading-play"]');
      if (button) {
        button.dataset.act = 'retry-reading';
        button.textContent = '重试读题';
      }
      const skip = one('[data-act="skip-reading"]');
      if (skip) { skip.textContent = '开始思考和答题'; actions.append(skip); }
      message('读题音视频暂时无法播放，可以重试或看题纸继续。');
    }
    function startReading(src, film) {
      const media = el(film ? 'video' : 'audio','er-reading-media');
      readingMedia = media;
      const playbackButton = () => one('[data-act="reading-play"]');
      const handoff = time => {
        if (film && time >= mediaForQuestion.speechEnd && stage === 'reading' && confirm.hidden && !document.hidden && !media.paused) {
          prepare();
        }
      };
      const progress = () => {
        handoff(media.currentTime);
        if (stage !== 'reading') return;
        updateReadingClock(media);
      };
      media.preload = 'auto';
      if (film) {
        media.playsInline = true;
        media.poster = one('.er-scene img').src;
        if (media.requestVideoFrameCallback) {
          const checkFrame = (_now, frame) => {
            handoffFrame = null;
            if (readingMedia !== media || stage !== 'reading') return;
            handoff(frame.mediaTime);
            if (stage === 'reading') handoffFrame = media.requestVideoFrameCallback(checkFrame);
          };
          handoffFrame = media.requestVideoFrameCallback(checkFrame);
        }
      }
      media.setAttribute('aria-label',film ? '考官席实景' : '考官朗读本题');
      media.onloadedmetadata = () => {
        if (film && (stage === 'arming' || stage === 'answer') && media.currentTime < mediaForQuestion.speechEnd) media.currentTime = mediaForQuestion.speechEnd;
        progress();
      };
      media.ontimeupdate = progress;
      media.onplaying = () => {
        if (document.hidden || !confirm.hidden) { media.pause(); return; }
        if (stage === 'reading') {
          if (playbackButton()) playbackButton().textContent = '暂停读题';
          message();
        }
      };
      media.onpause = () => { if (playbackButton()) playbackButton().textContent = '播放读题'; };
      media.onended = () => {
        if (media !== readingMedia) return;
        if (!film) { prepare(); return; }
        if (stage === 'reading') prepare();
        if (stage === 'arming' || stage === 'answer') {
          seekFilm(media,mediaForQuestion.waitStart);
          playReading();
        }
      };
      media.onerror = () => {
        if (media !== readingMedia) return;
        stopReading();
        if (stage !== 'reading') return;
        offerReadingRecovery();
      };
      progress();
      if (stage === 'reading') clock.hidden = false;
      scene.append(media);
      media.src = src;
      playReading();
      if (film) prepareFilmSeeking(media,src);
    }
    function prepareSpeech() {
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!localSpeech && Recognition?.available && 'processLocally' in Recognition.prototype) {
        localSpeech = Promise.resolve().then(() => Recognition.available({langs:['zh-CN'],processLocally:true}))
          .then(result => result === 'available' ? Recognition : null).catch(()=>null);
      }
    }
    async function startSpeech(answer) {
      const Recognition = await localSpeech;
      if (!Recognition || current !== answer || stage !== 'answer' || !recorder) return;
      try {
        const engine = new Recognition();
        engine.processLocally = true;
        if (engine.processLocally !== true) return;
        engine.lang = 'zh-CN'; engine.continuous = true; engine.interimResults = true;
        speech = engine;
        const spokenFinish = mode === 'practice';
        let hint, failed = false;
        const started = performance.now();
        // Engines may end a continuous session during a long pause. Keep all earlier
        // segments and replace only the current session's revisable interim results.
        const previous = answer.evidence.events.slice();
        let segments = [];
        engine.onstart = () => {
          if (!spokenFinish || speech !== engine || stage !== 'answer') return;
          hint = el('p','er-method-note','说「考生答题完毕」也可以结束本题。');
          content.querySelector('.er-answer')?.append(hint);
        };
        engine.onresult = event => {
          if (current !== answer || speech !== engine) return;
          const observedAt = Math.max(0, Math.round(performance.now() - answer.recordingStart));
          const results = Array.from(event.results);
          segments = results.map((result, i) => {
            const text = result[0].transcript, final = result.isFinal;
            if (segments[i]?.text === text && segments[i].final === final) return segments[i];
            return {kind:'transcript', atMs:observedAt, text, final};
          });
          const events = [...previous,...segments];
          answer.evidence.events = events;
          answer.transcript = events.map(item => item.text).join('');
          answer.evidence.transcriptStatus = events.length
            ? (events.every(item => item.final) ? 'local' : 'partial') : 'unavailable';
          if (spokenFinish && stage === 'answer' && segments.length && segments.every(item => item.final)
              && /考生答题完毕[。！？，、.!?…]*$/u.test(answer.transcript.replace(/\s/g,''))) {
            finishAnswer();
          }
        };
        engine.onend = () => {
          hint?.remove();
          if (speech !== engine) return;
          speech = null;
          speechEnd?.();
          speechEnd = null;
          if (!failed && stage === 'answer' && current === answer && performance.now() - started > 1200) {
            startSpeech(answer);
          }
        };
        engine.onerror = event => { failed = event.error !== 'no-speech'; };
        engine.start();
      } catch { cancelSpeech(); }
    }
    function finishSpeech() {
      if (!speech) return Promise.resolve();
      return new Promise(resolve => {
        const timeout = setTimeout(cancelSpeech, 600);
        speechEnd = () => { clearTimeout(timeout); resolve(); };
        try { speech.stop(); } catch { cancelSpeech(); }
      });
    }
    function updateAnswerMethod() {
      if (stage !== 'answer' || !current) return;
      let label = '文字作答', recording = false;
      if (current.input === 'audio') {
        const tracks = stream?.getAudioTracks() || [];
        const available = tracks.some(track => track.readyState === 'live' && track.enabled && !track.muted);
        recording = recorder?.state === 'recording' && available && !current.interrupted;
        if (recording) label = '正在录音';
        else if (current.interrupted || recorder?.state === 'inactive') label = '录音已中断';
        else if (recorder?.state === 'paused') label = '录音已暂停';
        else label = '麦克风暂无输入';
      }
      if (answerMethod.textContent === label) return;
      const starting = !answerMethod.textContent;
      answerMethod.dataset.recording = String(recording);
      answerMethod.textContent = label;
      announcement.textContent = (starting ? stageLabel.textContent + '，' : '') + label + '。';
    }
    function capture(answer) {
      if (!stream?.getAudioTracks().some(track=>track.readyState==='live')) return false;
      try {
        const instance = new MediaRecorder(stream), chunks = [];
        const run = session;
        const tracks = stream.getAudioTracks();
        let started = false;
        captureHadGap = false;
        function syncCapture(event) {
          if (current !== answer || recorder !== instance) return;
          if (stage === 'answer' && ['mute','ended','pause'].includes(event?.type)) captureHadGap = true;
          if (stage === 'arming' && started && instance.state === 'recording' &&
              tracks.some(track => track.readyState === 'live' && track.enabled && !track.muted)) {
            showAnswer();
          } else updateAnswerMethod();
        }
        recorder = instance;
        instance.onstart = () => { started = true; syncCapture(); };
        instance.onpause = instance.onresume = syncCapture;
        stopRecording = new Promise(resolve => {
          instance.ondataavailable = event => {if (event.data.size) chunks.push(event.data);};
          instance.onstop = () => {
            for (const track of tracks) {
              for (const event of ['mute','unmute','ended']) track.removeEventListener(event,syncCapture);
            }
            const mime = instance.mimeType || chunks[0]?.type || '';
            resolve(chunks.length ? new Blob(chunks,{type:mime}) : null);
            if (session !== run || current !== answer || recorder !== instance) return;
            if (stage === 'arming') useTextAnswer('录音未能启动，请用文字完成作答。');
            else if (stage === 'answer') {
              answer.interrupted = true;
              finishAnswer();
            }
          };
          instance.onerror = () => {
            if (recorder !== instance || current !== answer) return;
            if (stage === 'arming') { useTextAnswer('录音未能启动，请用文字完成作答。'); return; }
            answer.interrupted = true;
            if (current === answer) updateAnswerMethod();
            if (instance.state !== 'inactive') {
              try { instance.stop(); } catch {}
            }
          };
        });
        for (const track of tracks) {
          track.enabled = true;
          for (const event of ['mute','unmute','ended']) track.addEventListener(event,syncCapture);
        }
        answer.evidence = window.createRecordingEvidence();
        answer.recordingStart = performance.now();
        instance.start(300);
        return true;
      } catch {
        recorder = null; stopRecording = null;
        stopTracks(); return false;
      }
    }
    function startAnswer() {
      const continuous = mode === 'practice';
      if (stage !== 'prepare' && !(continuous && (stage === 'entering' || stage === 'reading'))) return;
      current = {
        questionId:questions[index].id, transcript:'', audio:null, duration:0, input,
        ...(retryTarget ? {retryTarget} : {}),
        evidence:null
      };
      if (input === 'text') { showAnswer(); return; }
      clearInterval(interval);
      state('arming');
      stageLabel.textContent = requesting ? '等待麦克风权限' : '正在开启录音';
      actions.replaceChildren(makeButton('answer-text','改用文字作答','er-link'));
      if (requesting) message('允许使用麦克风后，将自动录音并开始计时。');
      armRecorder();
    }
    function armRecorder() {
      if (stage !== 'arming' || requesting || recorder || !confirm.hidden || document.hidden) return;
      if (input === 'text' || !capture(current)) useTextAnswer('麦克风暂时不可用，请用文字完成作答。');
      else {
        stageLabel.textContent = '正在开启录音';
        message();
      }
    }
    function cancelArmingCapture() {
      if (stage !== 'arming' || !recorder) return;
      const pending = recorder;
      recorder = null;
      stopRecording = null;
      if (pending.state !== 'inactive') pending.stop();
      stream?.getAudioTracks().forEach(track => {track.enabled=false;});
    }
    function useTextAnswer(note = '') {
      if (stage !== 'arming') return;
      ++micToken;
      requesting = false;
      cancelArmingCapture();
      stopTracks();
      input = current.input = 'text';
      delete current.recordingStart;
      showAnswer();
      message(note);
    }
    function showAnswer() {
      const answer = current, question = questions[index];
      const continuous = mode === 'practice', film = immersive();
      const keepPaper = film && paperToggle && !paperToggle.paper.hidden;
      answer.started = performance.now();
      setPanel('answer', input === 'text' ? '请思考并输入答案' : continuous ? '请思考和答题' : '请作答');
      host.dataset.input = input;
      updateAnswerMethod();
      const panel = el('section','er-answer');
      const paper = paperFor(question,index,questions.length);
      if (retryReminder) paper.prepend(retryReminder);
      if (film) {
        filmPaper(paper,keepPaper);
        panel.append(paper);
      } else {
        paper.hidden = !continuous;
        paper.id = 'er-current-paper';
        const toggle = makeButton('paper',paper.hidden ? '查看题纸' : '收起题纸','er-link er-paper-switch');
        toggle.setAttribute('aria-expanded',String(!paper.hidden));
        toggle.setAttribute('aria-controls',paper.id);
        paperToggle = {toggle,paper};
        if (continuous) panel.append(paper,toggle);
        else if (input === 'text') panel.append(el('h2','er-title','写下你的回答'));
      }
      if (input==='text') {
        answer.evidence = {version:1, quietStatus:'unavailable', transcriptStatus:'typed', durationMs:0, events:[]};
        const field = el('textarea','er-text-answer');
        field.setAttribute('aria-label','完整作答');field.placeholder='在这里写下完整回答…';
        field.addEventListener('input',()=>{answer.transcript = field.value;});
        panel.append(field);
      } else {
        host.classList.add('er-reading-up');
        startSpeech(answer);
      }
      if (!continuous) panel.append(paperToggle.toggle,paper);
      content.append(panel);
      if (input==='text' && !film) one('.er-text-answer').focus({preventScroll:true});
      primary('finish', index+1<questions.length?'回答完毕，进入下一题':'回答完毕');
      tick(continuous ? PRACTICE_SECONDS : ANSWER_SECONDS,()=>finishAnswer(true),answer.started);
    }
    async function finishAnswer(timedOut=false) {
      if (stage !== 'answer') return;
      const answer = current;
      if (answer.input === 'text' && !answer.transcript.trim() && !timedOut) {
        message('先写下你的回答，再结束本题。');return;
      }
      const run = session;
      clearInterval(interval);
      state('saving');
      confirm.hidden = true;
      layout.inert = false;
      clock.hidden = true;
      stageLabel.textContent = '保存作答';
      host.classList.remove('er-paper-open');
      paperToggle = null;
      actions.replaceChildren();
      const saving = primary('finish','正在保存…');
      saving.disabled = true;
      if (readingMedia) readingMedia.pause();
      answer.evidence.durationMs = Math.max(0, Math.round(performance.now() - (answer.recordingStart ?? answer.started)));
      answer.duration = Math.max(1, Math.ceil(answer.evidence.durationMs / 1000));
      if (answer.input === 'audio') {
        const pending = stopRecording;
        const complete = !captureHadGap && !document.hidden && recorder?.state === 'recording' &&
          stream?.getAudioTracks().some(track => track.readyState === 'live' && track.enabled && !track.muted);
        if (recorder && recorder.state !== 'inactive') recorder.stop();
        const [, audio] = await Promise.all([finishSpeech(), pending]);
        if (run !== session) return;
        answer.audio = audio;
        answer.evidence.captureComplete = Boolean(complete && audio?.size && !answer.interrupted);
        cancelSpeech();
        recorder = null;
        stopRecording = null;
        stream?.getAudioTracks().forEach(track => {track.enabled=false;});
        if (index + 1 >= questions.length) stopTracks();
        await window.measureAnswerEvidence(answer);
        if (run !== session) return;
        for (const event of answer.evidence.events) {
          if (event.kind === 'transcript') event.atMs = Math.min(event.atMs, answer.evidence.durationMs);
        }
        const timeOf = item => item.atMs ?? item.startMs;
        answer.evidence.events.sort((a,b) => timeOf(a) - timeOf(b));
      }
      delete answer.started;
      delete answer.recordingStart;
      answers.push(answer);
      current = null;
      index++;
      if (index < questions.length) { stopReading(); reveal(); return; }
      releaseMedia();
      await deliver();
    }
    async function deliver() {
      const run = session;
      state('saving');
      message();
      const button = actions.querySelector('button');
      button.disabled = true;
      button.textContent = '正在保存…';
      try {
        await onFinish(answers);
        if (run === session) close();
      } catch {
        if (run !== session) return;
        state('save-error');
        stageLabel.textContent = '作答已结束';
        message('本次作答还在这里，请重试保存。');
        button.dataset.act = 'retry-save';
        button.textContent = '重试保存';
        button.disabled = false;
        button.focus({preventScroll:true});
      }
    }
    function requestExit() {
      if (stage === 'closed' || stage === 'saving') return;
      if (stage === 'seat') { close(); onExit?.(); return; }
      cancelArmingCapture();
      if (readingMedia && confirm.hidden && !readingMedia.paused) {
        resumeReading = true;
        readingMedia.pause();
      }
      confirm.hidden=false;layout.inert=true;one('[data-act="stay"]').focus({preventScroll:true});
    }
    function stay() {
      confirm.hidden=true;layout.inert=false;content.focus({preventScroll:true});
      finishEntry();
      armRecorder();
      if (resumeReading && !document.hidden) {
        resumeReading = false;
        playReading();
      }
    }
    host.addEventListener('click', event=>{
      const openMenu = one('.er-more[open]');
      if (openMenu && !openMenu.contains(event.target)) openMenu.open = false;
      const action=event.target.closest('button[data-act]')?.dataset.act;
      switch(action){
        case 'quit': close();onExit?.();break;
        case 'stay': stay();break;
        case 'exit': requestExit();break;
        case 'voice': case 'type':
          if (stage==='reading' && immersive()) {
            ++micToken; requesting = false; stopTracks();
            input = action==='voice'?'audio':'text';
            if(input==='audio') requestFilmMicrophone();
            updateFilmMethod();
            const more = one('.er-more');
            more.open = false;
            more.querySelector('summary').focus({preventScroll:true});
            message(input === 'text' ? '读题结束后，可输入作答。' : '');
            break;
          }
          if(stage!=='seat')return;
          ++micToken;requesting=false;input=action==='voice'?'audio':'text';message();updateMethod();break;
        case 'sit': sit();break;
        case 'reading-play':
          if (readingMedia?.paused) playReading();
          else readingMedia?.pause();
          break;
        case 'retry-reading':
          if (stage === 'reading' && !readingMedia) {
            const retry = one('[data-act="retry-reading"]');
            retry.dataset.act = 'reading-play';
            retry.textContent = '播放读题';
            if (paperToggle && !paperToggle.paper.hidden) paperToggle.toggle.click();
            message();
            startReading(mediaForQuestion.film || mediaForQuestion.audio, !!mediaForQuestion.film);
          }
          break;
        case 'skip-reading': if (stage === 'reading') prepare(true);break;
        case 'answer': startAnswer();break;
        case 'answer-text': useTextAnswer();break;
        case 'finish': finishAnswer();break;
        case 'retry-save': if (stage === 'save-error') deliver(); break;
        case 'paper':
          if(!paperToggle)return;
          const {paper,toggle}=paperToggle;
          paper.hidden=!paper.hidden;
          toggle.textContent=paper.hidden?(immersive()?'题纸':'查看题纸'):'收起题纸';
          toggle.setAttribute('aria-expanded',String(!paper.hidden));
          if (immersive()) host.classList.toggle('er-paper-open',!paper.hidden);
          if (retryReminder && immersive() && stage === 'reading') {
            (paper.hidden ? one('.er-footer') : paper).prepend(retryReminder);
          }
          host.classList.toggle('er-reading-up',paper.hidden&&input==='audio');
          if(!paper.hidden && !immersive())paper.scrollIntoView({block:'nearest',behavior:'instant'});
          break;
      }
    });
    document.addEventListener('keydown',event=>{
      if(host.hidden)return;
      if(event.key==='Escape') {
        event.preventDefault();event.stopImmediatePropagation();
        if(!confirm.hidden) {stay();return;}
        const menu = one('.er-more[open]');
        if (menu) {
          menu.open = false;
          menu.querySelector('summary').focus({preventScroll:true});
        } else if (immersive() && paperToggle && !paperToggle.paper.hidden) {
          paperToggle.toggle.click();
          paperToggle.toggle.focus({preventScroll:true});
        } else requestExit();
      }
      if(event.key==='Tab'){
        const scope=confirm.hidden?layout:confirm;
        const nodes=[...scope.querySelectorAll('button:not(:disabled), textarea, audio[controls], summary')].filter(node=>node.getClientRects().length);
        const first=nodes[0],last=nodes[nodes.length-1];
        if(nodes.length && ((event.shiftKey&&document.activeElement===first)||(!event.shiftKey&&document.activeElement===last))) {
          event.preventDefault();(event.shiftKey?last:first).focus();
        }
      }
    },true);
    window.addEventListener('pagehide',close);
    document.addEventListener('visibilitychange',() => {
      if (document.hidden) {
        if (stage === 'answer' && current?.input === 'audio') captureHadGap = true;
        cancelArmingCapture();
        if (readingMedia && !readingMedia.paused) {
          resumeReading = true;
          readingMedia.pause();
        }
      } else {
        finishEntry();
        armRecorder();
        if (resumeReading && confirm.hidden) {
          resumeReading = false;
          playReading();
        }
      }
    });
    return {open,close};
  };
})();
