"""Versioned, shared rubric rounds. Audio stays pinned by the original reviewed answer."""

TABLES = """
CREATE TABLE IF NOT EXISTS rubric_rounds (
 id INTEGER PRIMARY KEY AUTOINCREMENT, base_id INTEGER NOT NULL REFERENCES rubric_versions(id),
 revision INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL CHECK(status IN ('draft','testing','published')),
 published_id INTEGER REFERENCES rubric_versions(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS round_start_receipts (
 role TEXT NOT NULL, operation_id TEXT NOT NULL, request_hash TEXT NOT NULL,
 round_id INTEGER NOT NULL REFERENCES rubric_rounds(id), PRIMARY KEY(role,operation_id));
CREATE TABLE IF NOT EXISTS round_revisions (
 round_id INTEGER NOT NULL REFERENCES rubric_rounds(id), revision INTEGER NOT NULL,
 title TEXT NOT NULL, body TEXT NOT NULL, author TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 freeze_after INTEGER, frozen_at TEXT, PRIMARY KEY(round_id,revision));
CREATE TABLE IF NOT EXISTS round_samples (
 id INTEGER PRIMARY KEY AUTOINCREMENT, round_id INTEGER NOT NULL REFERENCES rubric_rounds(id),
 revision INTEGER NOT NULL, answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE RESTRICT,
 question TEXT NOT NULL, category TEXT NOT NULL, student TEXT NOT NULL, transcript TEXT NOT NULL,
 originals TEXT NOT NULL, suggestions TEXT NOT NULL, model TEXT, output TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(round_id,answer_id));
CREATE INDEX IF NOT EXISTS round_samples_by_answer ON round_samples(answer_id);
CREATE TABLE IF NOT EXISTS round_decisions (
 round_id INTEGER NOT NULL, revision INTEGER NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('admin','uploader','reviewer')),
 decision TEXT NOT NULL CHECK(decision IN ('approve','revise')), note TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(round_id,revision,role),
 FOREIGN KEY(round_id,revision) REFERENCES round_revisions(round_id,revision));
CREATE TABLE IF NOT EXISTS round_inference (
 round_id INTEGER NOT NULL, revision INTEGER NOT NULL, answer_id INTEGER NOT NULL, token TEXT NOT NULL,
 expires_at INTEGER NOT NULL, PRIMARY KEY(round_id,revision,answer_id),
 FOREIGN KEY(round_id,revision) REFERENCES round_revisions(round_id,revision));
"""
