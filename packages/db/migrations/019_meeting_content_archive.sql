ALTER TABLE questions ADD COLUMN meeting_archived_at timestamptz;
ALTER TABLE practice_sessions ADD COLUMN meeting_archived_at timestamptz;
DROP INDEX one_open_session;
CREATE UNIQUE INDEX one_open_session ON practice_sessions(account_id)
  WHERE state IN ('running','awaiting_upload') AND meeting_archived_at IS NULL;
ALTER TABLE legacy_attempts ADD COLUMN meeting_archived_at timestamptz;

CREATE OR REPLACE VIEW active_legacy_attempts AS
 SELECT a.* FROM legacy_attempts a JOIN legacy_id_map m ON m.target_key=a.id
 JOIN legacy_latest h ON h.origin=m.origin JOIN legacy_snapshot_members b ON b.batch_id=h.batch_id AND b.target_key=a.id AND b.source_digest=a.source_digest
 WHERE a.meeting_archived_at IS NULL;

CREATE TABLE question_reference_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id text NOT NULL REFERENCES questions(id),
  candidate text NOT NULL,
  recorded_at timestamptz,
  duration_ms integer NOT NULL CHECK (duration_ms > 0),
  object_ref jsonb NOT NULL,
  sha256 text NOT NULL UNIQUE,
  content_type text NOT NULL,
  transcript jsonb,
  report jsonb,
  provenance jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX question_reference_submissions_question ON question_reference_submissions(question_id);
