(() => {
  'use strict';

  const DATABASE = 'kaikoulian-candidate-practice';
  let opening;

  function database() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(DATABASE, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('sessions', {keyPath: 'id'});
          request.result.createObjectStore('seen');
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); opening = null; };
          resolve(db);
        };
      }).catch(error => { opening = null; throw error; });
    }
    return opening;
  }

  // Resolve only after commit, including when IndexedDB has to clone a recording.
  async function transaction(names, mode, run) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      let value;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error || new Error('本机记录未保存'));
      run(tx, result => { value = result; });
    });
  }

  // Keep excerpts verbatim. A match must describe an affirmative action in
  // one clause; disconnected words from two sentences are never combined.
  const generic = {
    verify: /(?:调研|调查|核实|核查|了解|查明)(?:一下|清楚|具体|实际)?(?:情况|原因|问题|事实|经过)|了解一下/,
    prioritize: /(?:先|优先)(?:把|处理|保障|保证|维持|确认).{0,8}(?:安全|秩序|人员)/,
    execute: /(?:制定|拟定|落实|细化)(?:详细|具体)?(?:工作|活动|实施|整改)?(?:计划|方案|措施)/,
    reason: /(?:分析|了解|判断)(?:可能的|具体的|背后的)?(?:影响|原因|成因|利弊|导向)/,
    communicate: /(?:先|主动|耐心|当面)(?:与对方|和对方)?(?:沟通|倾听|听取|交谈|了解)(?:意见|想法|诉求|情况|顾虑)?/
  };
  function findingFor(rule, transcript, prompt) {
    const result = {skill:rule.skill, label:rule.label, advice:rule.advice, level:null, quote:''};
    const clauses = transcript.match(/[^。！？!?；;，,\n]+/g) || [];
    for (const part of clauses) {
      const quote = part.trim();
      if (!quote || prompt.includes(quote) || /[“”「」《》]/.test(quote)) continue;
      // Negative, quoted, or interrogative claims can reverse the apparent
      // meaning. Leave such cases open rather than confidently awarding credit.
      if (/(?:不应|不该|不用|不必|不想|不会|不再|不能|不要|无须|无需|没有|拒绝|避免|不能仅|何必|难道|是否应该|要不要)/.test(quote)) continue;
      let level = null;
      if (rule.alternative?.test(quote) || (rule.action.test(quote) && rule.detail.test(quote))) level = 2;
      else if (generic[rule.skill]?.test(quote)) level = 1;
      else if (rule.weak?.test(quote) && /只需|只要|只用|只会|直接|就行|即可/.test(quote)) level = 0;
      if (level !== null && (result.level === null || level > result.level)) {
        result.level = level; result.quote = quote;
      }
      if (level === 2) break;
    }
    return result;
  }

  function promptFor(question) {
    if (!question) return '';
    const parts = [...(question.paragraphs || [])];
    const material = question.material;
    if (material) {
      parts.push(material.title, material.columns.join(' ｜ '));
      parts.push(...material.rows.map(row => row.join(' ｜ ')));
      if (material.note) parts.push(material.note);
    }
    return parts.filter(Boolean).join('\n');
  }

  function download(blob, filename) {
    if (window.kaikoulianIOS) return window.kaikoulianIOS.exportFile(blob, filename);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.append(a);
    try { a.click(); }
    finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 15000); }
  }

  function audioFilename(attempt) {
    const mime = attempt.audio.type.split(';')[0].toLowerCase();
    const ext = ({'audio/mp4':'m4a','audio/x-m4a':'m4a','audio/mpeg':'mp3','audio/ogg':'ogg',
      'audio/wav':'wav','audio/x-wav':'wav','audio/webm':'webm','video/webm':'webm'})[mime] || 'audio';
    return attempt.title+'-'+attempt.id+'.'+ext;
  }

  window.createPracticeStore = function createPracticeStore(catalog) {
    const guide = window.practiceGuide;
    const questions = new Map(), categoryNames = new Map();
    for (const category of catalog) {
      for (const topic of category.topics) {
        for (const q of topic.questions) {
          questions.set(q.id, q);
          const names = categoryNames.get(q.id) || new Set();
          names.add(category.label);
          categoryNames.set(q.id, names);
        }
      }
    }

    function makeAttempt(sessionId, index, answer, independent) {
      const question = questions.get(answer.questionId);
      if (!question) throw new Error('这道题已不在题库中');
      const transcript = String(answer.transcript ?? '');
      const rules = guide.rules.get(question.id) || [];
      const audio = answer.audio instanceof Blob && answer.audio.size ? answer.audio : null;
      const prompt = promptFor(question);
      const findings = rules.map(rule => findingFor(rule, transcript, prompt));
      return {
        id:sessionId+'-'+(index+1), questionId:question.id, title:question.title,
        category:[...categoryNames.get(question.id)].join(' · '), prompt, source:question.source,
        transcript, audio, automaticCoaching:true,
        ...(answer.retryTarget?.questionId === question.id ? {retryTarget:{...answer.retryTarget}} : {}),
        ...(audio ? {transcription:{state:'pending'}} : {}),
        duration:Math.max(0, Math.round(Number(answer.duration) || 0)), input:answer.input === 'text' ? 'text' : 'audio',
        evidence:answer.evidence ?? null, interrupted:!!answer.interrupted,
        independent:!!independent, version:guide.version, findings
      };
    }

    async function list() {
      const sessions = await transaction(['sessions'], 'readonly', (tx, done) => {
        const r = tx.objectStore('sessions').getAll();
        r.onsuccess = () => done(r.result);
      });
      return sessions.sort((a,b) => a.endedAt-b.endedAt || a.id.localeCompare(b.id));
    }

    async function recoverAudioTiming(sessionId, index, attempt) {
      if (attempt.evidence || !attempt.audio?.size) return attempt.evidence || null;
      const evidence = window.createRecordingEvidence();
      if (attempt.transcript?.trim()) evidence.transcriptStatus = 'legacy-untimed';
      await window.measureAnswerEvidence({audio:attempt.audio,evidence});
      if (evidence.quietStatus !== 'measured') return null;
      try {
        return await transaction(['sessions'], 'readwrite', (tx, done) => {
          const sessions = tx.objectStore('sessions'), lookup = sessions.get(sessionId);
          lookup.onsuccess = () => {
            const session = lookup.result, stored = session?.attempts[index];
            if (!stored || stored.id !== attempt.id) { done(null); return; }
            if (!stored.evidence) {
              stored.evidence = evidence;
              sessions.put(session);
            }
            done(stored.evidence);
          };
        });
      } catch {
        // The current review can still use the measurement if storage is full.
        return evidence;
      }
    }

    const transcribing = new Map();
    function transcriptState(attempt) {
      if (attempt.transcription?.state) return attempt.transcription.state;
      if (attempt.transcript?.trim()) return 'ready';
      return attempt.audio?.size ? 'available' : 'missing';
    }

    // Read the latest session before merging so a finished job cannot overwrite
    // evidence, reports or other attempts updated while the audio was decoding.
    function storedAttempt(sessionId,index,id,update) {
      return transaction(['sessions'],update ? 'readwrite' : 'readonly',(tx,done) => {
        const sessions = tx.objectStore('sessions'), lookup = sessions.get(sessionId);
        lookup.onsuccess = () => {
          const session = lookup.result, attempt = session?.attempts[index];
          if (!attempt || attempt.id !== id) { done(null); return; }
          if (update && update(attempt)) sessions.put(session);
          done(attempt);
        };
      });
    }

    async function ensureTranscript(sessionId,index,attempt,{retry=false}={}) {
      const id = attempt.id;
      const needsWork = item => ['available','pending'].includes(transcriptState(item)) ||
        (retry && transcriptState(item) === 'error');
      async function run() {
        const latest = await storedAttempt(sessionId,index,id);
        if (!latest) throw new Error('找不到这次作答记录。');
        if (!needsWork(latest) || !latest.audio?.size) return latest;
        let result;
        try {
          result = await window.transcribePracticeRecording(latest.audio);
        } catch (error) {
          return storedAttempt(sessionId,index,id,item => {
            if (!needsWork(item)) return false;
            item.transcription = {state:'error',message:error.message || '转写暂时中断。'};
            return true;
          });
        }
        const existingEvidence = latest.evidence || await recoverAudioTiming(sessionId,index,latest);
        return storedAttempt(sessionId,index,id,item => {
          if (!needsWork(item)) return false;
          if (!result.text && item.transcript?.trim()) {
            // Preserve a real-time transcript if the second recognizer found no speech.
            item.transcription = {state:'ready'};
            return true;
          }
          const evidence = item.evidence || existingEvidence || window.createRecordingEvidence();
          const acoustic = (evidence.events || []).filter(event => event.kind !== 'transcript');
          item.evidence = {...evidence,
            transcriptStatus:result.text ? 'local' : 'no-speech',
            transcriptTimeBasis:'audio-segment-start',
            events:[...acoustic,...result.events].sort((a,b) => (a.startMs ?? a.atMs) - (b.startMs ?? b.atMs))};
          item.transcript = result.text;
          item.transcription = {state:result.text ? 'ready' : 'empty'};
          const rules = guide.rules.get(item.questionId) || [];
          item.findings = rules.map(rule => findingFor(rule,item.transcript,item.prompt || ''));
          item.version = guide.version;
          return true;
        });
      }
      if (!transcribing.has(id)) {
        const task = navigator.locks ? navigator.locks.request('practice-transcript-'+id,run) : run();
        transcribing.set(id,task.finally(() => transcribing.delete(id)));
      }
      const updated = await transcribing.get(id);
      if (!updated) throw new Error('找不到这次作答记录。');
      Object.assign(attempt,updated);
      if (transcriptState(attempt) === 'error') throw new Error(attempt.transcription.message);
      return attempt;
    }

    function coachingSource(attempt,rubricVersion) {
      const recognized = attempt.evidence?.transcriptStatus;
      const transcriptStatus = attempt.input === 'text' ? 'typed' :
        (recognized === 'local' || recognized === 'partial' ? recognized : 'legacy-untimed');
      // A real-time recognizer may finalize just one phrase. Only a successful
      // whole-file transcript of a continuously recorded answer supports omissions.
      const wholeRecording = transcriptStatus === 'local' && attempt.evidence?.captureComplete === true &&
        attempt.evidence.transcriptTimeBasis === 'audio-segment-start' && attempt.transcription?.state === 'ready';
      return {attemptId:attempt.id,questionId:attempt.questionId,rubricVersion,transcript:attempt.transcript,
        transcriptStatus,transcriptComplete:!attempt.interrupted && (transcriptStatus === 'typed' || wholeRecording)};
    }

    // Re-read the attempt inside the transaction. Another tab may have recovered
    // its audio timing or saved this same review while the provider was working.
    async function coachingRecord(sessionId,index,source,result) {
      const review = await transaction(['sessions'],result ? 'readwrite' : 'readonly',(tx,done) => {
        const sessions = tx.objectStore('sessions');
        const request = sessions.get(sessionId);
        request.onsuccess = () => {
          const session = request.result, attempt = session?.attempts[index];
          if (!attempt || Object.entries(coachingSource(attempt,source.rubricVersion))
              .some(([key,value]) => source[key] !== value)) { done(false); return; }
          const reviews = attempt.coachingReviews || [];
          const existing = reviews.find(r => r.rubricVersion === source.rubricVersion &&
            r.transcript === source.transcript && r.transcriptStatus === source.transcriptStatus &&
            r.transcriptComplete === source.transcriptComplete);
          if (existing || !result) { done(existing || null); return; }
          const saved = {...source,result,createdAt:Date.now()};
          attempt.coachingReviews = [...reviews,saved];
          sessions.put(session);
          done(saved);
        };
      });
      if (review === false) {
        const error = new Error('这份作答记录已经变动，请重新打开复盘。');
        error.code = 'attempt_changed';
        throw error;
      }
      return review;
    }

    function historyFor(questionId) {
      return transaction(['sessions'], 'readonly', (tx, done) => {
        const request = tx.objectStore('sessions').openCursor();
        let count = 0, latest = null;
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { done(latest && {...latest,count}); return; }
          const session = cursor.value;
          session.attempts.forEach((attempt,index) => {
            if (attempt.questionId !== questionId) return;
            count++;
            if (!latest || session.endedAt >= latest.time) {
              latest = {session:session.id, time:session.endedAt, index, findings:attempt.findings};
            }
          });
          cursor.continue();
        };
      });
    }

    function seenIds() {
      return transaction(['seen'], 'readonly', (tx, done) => {
        const r = tx.objectStore('seen').getAllKeys();
        r.onsuccess = () => done(new Set(r.result));
      });
    }

    function markSeen(questionId) {
      if (!questions.has(questionId)) return Promise.resolve(false);
      return transaction(['seen'], 'readwrite', (tx, done) => {
        const seen = tx.objectStore('seen'), r = seen.getKey(questionId);
        r.onsuccess = () => {
          const fresh = r.result === undefined;
          if (fresh) seen.add(true, questionId);
          done(fresh);
        };
      });
    }

    async function chooseMock(count = 2) {
      const seen = await seenIds();
      const pool = [...questions.values()].filter(q => !seen.has(q.id));
      const limit = Math.max(0, Math.min(Math.floor(Number(count) || 0), pool.length));
      for (let i = 0; i < limit; i++) {
        const j = i + Math.floor(Math.random() * (pool.length-i));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      return pool.slice(0, limit);
    }

    function save(id, mode, answers, independentIDs = new Set()) {
      if (typeof id !== 'string' || !id || !Array.isArray(answers) || !answers.length) throw new Error('作答记录不完整');
      const mock = mode === 'mock';
      const attempts = answers.map((a,i) => makeAttempt(id, i, a, mock && independentIDs.has(a.questionId)));
      return transaction(['sessions','seen'], 'readwrite', (tx, done) => {
        const sessions = tx.objectStore('sessions'), r = sessions.get(id);
        r.onsuccess = () => {
          if (r.result) { done(r.result); return; }
          const session = {id, mode:mock?'mock':'practice', endedAt:Date.now(), attempts};
          sessions.add(session);
          const seen = tx.objectStore('seen');
          for (const a of attempts) seen.put(true, a.questionId);
          done(session);
        };
      });
    }

    // These invented answers are only accessed by the journal's example route.
    // They exercise the same evidence rules without writing a single exposure.
    const snippets = [
      ['unused-vouchers', '我会先调查原因，再对社区加大宣传。'],
      ['enforcement-video', '我会调取执法记录仪的完整录像，再分别听双方讲述推搡前后的经过。核查后把进展通报给群众。'],
      ['peak-parking', '我会先了解情况，再请负责同志讨论是否可以实施。'],
      ['village-square', '我会在早晚分别观察广场的使用频率，也请长期在场的村民谈谈哪处设施最需要维修。'],
      ['heritage-stream', '我会先核实情况，然后回应直播间里的疑问。'],
      ['property-dispute', '我会核对几次报修的维修记录，再回访提出问题的住户。'],
      ['unused-vouchers', '我会调取未核销的失败记录，再与商户核对到账时间。如果有效期太短，我会建议延长有效期，再观察一轮核销情况。']
    ];
    const examples = snippets.flatMap(([questionId,transcript],i) => {
      if (!questions.has(questionId)) return [];
      const id = 'demo-session-'+(i+1), independent = i !== snippets.length-1;
      return [{id, mode:independent?'mock':'practice', endedAt:new Date(2026,10,9+i,19,30).getTime(),
        attempts:[makeAttempt(id, 0, {questionId,transcript,input:'text',duration:75+i*3}, independent)]}];
    });

    function exportAttempt(a) {
      const findings = a.findings || [];
      const output = {
        attemptId:a.id,
        questionId:a.questionId, title:a.title, prompt:a.prompt || promptFor(questions.get(a.questionId)),
        transcript:a.transcript, category:a.category, source:a.source, version:a.version,
        input:a.input, duration:a.duration, hasAudio:!!a.audio?.size,
        audioFile:a.audio?.size ? audioFilename(a) : null,
        evidence:a.evidence ?? null, interrupted:a.interrupted ?? null,
        referenceSource:'local-rules',
        coachingReviews:a.coachingReviews || [],
        ...(a.retryTarget ? {retryTarget:a.retryTarget} : {}),
        rubric:findings.map(f => ({label:f.label, skill:f.skill, advice:f.advice})),
        reference:findings.map(f => f.level === null ? 3 : f.level),
        findings:findings.map(f => ({label:f.label, skill:f.skill, level:f.level, quote:f.quote, advice:f.advice}))
      };
      return download(new Blob([JSON.stringify(output,null,2)],{type:'application/json;charset=utf-8'}), a.title+'-'+a.id+'.json');
    }

    function exportAudio(a) {
      if (!(a.audio instanceof Blob) || !a.audio.size) throw new Error('没有保存录音');
      return download(a.audio, audioFilename(a));
    }

    return {list, historyFor, seenIds, markSeen, chooseMock, save, recoverAudioTiming, ensureTranscript, transcriptState, coachingSource, coachingRecord,
      questionPrompt:id => promptFor(questions.get(id)), skills:guide.skills, examples, exportAttempt, exportAudio};
  };
})();
