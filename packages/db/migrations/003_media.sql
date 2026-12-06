CREATE TABLE upload_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL UNIQUE REFERENCES practice_sessions(id),
    account_id uuid NOT NULL REFERENCES users(id),
    device_id uuid NOT NULL,
    request_id uuid NOT NULL,
    object_key text NOT NULL UNIQUE,
    content_type text NOT NULL,
    byte_length bigint NOT NULL CHECK (byte_length BETWEEN 1 AND 134217728),
    expected_hash text,
    status text NOT NULL DEFAULT 'upload_authorized' CHECK (status IN ('upload_authorized','uploaded_unverified','accepted','invalid')),
    expires_at timestamptz NOT NULL,
    arrived_at timestamptz,
    object_ref jsonb,
    version_id text,
    error text,
    receipt uuid UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id,request_id)
);
CREATE INDEX upload_sessions_pending ON upload_sessions(status,created_at) WHERE status IN ('upload_authorized','uploaded_unverified');
CREATE TABLE media_assets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    upload_id uuid NOT NULL UNIQUE REFERENCES upload_sessions(id),
    session_id uuid NOT NULL UNIQUE REFERENCES practice_sessions(id),
    bucket text NOT NULL, object_key text NOT NULL, version_id text NOT NULL,
    byte_length bigint NOT NULL, content_type text NOT NULL, duration_ms integer NOT NULL CHECK(duration_ms>0),
    sha256 text NOT NULL, object_ref jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (bucket,object_key,version_id)
);
CREATE TABLE attempt_media (
    attempt_id uuid PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
    asset_id uuid NOT NULL REFERENCES media_assets(id),
    intervals jsonb NOT NULL
);
CREATE TABLE transcript_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    attempt_id uuid NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    parent_id uuid REFERENCES transcript_versions(id),
    source text NOT NULL CHECK(source IN ('asr','technical','staff','legacy')),
    text text NOT NULL, sha256 text NOT NULL, segments jsonb NOT NULL,
    reliability text NOT NULL,
    engine jsonb NOT NULL,
    actor_id uuid REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transcript_attempt ON transcript_versions(attempt_id,created_at DESC);
CREATE TABLE reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    attempt_id uuid NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    transcript_id uuid NOT NULL REFERENCES transcript_versions(id),
    generation integer NOT NULL, schema_version text NOT NULL,
    body jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (attempt_id, transcript_id, generation)
);
CREATE TABLE mock_summaries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES practice_sessions(id), generation integer NOT NULL,
    report_ids uuid[] NOT NULL CHECK(cardinality(report_ids)=3),
    body jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(session_id,generation)
);
CREATE TABLE processing_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES practice_sessions(id), generation integer NOT NULL,
    stage text NOT NULL, scope_id uuid NOT NULL, job_id uuid, status text NOT NULL,
    output jsonb, error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (session_id,generation,stage,scope_id)
);
CREATE TABLE processing_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES practice_sessions(id), run_id uuid REFERENCES processing_runs(id),
    generation integer NOT NULL, stage text NOT NULL, status text NOT NULL, detail text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX processing_by_session ON processing_events(session_id,id);
CREATE TABLE model_calls (
    id uuid PRIMARY KEY, purpose text NOT NULL, run_id uuid, session_id uuid REFERENCES practice_sessions(id),
    generation integer, prior_call_id uuid REFERENCES model_calls(id),
    prompt_version text NOT NULL, input_hash text NOT NULL, requested_model text NOT NULL, actual_model text,
    request_object jsonb NOT NULL, response_object jsonb, status text NOT NULL,
    usage jsonb, http_status integer, error text, started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz
);
CREATE INDEX model_calls_by_run ON model_calls(run_id,started_at);
