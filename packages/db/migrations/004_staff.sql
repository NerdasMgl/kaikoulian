-- The current draft is independent of the currently visible release.
CREATE TABLE editorial_drafts (
  question_id text PRIMARY KEY REFERENCES questions(id), version_id uuid NOT NULL UNIQUE REFERENCES question_versions(id),
  origin text NOT NULL CHECK(origin IN ('chatgpt_manual','human','deepseek','legacy')),
  editor_id uuid NOT NULL REFERENCES users(id), parent_id uuid REFERENCES question_versions(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE editorial_history (
  version_id uuid PRIMARY KEY REFERENCES question_versions(id), parent_id uuid REFERENCES question_versions(id),
  origin text NOT NULL, editor_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE review_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), version_id uuid NOT NULL REFERENCES question_versions(id),
  teacher_id uuid NOT NULL REFERENCES users(id), seat text NOT NULL CHECK(seat IN ('teacher1','teacher2')),
  assigned_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(version_id,seat), UNIQUE(version_id,teacher_id)
);
CREATE TABLE consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid REFERENCES users(id),
  subject_code text, purpose text NOT NULL CHECK(purpose IN ('service','research','public_case')),
  version text NOT NULL, evidence text NOT NULL, actor_id uuid NOT NULL REFERENCES users(id),
  granted_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, revoked_by uuid REFERENCES users(id),
  CHECK(account_id IS NOT NULL OR subject_code IS NOT NULL)
);
CREATE UNIQUE INDEX consent_one_account ON consent_records(account_id,purpose) WHERE revoked_at IS NULL AND account_id IS NOT NULL;
CREATE UNIQUE INDEX consent_one_external ON consent_records(subject_code,purpose) WHERE revoked_at IS NULL AND account_id IS NULL;
CREATE TABLE study_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), label text NOT NULL, happened_on date NOT NULL, build text NOT NULL,
  question_scope text NOT NULL, conditions text NOT NULL, actor_id uuid NOT NULL REFERENCES users(id),
  simulated boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE research_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), batch_id uuid NOT NULL REFERENCES study_batches(id),
  code text NOT NULL, account_id uuid REFERENCES users(id), consent_id uuid REFERENCES consent_records(id),
  device text NOT NULL, conditions text NOT NULL, held_out boolean NOT NULL DEFAULT false,
  simulated boolean NOT NULL, actor_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(batch_id,code), CHECK(simulated OR consent_id IS NOT NULL)
);
CREATE TABLE research_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES research_cases(id),
  version_id uuid NOT NULL REFERENCES question_versions(id), attempt_id uuid REFERENCES attempts(id),
  source text NOT NULL CHECK(source IN ('app','class_recording','synthetic','archived_simulation')),
  stage text NOT NULL CHECK(stage IN ('initial','repeat','new_question','trial')),
  parent_id uuid REFERENCES research_answers(id), recorded_at timestamptz, transcript_id uuid,
  text text, segments jsonb, transcript_source text, reliability text, actor_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(case_id,attempt_id)
);
CREATE INDEX research_answer_case ON research_answers(case_id,created_at);
CREATE TABLE class_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), batch_id uuid NOT NULL REFERENCES study_batches(id),
  object_ref jsonb NOT NULL, sha256 text NOT NULL, byte_length bigint NOT NULL CHECK(byte_length>0),
  content_type text NOT NULL, recorded_at timestamptz NOT NULL, origin text NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(batch_id,sha256)
);
CREATE TABLE class_media_scopes (
  media_id uuid NOT NULL REFERENCES class_media(id) ON DELETE CASCADE,
  case_id uuid NOT NULL REFERENCES research_cases(id), PRIMARY KEY(media_id,case_id)
);
CREATE TABLE class_segments (
  answer_id uuid PRIMARY KEY REFERENCES research_answers(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES class_media(id), start_ms integer NOT NULL CHECK(start_ms>=0),
  end_ms integer NOT NULL CHECK(end_ms>start_ms)
);
CREATE TABLE research_transcripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), answer_id uuid NOT NULL REFERENCES research_answers(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES research_transcripts(id), source text NOT NULL, actor_id uuid REFERENCES users(id),
  text text NOT NULL, segments jsonb NOT NULL, sha256 text NOT NULL, engine jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE study_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES research_cases(id),
  answer_id uuid REFERENCES research_answers(id) ON DELETE CASCADE, kind text NOT NULL CHECK(kind IN ('intervention','learner_words','comparison','outcome','teacher_judgment')),
  details text NOT NULL, evidence text NOT NULL, saw_ai boolean, target text, report_origin text,
  actor_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE research_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), answer_id uuid NOT NULL REFERENCES research_answers(id) ON DELETE CASCADE,
  version_id uuid NOT NULL REFERENCES question_versions(id),
  kind text NOT NULL CHECK(kind IN ('trial','blind','asr')), state text NOT NULL DEFAULT 'queued',
  requested_by uuid NOT NULL REFERENCES users(id), transcript_id uuid, source_hash text, question_hash text NOT NULL,
  rubric_result jsonb, independent_result jsonb, blind_order boolean NOT NULL,
  error text, updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE blind_judgments (
  run_id uuid NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE, teacher_id uuid NOT NULL REFERENCES users(id),
  choice text NOT NULL CHECK(choice IN ('A','B','tie')), reason text NOT NULL, saw_ai_before boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(run_id,teacher_id)
);
CREATE TABLE review_decisions (
  assignment_id uuid PRIMARY KEY REFERENCES review_assignments(id), version_digest text NOT NULL,
  run_id uuid REFERENCES research_runs(id) ON DELETE SET NULL, decision text NOT NULL CHECK(decision IN ('approve','revise')),
  reason text NOT NULL, simulated boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE editorial_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), question_id text NOT NULL REFERENCES questions(id),
  version_id uuid NOT NULL REFERENCES question_versions(id), version_digest text NOT NULL,
  action text NOT NULL CHECK(action IN ('publish','withdraw')), reason text NOT NULL,
  simulated boolean NOT NULL, actor_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE candidate_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id),
  attempt_id uuid REFERENCES attempts(id), report_id uuid REFERENCES reports(id) ON DELETE SET NULL,
  finding_id text, version_digest text, message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE work_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL CHECK(kind IN ('task','issue','feedback','launch')),
  title text NOT NULL, chapter integer NOT NULL CHECK(chapter BETWEEN 1 AND 11),
  owner_id uuid REFERENCES users(id), owner_role text NOT NULL, collaborators text NOT NULL DEFAULT '',
  verifier_id uuid REFERENCES users(id), state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','claimed','in_progress','verified','closed')),
  criteria text NOT NULL, reproduction text, impact text, platform text, evidence text, blocker text,
  next_check date, fix_version text, verification text, feedback_id uuid UNIQUE REFERENCES candidate_feedback(id),
  question_id text REFERENCES questions(id), answer_id uuid REFERENCES research_answers(id) ON DELETE SET NULL,
  report_id uuid REFERENCES reports(id) ON DELETE SET NULL, historical_ref text UNIQUE, simulation boolean NOT NULL DEFAULT false,
  actor_id uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE work_notes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, item_id uuid NOT NULL REFERENCES work_items(id),
  actor_id uuid NOT NULL REFERENCES users(id), action text NOT NULL, message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), issue text NOT NULL, conclusion text NOT NULL, basis text NOT NULL,
  impact text NOT NULL, version text NOT NULL, revisit text NOT NULL, work_id uuid REFERENCES work_items(id),
  actor_id uuid NOT NULL REFERENCES users(id), actor_role text NOT NULL, simulated boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE expense_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), occurred date NOT NULL, item text NOT NULL,
  amount numeric(14,4) NOT NULL CHECK(amount>=0), currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
  basis text NOT NULL CHECK(basis IN ('actual','estimate')), proof text, environment text NOT NULL, purpose text NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id), simulated boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(basis<>'actual' OR length(trim(proof))>0 AND proof IS NOT NULL)
);
CREATE TABLE time_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), occurred date NOT NULL, role text NOT NULL, work_id uuid NOT NULL REFERENCES work_items(id),
  hours numeric(7,2) NOT NULL CHECK(hours>0 AND hours<=24), activity text NOT NULL,
  answer_id uuid REFERENCES research_answers(id) ON DELETE SET NULL,
  actor_id uuid NOT NULL REFERENCES users(id), simulated boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE product_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, intended_use text NOT NULL, price_note text,
  status text NOT NULL DEFAULT 'draft' CHECK(status='draft'), actor_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL CHECK(kind IN ('delete','inquiry')),
  scope text NOT NULL CHECK(scope IN ('practice_materials','research_copies','all_own_materials')),
  state text NOT NULL DEFAULT 'requested', handler_id uuid REFERENCES users(id), result jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE data_object_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL REFERENCES data_requests(id), object_ref jsonb NOT NULL,
  done_at timestamptz, error text, UNIQUE(request_id,object_ref)
);
CREATE TABLE staff_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id uuid REFERENCES users(id), event text NOT NULL,
  entity_id text, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
