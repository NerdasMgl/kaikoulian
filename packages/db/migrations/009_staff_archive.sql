CREATE TABLE staff_archive_examples (
  answer_id uuid PRIMARY KEY REFERENCES research_answers ON DELETE CASCADE,
  provenance text NOT NULL, source_digest text NOT NULL, old_payload jsonb NOT NULL
);
CREATE TABLE staff_seed_log (
  name text PRIMARY KEY, completed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE class_media ADD COLUMN duration_ms integer CHECK (duration_ms>0);
CREATE TABLE legacy_issue_work (
  label text PRIMARY KEY REFERENCES legacy_anomalies(label), work_id uuid NOT NULL UNIQUE REFERENCES work_items(id)
);
