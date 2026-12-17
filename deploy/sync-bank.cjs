#!/usr/bin/env node
'use strict';
// Safely replace questions & rubrics in an existing kkl.db with the current data/bank.json + data/*.json,
// while preserving all members, sessions, consents, ai_choices, settings, records, audio_files, and ai_tasks.
// Must be run while kkl-pilot.service is stopped.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { loadBank } = require('../lib/bank.cjs');

const dbPath = path.resolve(process.argv[2] || process.env.KKL_DB || '/var/lib/kkl-pilot/kkl.db');
const author = process.env.RUBRIC_AUTHOR || '顶级考官教研';
const note = process.env.RUBRIC_NOTE || '顶级考官版 V1 · 425 题库全量更新';

if (!fs.existsSync(dbPath)) {
  console.error('Database not found:', dbPath);
  process.exit(1);
}

const bank = loadBank();
const now = Date.now();
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

try {
  const beforeQ = db.prepare('SELECT count(*) AS n FROM questions').get().n;
  const beforeR = db.prepare('SELECT count(*) AS n FROM rubrics').get().n;
  const beforeMembers = db.prepare('SELECT count(*) AS n FROM members').get().n;
  const beforeRecords = db.prepare('SELECT count(*) AS n FROM records').get().n;

  const insQ = db.prepare('INSERT INTO questions (id, meta, version, live, updatedAt) VALUES (?, ?, 1, 1, ?)');
  const insR = db.prepare('INSERT INTO rubrics (qid, version, content, at, by, note) VALUES (?, 1, ?, ?, ?, ?)');

  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DELETE FROM rubrics');
    db.exec('DELETE FROM questions');
    for (const item of bank) {
      const { rubric, ...q } = item;
      insQ.run(q.id, JSON.stringify(q), now);
      insR.run(q.id, JSON.stringify(rubric), now, author, note);
    }
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    if (fk.length) throw new Error('Foreign key check failed: ' + JSON.stringify(fk));
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }

  const afterQ = db.prepare('SELECT count(*) AS n FROM questions').get().n;
  const afterR = db.prepare('SELECT count(*) AS n FROM rubrics').get().n;
  const realN = bank.filter(x => x.isReal).length;
  const varN = bank.length - realN;
  console.log(JSON.stringify({
    ok: true,
    dbPath,
    before: { questions: beforeQ, rubrics: beforeR, members: beforeMembers, records: beforeRecords },
    after: { questions: afterQ, rubrics: afterR, real: realN, variant: varN },
    preserved: {
      members: db.prepare('SELECT count(*) AS n FROM members').get().n,
      records: db.prepare('SELECT count(*) AS n FROM records').get().n,
      aiTasks: db.prepare('SELECT count(*) AS n FROM ai_tasks').get().n
    }
  }, null, 2));
} finally {
  db.close();
}
