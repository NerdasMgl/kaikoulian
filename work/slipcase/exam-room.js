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

  window.createExamRoom = function createExamRoom({host, onExit, onFinish, onReveal, onCheckpoint}) {
    host.setAttribute('role','dialog');
    host.setAttribute('aria-modal','true');
    host.setAttribute('aria-label','模拟考场');
    host.innerHTML = `
      <div class="er-layout">
        <header class="er-bar"><button type="button" data-act="exit" class="er-exit" aria-label="退出考场"><i aria-hidden="true"></i><span>退出考场</span></button><span class="er-mode"></span></header>
        <div class="er-scene" role="group"><img alt="" draggable="false"><img class="er-room-overview" alt="" draggable="false"><div class="er-scene-edge"></div></div>
        <div class="er-sheet">
          <div class="er-strip"><span class="er-stage-label"></span><span class="er-timing"><span class="er-read-duration" hidden></span><span class="er-answer-method" hidden></span><span class="er-time-label" hidden></span><time class="er-clock"></time><span class="er-recorded-duration" hidden></span></span></div>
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
    const recordedDuration=one('.er-recorded-duration');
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
    let prepRemaining = 0, prepStarted = null;
    let failedCapture = false, exitAfterSave = false, savedPrefix = 0;
    let pendingCheckpoint = null;
    let seatTimer = 0, entryTimer = 0, captureTimer = 0;
    let wakeLock = null, askingForWakeLock = false, awake = false;

    const canRecord = () => Boolean(window.practiceRecorder || (navigator.mediaDevices?.getUserMedia && window.MediaRecorder));
    async function acquireMicrophone() {
      if (window.practiceRecorder) { await window.practiceRecorder.authorize(); return null; }
      const acquired = await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if (!acquired.getAudioTracks().some(track=>track.readyState==='live')) {
        acquired.getTracks().forEach(track=>track.stop());
        throw new Error('没有找到可用的麦克风。');
      }
      acquired.getAudioTracks().forEach(track=>{track.enabled=false;});
      return acquired;
    }
    function microphoneHelp(error) {
      const reasons = {
        NotAllowedError:'麦克风权限未开启。请在浏览器或系统设置中允许录音，再回来重试。',
        NotFoundError:'没有找到麦克风。请接好麦克风后重试，或改用文字作答。',
        NotReadableError:'麦克风暂时无法读取。请结束其他录音后重试。'
      };
      message(reasons[error?.name] || (error?.message && /[一-龥]/.test(error.message) ? error.message : '麦克风未开启，请检查权限后重试。'));
      if (window.kaikoulianIOS?.openSettings) alert.append(makeButton('mic-settings','打开设置','er-link'));
    }
    function immersive() { return host.classList.contains('er-interview-film'); }
    function updateScreenAwake() {
      const active=!document.hidden && ['reading','prepare','ready','arming','answer','saving'].includes(stage);
      if (active!==awake) {
        awake=active;
        window.kaikoulianIOS?.keepExamAwake?.(active);
      }
      if (!active) {
        if (wakeLock) {wakeLock.release().catch(()=>{});wakeLock=null;}
        return;
      }
      if (window.kaikoulianIOS?.keepExamAwake || !navigator.wakeLock || askingForWakeLock || wakeLock) return;
      askingForWakeLock=true;
      navigator.wakeLock.request('screen').then(lock=>{
        if (!awake) {lock.release().catch(()=>{});return;}
        wakeLock=lock;
        lock.addEventListener('release',()=>{if (wakeLock===lock) wakeLock=null;},{once:true});
      }).catch(()=>{}).finally(()=>{askingForWakeLock=false;});
    }
    function fitTextKeyboard() {
      if (stage!=='answer' || current?.input!=='text' || !window.visualViewport) {
        host.style.removeProperty('--er-obscured-bottom');
        return;
      }
      const frame=host.getBoundingClientRect();
      const viewport=window.visualViewport;
      const covered=frame.bottom-viewport.offsetTop-viewport.height;
      const scale=frame.height/host.clientHeight || 1;
      host.style.setProperty('--er-obscured-bottom',Math.max(0,Math.round(covered/scale))+'px');
    }
    window.visualViewport?.addEventListener('resize',fitTextKeyboard);
    window.visualViewport?.addEventListener('scroll',fitTextKeyboard);
    function state(next) {
      stage = next;
      host.dataset.state = next;
      fitTextKeyboard();
      updateScreenAwake();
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
      recordedDuration.hidden = !(answering && current?.input==='audio');
      const landscape = immersive() && next==='reading';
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
      if (!media) return;
      if (handoffFrame !== null) media.cancelVideoFrameCallback(handoffFrame);
      handoffFrame = null;
      media.onended = media.onerror = media.onplaying = media.onpause = null;
      media.ontimeupdate = media.onloadedmetadata = null;
      media.pause();
      media.removeAttribute('src');
      media.load();
      media.remove();
    }
    function close() {
      session++;
      micToken++;
      requesting = false;
      failedCapture=false; exitAfterSave=false; pendingCheckpoint=null; savedPrefix=0; prepStarted=null;
      clearInterval(interval);
      clearTimeout(captureTimer);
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
      const completed = config.completedAnswers || [];
      if (mode==='mock' && completed.length<questions.length &&
          completed.every((item,i)=>item.questionId===questions[i].id)) answers=completed.slice();
      savedPrefix=answers.length;
      index=answers.length;
      const target = config.retryTarget;
      if (mode === 'practice' && questions.length === 1 && target?.questionId === questions[0].id &&
          typeof target.advice === 'string' && target.advice.trim()) {
        retryTarget = {...target};
        retryReminder = el('aside','er-retry-focus');
        retryReminder.setAttribute('aria-label','本遍练习重点');
        retryReminder.append(el('strong','','这一遍练什么'),document.createTextNode(retryTarget.advice));
      }
      input = canRecord() ? 'audio' : 'text';
      one('.er-mode').textContent = mode === 'mock' ? '整套模考' : '单题练习';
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
        reveal();
      } else seat();
    }
    function seat() {
      setPanel('seat','入场前');
      const title = el('h2','er-title','准备入场');
      const guide = mode === 'mock'
        ? (index ? '从第 '+(index+1)+' 题继续。' : '共 '+questions.length+' 题。')+'每题答完即保存。'
        : mediaForQuestion.audio
          ? '先听考官读题，准备好后点「开始录音」。'
          : '先看题纸，准备好后点开始作答。';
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
        const choice=one('[data-act="'+action+'"]');
        choice.setAttribute('aria-pressed',String(input===value));
        choice.disabled=action==='voice' && !canRecord();
      }
      const note = one('.er-method-note');
      note.textContent = input === 'audio'
        ? (mode === 'practice' ? '读题时不录音，准备好后由你开启麦克风。' : '先确认麦克风权限。每题审题结束后自动开始录音。')
        : canRecord() ? '用键盘写下你的完整回答。' : '当前浏览器无法录音，可以用文字作答。';
      const sit = one('[data-act="sit"]');
      sit.disabled = requesting;
      sit.textContent = requesting ? '等待麦克风权限…' : '进入考场';
    }
    async function sit() {
      if (stage !== 'seat' || requesting) return;
      if (mode === 'mock' && input === 'audio') {
        if (!canRecord()) {
          message('此浏览器无法录音，请选择文字作答。');
          return;
        }
        requesting = true; updateMethod(); message();
        const token = ++micToken;
        try {
          const acquired = await acquireMicrophone();
          if (token !== micToken || stage !== 'seat') {
            acquired?.getTracks().forEach(track => track.stop());
            return;
          }
          stream = acquired;
          if (stream) prepareSpeech();
        } catch (error) {
          if (token === micToken && stage === 'seat') {
            requesting = false; updateMethod();
            microphoneHelp(error);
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
    function updateFilmMethod() {
      const method = one('.er-film-method');
      if (!method) return;
      const voice = input === 'audio';
      method.dataset.act = voice ? 'type' : 'voice';
      method.textContent = voice ? '文字作答' : '录音作答';
      method.disabled = !voice && !canRecord();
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
      if (!Number.isFinite(elapsed)) return;
      const total = media instanceof HTMLVideoElement && Number.isFinite(mediaForQuestion.speechEnd) ? Math.ceil(mediaForQuestion.speechEnd)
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
        if (phase==='answer' && current?.input==='audio') {
          recordedDuration.textContent='已录 '+mmss(Math.max(0,Math.floor((performance.now()-current.recordingStart)/1000)));
        }
        if (phase==='prepare' && left<=5 && left>0) {
          const text=left+' 秒后'+(input==='audio' ? '自动开录' : '开始作答');
          if (stageLabel.textContent!==text) {stageLabel.textContent=text; announcement.textContent=text;}
        }
        if (!left) { clearInterval(interval); expire(); }
      };
      interval = setInterval(update, 250);
      update();
    }
    function reveal() {
      const question = questions[index];
      onReveal?.(question);
      const film = mode === 'practice' && mediaForQuestion.film;
      if (film || mediaForQuestion.audio) {
        setPanel('reading','考官读题 · 尚未录音');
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
          menu.append(makeButton('type','文字作答','er-film-method'));
          actions.append(makeButton('skip-reading','跳过读题','er-skip'));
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
    function pausePreparation() {
      if (prepStarted===null) return;
      prepRemaining=Math.max(0,prepRemaining-(performance.now()-prepStarted));
      prepStarted=null;
      clearInterval(interval);
    }
    function timedPreparation() {
      if (!['prepare','ready'].includes(stage) || prepStarted!==null || !confirm.hidden || document.hidden) return;
      prepStarted=performance.now();
      tick(prepRemaining/1000,()=>{
        if (stage==='prepare') {startAnswer();return;}
        pausePreparation();
        setPanel('expired','本题时间已到');
        content.append(paperFor(questions[index],index,questions.length));
        message('还没有开始作答。可以重新计时，再练这道题。');
        primary('restart-prep','再练这道题');
      },prepStarted);
    }
    function prepare() {
      stopReading();
      host.classList.remove('er-interview-film');
      const mock=mode==='mock';
      setPanel(mock ? 'prepare' : 'ready',mock ? '审题中 · 尚未录音' : '轮到你了');
      const note=mock
        ? (input==='audio' ? '审题结束后自动录音，也可以提前开始。' : '审题结束后开始文字作答。')
        : (input==='audio' ? '尚未录音。想好后点「开始录音」。' : '准备好后，开始输入你的回答。');
      content.append(el('p','er-turn-note',note),paperFor(questions[index],index,questions.length));
      primary('answer',input==='audio' ? '开始录音' : '开始文字作答');
      if (input==='audio') actions.append(makeButton('choose-text','文字作答','er-link'));
      prepRemaining=(mock ? READ_SECONDS : PRACTICE_SECONDS)*1000;
      prepStarted=null;
      timedPreparation();
    }
    function playReading() {
      const media = readingMedia;
      if (!media?.src || document.hidden || !confirm.hidden) return;
      media.play().catch(error => {
        if (media !== readingMedia || error.name === 'AbortError' || media.error) return;
        if (stage === 'reading') message('点「播放读题」即可听题。');
      });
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
      if (skip) { skip.textContent = '看题纸继续'; actions.append(skip); }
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
        if (film && mediaForQuestion.completeReadingFilm && Number.isFinite(media.duration)) {
          mediaForQuestion = {...mediaForQuestion,speechEnd:media.duration};
        }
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
        if (stage==='reading') prepare();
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
        const available = window.practiceRecorder || tracks.some(track => track.readyState === 'live' && track.enabled && !track.muted);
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
      answer.transcript='';
      answer.interrupted=false;
      if (window.practiceRecorder) {
        const take=window.practiceRecorder.create(()=>{
          if (current===answer && stage==='answer') { answer.interrupted=true; finishAnswer(); }
        });
        let settle;
        stopRecording=new Promise(resolve=>{settle=resolve;});
        const instance={get state(){return take.state;},stop(){take.stop().then(settle,()=>settle(null));}};
        recorder=instance;
        captureHadGap=false;
        answer.evidence=window.createRecordingEvidence();
        take.ready.then(()=>{
          if (current===answer && recorder===instance && stage==='arming' && take.state==='recording') {
            answer.recordingStart=performance.now();
            showAnswer();
          }
        }).catch(error=>{
          settle(null);
          if (current!==answer || recorder!==instance || stage!=='arming') return;
          recorder=null; stopRecording=null;
          retryRecording(error);
        });
        return true;
      }
      if (!stream?.getAudioTracks().some(track=>track.readyState==='live')) return false;
      try {
        const instance = new MediaRecorder(stream), chunks = [];
        const run = session;
        const tracks = stream.getAudioTracks();
        let started = false, muteTimer = 0;
        captureHadGap = false;
        function syncCapture(event) {
          if (current !== answer || recorder !== instance) return;
          if (stage === 'answer' && ['mute','ended','pause'].includes(event?.type)) captureHadGap = true;
          if (event?.type==='unmute') clearTimeout(muteTimer);
          if (stage==='answer' && event?.type==='mute') {
            clearTimeout(muteTimer);
            muteTimer=setTimeout(()=>{
              if (current===answer && recorder===instance && stage==='answer' &&
                  !tracks.some(track=>track.readyState==='live' && track.enabled && !track.muted)) {
                answer.interrupted=true;
                finishAnswer();
              }
            },1800);
          }
          if (stage === 'arming' && started && instance.state === 'recording' &&
              tracks.some(track => track.readyState === 'live' && track.enabled && !track.muted)) {
            answer.recordingStart=performance.now();
            showAnswer();
          } else if (stage==='answer' && event?.type==='ended') {
            answer.interrupted=true;
            finishAnswer();
          } else updateAnswerMethod();
        }
        recorder = instance;
        instance.onstart = () => { started = true; syncCapture(); };
        instance.onpause = instance.onresume = syncCapture;
        stopRecording = new Promise(resolve => {
          instance.ondataavailable = event => {if (event.data.size) chunks.push(event.data);};
          instance.onstop = () => {
            clearTimeout(muteTimer);
            for (const track of tracks) {
              for (const event of ['mute','unmute','ended']) track.removeEventListener(event,syncCapture);
            }
            const mime = instance.mimeType || chunks[0]?.type || '';
            resolve(chunks.length ? new Blob(chunks,{type:mime}) : null);
            if (session !== run || current !== answer || recorder !== instance) return;
            if (stage === 'arming') retryRecording(new Error('麦克风未能启动，请重新录音。'));
            else if (stage === 'answer') {
              answer.interrupted = true;
              finishAnswer();
            }
          };
          instance.onerror = () => {
            if (recorder !== instance || current !== answer) return;
            if (stage === 'arming') { retryRecording(new Error('麦克风未能启动，请重新录音。')); return; }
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
      if (!['prepare','ready'].includes(stage) || !confirm.hidden || document.hidden) return;
      pausePreparation();
      current = {
        questionId:questions[index].id, transcript:'', audio:null, duration:0, input,
        ...(retryTarget ? {retryTarget} : {}), evidence:null
      };
      if (input==='text') {showAnswer();return;}
      setPanel('arming','正在开启麦克风');
      content.append(paperFor(questions[index],index,questions.length));
      actions.append(makeButton('answer-text','改用文字作答','er-link'));
      authorizeCapture();
    }
    async function authorizeCapture() {
      if (stage!=='arming' || requesting || recorder || !current) return;
      const token=++micToken;
      requesting=true;
      failedCapture=false;
      const needsStream=!stream?.getAudioTracks().some(track=>track.readyState==='live');
      stageLabel.textContent='正在开启麦克风';
      message('麦克风就绪后开始录音。');
      try {
        if (needsStream) {
          const acquired=await acquireMicrophone();
          if (token!==micToken || stage!=='arming') {acquired?.getTracks().forEach(t=>t.stop()); return;}
          stream=acquired;
          if (stream) prepareSpeech();
        }
        requesting=false;
        armRecorder();
      } catch(error) {
        if (token===micToken && stage==='arming') {requesting=false;retryRecording(error);}
      }
    }
    function armRecorder() {
      if (stage!=='arming' || requesting || recorder || failedCapture || !confirm.hidden || document.hidden) return;
      try {
        if (!capture(current)) throw new Error('麦克风暂时不可用，请重试。');
      } catch (error) {retryRecording(error);return;}
      clearTimeout(captureTimer);
      captureTimer=setTimeout(()=>{
        if (stage==='arming' && recorder) retryRecording(new Error('麦克风没有启动，请检查设备后重试。'));
      },8000);
      stageLabel.textContent='正在开启录音';
      message();
    }
    function cancelArmingCapture() {
      clearTimeout(captureTimer);
      if (stage !== 'arming' || !recorder) return;
      const pending = recorder;
      recorder = null;
      stopRecording = null;
      if (pending.state !== 'inactive') {try {pending.stop();} catch {}}
      stream?.getAudioTracks().forEach(track => {track.enabled=false;});
    }
    function retryRecording(error) {
      cancelArmingCapture();
      stopTracks();
      failedCapture=true;
      setPanel('arming','尚未录音');
      content.append(paperFor(questions[index],index,questions.length));
      actions.append(makeButton('retry-audio','重新录音','er-primary'),makeButton('answer-text','改用文字作答','er-link'));
      microphoneHelp(error);
    }
    function useTextAnswer(note = '') {
      if (stage !== 'arming') return;
      ++micToken;
      requesting = false;
      cancelArmingCapture();
      stopTracks();
      input = current.input = 'text';
      current.transcript='';
      current.interrupted=false;
      delete current.recordingStart;
      showAnswer();
      message(note);
    }
    function showAnswer() {
      const answer = current, question = questions[index];
      clearTimeout(captureTimer);
      const continuous = mode === 'practice';
      answer.started = performance.now();
      setPanel('answer',input==='text' ? '文字作答中' : '请开始作答');
      host.dataset.input = input;
      updateAnswerMethod();
      const panel = el('section','er-answer');
      const paper = paperFor(question,index,questions.length);
      if (retryReminder) paper.prepend(retryReminder);
      paper.id = 'er-current-paper';
      const toggle = makeButton('paper','收起题纸','er-link er-paper-switch');
      toggle.setAttribute('aria-expanded','true');
      toggle.setAttribute('aria-controls',paper.id);
      paperToggle = {toggle,paper};
      if (continuous) panel.append(paper,toggle);
      else if (input === 'text') panel.append(el('h2','er-title','写下你的回答'));
      if (input==='text') {
        answer.evidence = {version:1, quietStatus:'unavailable', transcriptStatus:'typed', durationMs:0, events:[]};
        const field = el('textarea','er-text-answer');
        field.setAttribute('aria-label','完整作答');field.placeholder='在这里写下完整回答…';
        field.addEventListener('input',()=>{answer.transcript = field.value;});
        panel.append(field);
      } else {
        host.classList.add('er-reading-up');
        if (!window.practiceRecorder) startSpeech(answer);
      }
      if (!continuous) panel.append(paperToggle.toggle,paper);
      content.append(panel);
      if (input==='text') one('.er-text-answer').focus({preventScroll:true});
      primary('finish',index+1<questions.length?'保存本题，进入下一题':'完成作答');
      tick(continuous ? prepRemaining/1000 : ANSWER_SECONDS,()=>finishAnswer(true),answer.started);
    }
    async function finishAnswer(timedOut=false) {
      if (stage !== 'answer') return;
      const answer = current;
      if (answer.input === 'text' && !answer.transcript.trim()) {
        if (timedOut) {
          setPanel('expired','本题时间已到');
          content.append(paperFor(questions[index],index,questions.length));
          message('本题还没有填写回答，可以重新计时。');
          primary('restart-prep','重新作答');
        } else message('先写下你的回答，再结束本题。');
        return;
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
          (window.practiceRecorder || stream?.getAudioTracks().some(track => track.readyState === 'live' && track.enabled && !track.muted));
        if (recorder && recorder.state !== 'inactive') recorder.stop();
        const [, audio] = await Promise.all([finishSpeech(), pending]);
        if (run !== session) return;
        answer.audio = audio;
        answer.evidence.captureComplete = Boolean(complete && audio?.size && !answer.interrupted);
        cancelSpeech();
        recorder = null;
        stopRecording = null;
        if (!audio?.size) {
          retryRecording(new Error('没有保存到声音，请重新录一次。'));
          return;
        }
        stream?.getAudioTracks().forEach(track => {track.enabled=false;});
        if (index + 1 >= questions.length) stopTracks();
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
      if (index+1<questions.length) {
        pendingCheckpoint=async () => {
          await onCheckpoint?.(answers.slice(),{total:questions.length});
          if (run!==session) return;
          savedPrefix=answers.length;
          index++;
          pendingCheckpoint=null;
          if (exitAfterSave) {close();onExit?.();return;}
          if (answer.interrupted || document.hidden) {
            setPanel('checkpoint','本题已保存');
            message(answer.interrupted ? '录音已中断，已保存中断前的部分。' : '准备好后可以继续。');
            primary('next-question','继续下一题');
            actions.append(makeButton('leave-checkpoint','稍后继续','er-link'));
          } else reveal();
        };
      }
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
        if (pendingCheckpoint) {await pendingCheckpoint();return;}
        releaseMedia();
        await onFinish(answers);
        if (run === session) close();
      } catch (error) {
        if (run !== session) return;
        state('save-error');
        stageLabel.textContent = '尚未保存';
        message(error?.name==='QuotaExceededError'
          ? '本机空间不足。请腾出空间后重试保存，暂时保持此页打开。'
          : '本次作答还在这里，请重试保存。');
        button.dataset.act = 'retry-save';
        button.textContent = '重试保存';
        button.disabled = false;
        button.focus({preventScroll:true});
      }
    }
    function requestExit() {
      if (stage === 'closed' || stage === 'saving') return;
      if (stage === 'seat' || stage==='checkpoint') {close();onExit?.();return;}
      pausePreparation();
      const dialog=one('.er-dialog');
      dialog.querySelector('p').textContent=stage==='answer'
        ? (current.input==='audio' ? '当前仍在录音。你可以保留已经说过的部分。' : '你可以保留已经写下的回答。')
        : savedPrefix ? '已完成的 '+savedPrefix+' 题可以到记录里查看。' : '本题尚未保存。';
      dialog.querySelector('[data-act=save-exit]')?.remove();
      if (stage==='answer' && (current.input==='audio' || current.transcript.trim())) {
        dialog.insertBefore(makeButton('save-exit','保存已答部分并离开','er-link'),one('[data-act=quit]'));
      }
      one('[data-act=quit]').textContent=stage==='answer' || stage==='save-error' ? '放弃未保存部分并离开' : '退出考场';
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
      timedPreparation();
      armRecorder();
      if (resumeReading && !document.hidden) {
        resumeReading = false;
        playReading();
      }
    }
    host.addEventListener('click', async event=>{
      const openMenu = one('.er-more[open]');
      if (openMenu && !openMenu.contains(event.target)) openMenu.open = false;
      const action=event.target.closest('button[data-act]')?.dataset.act;
      switch(action){
        case 'quit': close();onExit?.();break;
        case 'save-exit':
          if (!confirm.hidden && stage==='answer') {
            exitAfterSave=true;
            if (current.input==='audio') current.interrupted=true;
            finishAnswer();
          }
          break;
        case 'next-question': if (stage==='checkpoint') reveal();break;
        case 'leave-checkpoint': if (stage==='checkpoint') {close();onExit?.();}break;
        case 'restart-prep': if (stage==='expired') prepare();break;
        case 'choose-text':
          if (stage==='ready' || stage==='prepare') {input='text'; startAnswer();}
          break;
        case 'stay': stay();break;
        case 'exit': requestExit();break;
        case 'voice': case 'type':
          if (stage==='reading' && immersive()) {
            ++micToken; requesting = false; stopTracks();
            input = action==='voice'?'audio':'text';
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
        case 'mic-settings': window.kaikoulianIOS?.openSettings(); break;
        case 'retry-audio':
          if (stage==='arming' && !recorder && !requesting) {
            current.interrupted=false;
            actions.replaceChildren(makeButton('answer-text','改用文字作答','er-link'));
            authorizeCapture();
          }
          break;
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
        case 'skip-reading': if (stage === 'reading') prepare();break;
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
      updateScreenAwake();
      if (document.hidden) {
        pausePreparation();
        if (stage==='answer' && current?.input==='audio') {
          captureHadGap=true;
          current.interrupted=true;
          finishAnswer();
        }
        cancelArmingCapture();
        if (readingMedia && !readingMedia.paused) {
          resumeReading = true;
          readingMedia.pause();
        }
      } else {
        finishEntry();
        timedPreparation();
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
