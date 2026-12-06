CREATE TABLE staff_archive_media (
  answer_id uuid PRIMARY KEY REFERENCES research_answers ON DELETE CASCADE,
  object_ref jsonb NOT NULL, sha256 text NOT NULL, duration_ms integer NOT NULL CHECK(duration_ms>0)
);
