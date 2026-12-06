ALTER TABLE upload_sessions ADD COLUMN device_asr_until timestamptz, ADD COLUMN device_transcript jsonb;
ALTER TABLE transcript_versions DROP CONSTRAINT transcript_versions_source_check;
ALTER TABLE transcript_versions ADD CONSTRAINT transcript_versions_source_check
  CHECK (source IN ('asr','device_asr','technical','staff','legacy'));
