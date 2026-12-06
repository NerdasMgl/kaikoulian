CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE, password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('candidate','pm','cto','ops','teacher1','teacher2')),
  simulated boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES users,
  client_key uuid NOT NULL, platform text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id,client_key)
);
CREATE TABLE auth_sessions (
  token_hash text PRIMARY KEY, account_id uuid NOT NULL REFERENCES users, device_id uuid NOT NULL REFERENCES devices,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_user_idx ON auth_sessions(account_id);
CREATE TABLE questions (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE question_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), question_id text NOT NULL REFERENCES questions,
  version integer NOT NULL CHECK (version>=0), title text NOT NULL, body text NOT NULL, category text NOT NULL,
  source jsonb NOT NULL, rubric jsonb NOT NULL, digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(question_id,version), UNIQUE(question_id,id)
);
CREATE TABLE question_catalog (
  question_id text PRIMARY KEY REFERENCES questions, current_version_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('draft','trial','published','withdrawn')),
  FOREIGN KEY(question_id,current_version_id) REFERENCES question_versions(question_id,id)
);
CREATE TABLE rule_versions (
  id text PRIMARY KEY, settings jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO rule_versions(id,settings) VALUES ('meeting.2026-12-06.1',
'{"single":240,"mock":900,"mockItems":3,"uploadWindow":300,"welcome":10,"singleCost":1,"mockCost":3,"heartbeat":5,"disconnect":10,"allowPause":false}');
CREATE TABLE practice_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_id uuid NOT NULL REFERENCES users,device_id uuid NOT NULL REFERENCES devices,
  mode text NOT NULL CHECK(mode IN ('single','mock')),thinking text NOT NULL CHECK(thinking IN ('sequential','concentrated')),
  state text NOT NULL, started_at timestamptz NOT NULL,deadline_at timestamptz NOT NULL,upload_until timestamptz NOT NULL,
  stopped_at timestamptz, recording_at timestamptz, last_seen_at timestamptz NOT NULL DEFAULT now(),
  generation integer NOT NULL DEFAULT 1 CHECK(generation>0), rule_version text NOT NULL REFERENCES rule_versions,
  source text NOT NULL DEFAULT 'practice',parent_attempt_id uuid, start_key uuid NOT NULL, start_digest text NOT NULL,
  UNIQUE(account_id,start_key), CHECK(started_at<deadline_at AND deadline_at<=upload_until)
);
CREATE UNIQUE INDEX one_open_session ON practice_sessions(account_id) WHERE state IN ('running','awaiting_upload');
CREATE INDEX accounts_history ON practice_sessions(account_id,started_at DESC);
CREATE TABLE session_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL REFERENCES practice_sessions,
  ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 3),question_id text NOT NULL REFERENCES questions,version_id uuid NOT NULL,
  snapshot jsonb NOT NULL,UNIQUE(session_id,ordinal),UNIQUE(session_id,question_id),UNIQUE(session_id,id),
  FOREIGN KEY(question_id,version_id) REFERENCES question_versions(question_id,id)
);
CREATE TABLE recording_boundaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL REFERENCES practice_sessions,
  item_id uuid,kind text NOT NULL CHECK(kind IN ('recording_ready','answer_start','answer_end','cutoff')),
  position_ms integer NOT NULL CHECK(position_ms>=0),at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(session_id,item_id) REFERENCES session_items(session_id,id)
);
CREATE INDEX boundaries_by_session ON recording_boundaries(session_id,at,position_ms);
CREATE TABLE attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL REFERENCES practice_sessions,
  item_id uuid NOT NULL UNIQUE, account_id uuid NOT NULL REFERENCES users,question_id text NOT NULL REFERENCES questions,
  source text NOT NULL,status text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(session_id,item_id) REFERENCES session_items(session_id,id)
);
ALTER TABLE practice_sessions ADD FOREIGN KEY(parent_attempt_id) REFERENCES attempts;
CREATE INDEX attempt_count ON attempts(account_id,question_id);
CREATE TABLE credit_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL REFERENCES practice_sessions,
  account_id uuid NOT NULL REFERENCES users,generation integer NOT NULL CHECK(generation>0),amount integer NOT NULL CHECK(amount IN (1,3)),
  state text NOT NULL CHECK(state IN ('held','released','settled')),reason text, created_at timestamptz NOT NULL DEFAULT now(),ended_at timestamptz,
  UNIQUE(session_id,generation)
);
CREATE UNIQUE INDEX one_held_reservation ON credit_reservations(session_id) WHERE state='held';
CREATE INDEX held_by_account ON credit_reservations(account_id) WHERE state='held';
CREATE TABLE credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_id uuid NOT NULL REFERENCES users,
  amount integer NOT NULL,kind text NOT NULL CHECK(kind IN ('welcome','test_grant','consume')),
  reference text NOT NULL,actor_id uuid REFERENCES users,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id,kind,reference), CHECK((kind='consume' AND amount<0) OR (kind<>'consume' AND amount>0))
);
CREATE TABLE command_receipts (
  session_id uuid NOT NULL REFERENCES practice_sessions, request_key uuid NOT NULL, digest text NOT NULL,
  result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(session_id,request_key)
);
CREATE TABLE practice_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,session_id uuid NOT NULL REFERENCES practice_sessions,
 kind text NOT NULL, detail jsonb NOT NULL DEFAULT '{}',at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX practice_events_session ON practice_events(session_id,id);
