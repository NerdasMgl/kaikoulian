ALTER TABLE upload_sessions ADD COLUMN last_checked_at timestamptz;
CREATE INDEX pending_upload_checks ON upload_sessions(last_checked_at NULLS FIRST, expires_at)
    WHERE status='upload_authorized';
CREATE INDEX model_calls_still_open ON model_calls(started_at) WHERE status='started';
