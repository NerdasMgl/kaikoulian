CREATE TABLE legacy_anomalies (
 label text PRIMARY KEY,recorded_day date NOT NULL,duration_seconds integer NOT NULL,transcript_stage integer NOT NULL,
 media_confirmed boolean NOT NULL,description text NOT NULL,origin text NOT NULL,legacy_attempt_key text
);
CREATE TABLE migration_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_name text NOT NULL,source_digest text NOT NULL,cutoff text NOT NULL,
 counts jsonb NOT NULL,completed_at timestamptz NOT NULL DEFAULT now(),UNIQUE(source_name,source_digest)
);
CREATE TABLE legacy_id_map (
 origin text NOT NULL,kind text NOT NULL,source_id text NOT NULL,target_key uuid NOT NULL DEFAULT gen_random_uuid(),
 PRIMARY KEY(origin,kind,source_id),UNIQUE(target_key)
);
CREATE TABLE legacy_records (
 target_key uuid NOT NULL REFERENCES legacy_id_map(target_key),source_digest text NOT NULL,
 batch_id uuid NOT NULL REFERENCES migration_batches,body jsonb NOT NULL,seen_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(target_key,source_digest)
);
CREATE TABLE legacy_devices (
 device_hash text PRIMARY KEY, bound_account_id uuid REFERENCES users, bound_at timestamptz, proof_kind text
);
CREATE TABLE legacy_attempts (
 id uuid PRIMARY KEY REFERENCES legacy_id_map(target_key),device_hash text NOT NULL REFERENCES legacy_devices, local_attempt text NOT NULL,
 question_key text NOT NULL,question_version text, rubric_version text,transcript text,transcript_stage integer,
 raw_report jsonb,origin_snapshot jsonb NOT NULL,media_ref jsonb,media_sha text,source_digest text NOT NULL,
 recorded_at_exact text, source text NOT NULL DEFAULT 'legacy', consent_status text NOT NULL DEFAULT 'unknown',
 UNIQUE(device_hash,local_attempt)
);
CREATE TABLE legacy_notebook (
 id uuid PRIMARY KEY REFERENCES legacy_id_map(target_key),kind text NOT NULL,question_key text NOT NULL,
 rubric_version text NOT NULL,answer_hash text,format_version text,rubric_hash text,body jsonb NOT NULL,
 identity_status text NOT NULL DEFAULT 'unverified',source_digest text NOT NULL
);
CREATE TABLE legacy_links (
 id uuid PRIMARY KEY REFERENCES legacy_id_map(target_key),source_table text NOT NULL,old_question text,
 old_answer text,old_revision text,question_key text,reference_info jsonb NOT NULL
);
CREATE TABLE legacy_media (
 id text PRIMARY KEY,sha256 text NOT NULL,object_ref jsonb NOT NULL,byte_length bigint NOT NULL,role text NOT NULL
);
CREATE TABLE recovery_manifests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),
 schema_version text NOT NULL,object_count integer NOT NULL,record_counts jsonb NOT NULL,manifest_digest text NOT NULL
);
