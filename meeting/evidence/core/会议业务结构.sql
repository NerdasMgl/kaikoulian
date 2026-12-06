--
-- PostgreSQL database dump
--

\restrict Omn3Cv9PvDxqPHQ8Ffhx2nyHzFC1Kb3fuo7ROpT7ZJ6PheuNC9JJ510qwWwnKhw

-- Dumped from database version 17.10
-- Dumped by pg_dump version 17.11 (Homebrew)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: legacy_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_attempts (
    id uuid NOT NULL,
    device_hash text NOT NULL,
    local_attempt text NOT NULL,
    question_key text NOT NULL,
    question_version text,
    rubric_version text,
    transcript text,
    transcript_stage integer,
    raw_report jsonb,
    origin_snapshot jsonb NOT NULL,
    media_ref jsonb,
    media_sha text,
    source_digest text NOT NULL,
    recorded_at_exact text,
    source text DEFAULT 'legacy'::text NOT NULL,
    consent_status text DEFAULT 'unknown'::text NOT NULL
);


--
-- Name: legacy_id_map; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_id_map (
    origin text NOT NULL,
    kind text NOT NULL,
    source_id text NOT NULL,
    target_key uuid DEFAULT gen_random_uuid() NOT NULL
);


--
-- Name: legacy_latest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_latest (
    origin text NOT NULL,
    batch_id uuid NOT NULL,
    checked_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: legacy_snapshot_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_snapshot_members (
    batch_id uuid NOT NULL,
    target_key uuid NOT NULL,
    source_digest text NOT NULL
);


--
-- Name: active_legacy_attempts; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.active_legacy_attempts AS
 SELECT a.id,
    a.device_hash,
    a.local_attempt,
    a.question_key,
    a.question_version,
    a.rubric_version,
    a.transcript,
    a.transcript_stage,
    a.raw_report,
    a.origin_snapshot,
    a.media_ref,
    a.media_sha,
    a.source_digest,
    a.recorded_at_exact,
    a.source,
    a.consent_status
   FROM (((public.legacy_attempts a
     JOIN public.legacy_id_map m ON ((m.target_key = a.id)))
     JOIN public.legacy_latest h ON ((h.origin = m.origin)))
     JOIN public.legacy_snapshot_members b ON (((b.batch_id = h.batch_id) AND (b.target_key = a.id) AND (b.source_digest = a.source_digest))));


--
-- Name: attempt_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attempt_media (
    attempt_id uuid NOT NULL,
    asset_id uuid NOT NULL,
    intervals jsonb NOT NULL
);


--
-- Name: attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    item_id uuid NOT NULL,
    account_id uuid NOT NULL,
    question_id text NOT NULL,
    source text NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    token_hash text NOT NULL,
    account_id uuid NOT NULL,
    device_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: blind_judgments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.blind_judgments (
    run_id uuid NOT NULL,
    teacher_id uuid NOT NULL,
    choice text NOT NULL,
    reason text NOT NULL,
    saw_ai_before boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT blind_judgments_choice_check CHECK ((choice = ANY (ARRAY['A'::text, 'B'::text, 'tie'::text])))
);


--
-- Name: candidate_feedback; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.candidate_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    attempt_id uuid,
    report_id uuid,
    finding_id text,
    version_digest text,
    message text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: class_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.class_media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    object_ref jsonb NOT NULL,
    sha256 text NOT NULL,
    byte_length bigint NOT NULL,
    content_type text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    origin text NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    duration_ms integer,
    shared_review_at timestamp with time zone,
    CONSTRAINT class_media_byte_length_check CHECK ((byte_length > 0)),
    CONSTRAINT class_media_duration_ms_check CHECK ((duration_ms > 0))
);


--
-- Name: class_media_scopes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.class_media_scopes (
    media_id uuid NOT NULL,
    case_id uuid NOT NULL
);


--
-- Name: class_segments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.class_segments (
    answer_id uuid NOT NULL,
    media_id uuid NOT NULL,
    start_ms integer NOT NULL,
    end_ms integer NOT NULL,
    CONSTRAINT class_segments_check CHECK ((end_ms > start_ms)),
    CONSTRAINT class_segments_start_ms_check CHECK ((start_ms >= 0))
);


--
-- Name: command_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.command_receipts (
    session_id uuid NOT NULL,
    request_key uuid NOT NULL,
    digest text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: consent_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consent_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid,
    subject_code text,
    purpose text NOT NULL,
    version text NOT NULL,
    evidence text NOT NULL,
    actor_id uuid NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    CONSTRAINT consent_records_check CHECK (((account_id IS NOT NULL) OR (subject_code IS NOT NULL))),
    CONSTRAINT consent_records_purpose_check CHECK ((purpose = ANY (ARRAY['service'::text, 'research'::text, 'public_case'::text])))
);


--
-- Name: credit_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credit_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    amount integer NOT NULL,
    kind text NOT NULL,
    reference text NOT NULL,
    actor_id uuid,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_ledger_check CHECK ((((kind = 'consume'::text) AND (amount < 0)) OR ((kind <> 'consume'::text) AND (amount > 0)))),
    CONSTRAINT credit_ledger_kind_check CHECK ((kind = ANY (ARRAY['welcome'::text, 'test_grant'::text, 'consume'::text])))
);


--
-- Name: credit_reservations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credit_reservations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    account_id uuid NOT NULL,
    generation integer NOT NULL,
    amount integer NOT NULL,
    state text NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    CONSTRAINT credit_reservations_amount_check CHECK ((amount = ANY (ARRAY[1, 3]))),
    CONSTRAINT credit_reservations_generation_check CHECK ((generation > 0)),
    CONSTRAINT credit_reservations_state_check CHECK ((state = ANY (ARRAY['held'::text, 'released'::text, 'settled'::text])))
);


--
-- Name: data_object_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.data_object_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    object_ref jsonb NOT NULL,
    done_at timestamp with time zone,
    error text
);


--
-- Name: data_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.data_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL,
    scope text NOT NULL,
    state text DEFAULT 'requested'::text NOT NULL,
    handler_id uuid,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT data_requests_kind_check CHECK ((kind = ANY (ARRAY['delete'::text, 'inquiry'::text]))),
    CONSTRAINT data_requests_scope_check CHECK ((scope = ANY (ARRAY['practice_materials'::text, 'research_copies'::text, 'all_own_materials'::text])))
);


--
-- Name: decisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.decisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    issue text NOT NULL,
    conclusion text NOT NULL,
    basis text NOT NULL,
    impact text NOT NULL,
    version text NOT NULL,
    revisit text NOT NULL,
    work_id uuid,
    actor_id uuid NOT NULL,
    actor_role text NOT NULL,
    simulated boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.devices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    client_key uuid NOT NULL,
    platform text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: editorial_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editorial_drafts (
    question_id text NOT NULL,
    version_id uuid NOT NULL,
    origin text NOT NULL,
    editor_id uuid NOT NULL,
    parent_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT editorial_drafts_origin_check CHECK ((origin = ANY (ARRAY['chatgpt_manual'::text, 'human'::text, 'deepseek'::text, 'legacy'::text])))
);


--
-- Name: editorial_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editorial_history (
    version_id uuid NOT NULL,
    parent_id uuid,
    origin text NOT NULL,
    editor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: editorial_releases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editorial_releases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    question_id text NOT NULL,
    version_id uuid NOT NULL,
    version_digest text NOT NULL,
    action text NOT NULL,
    reason text NOT NULL,
    simulated boolean NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT editorial_releases_action_check CHECK ((action = ANY (ARRAY['publish'::text, 'withdraw'::text])))
);


--
-- Name: expense_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    occurred date NOT NULL,
    item text NOT NULL,
    amount numeric(14,4) NOT NULL,
    currency text NOT NULL,
    basis text NOT NULL,
    proof text,
    environment text NOT NULL,
    purpose text NOT NULL,
    actor_id uuid NOT NULL,
    simulated boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_entries_amount_check CHECK ((amount >= (0)::numeric)),
    CONSTRAINT expense_entries_basis_check CHECK ((basis = ANY (ARRAY['actual'::text, 'estimate'::text]))),
    CONSTRAINT expense_entries_check CHECK (((basis <> 'actual'::text) OR ((length(TRIM(BOTH FROM proof)) > 0) AND (proof IS NOT NULL)))),
    CONSTRAINT expense_entries_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text))
);


--
-- Name: legacy_anomalies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_anomalies (
    label text NOT NULL,
    recorded_day date NOT NULL,
    duration_seconds integer NOT NULL,
    transcript_stage integer NOT NULL,
    media_confirmed boolean NOT NULL,
    description text NOT NULL,
    origin text NOT NULL,
    legacy_attempt_key text
);


--
-- Name: legacy_devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_devices (
    device_hash text NOT NULL,
    bound_account_id uuid,
    bound_at timestamp with time zone,
    proof_kind text
);


--
-- Name: legacy_issue_work; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_issue_work (
    label text NOT NULL,
    work_id uuid NOT NULL
);


--
-- Name: legacy_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_links (
    id uuid NOT NULL,
    source_table text NOT NULL,
    old_question text,
    old_answer text,
    old_revision text,
    question_key text,
    reference_info jsonb NOT NULL
);


--
-- Name: legacy_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_media (
    id text NOT NULL,
    sha256 text NOT NULL,
    object_ref jsonb NOT NULL,
    byte_length bigint NOT NULL,
    role text NOT NULL
);


--
-- Name: legacy_media_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_media_links (
    target_key uuid NOT NULL,
    source_digest text NOT NULL,
    field text NOT NULL,
    media_sha text NOT NULL
);


--
-- Name: legacy_notebook; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_notebook (
    id uuid NOT NULL,
    kind text NOT NULL,
    question_key text NOT NULL,
    rubric_version text NOT NULL,
    answer_hash text,
    format_version text,
    rubric_hash text,
    body jsonb NOT NULL,
    identity_status text DEFAULT 'unverified'::text NOT NULL,
    source_digest text NOT NULL
);


--
-- Name: legacy_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_records (
    target_key uuid NOT NULL,
    source_digest text NOT NULL,
    batch_id uuid NOT NULL,
    body jsonb NOT NULL,
    seen_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: media_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    upload_id uuid NOT NULL,
    session_id uuid NOT NULL,
    bucket text NOT NULL,
    object_key text NOT NULL,
    version_id text NOT NULL,
    byte_length bigint NOT NULL,
    content_type text NOT NULL,
    duration_ms integer NOT NULL,
    sha256 text NOT NULL,
    object_ref jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_assets_duration_ms_check CHECK ((duration_ms > 0))
);


--
-- Name: migration_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.migration_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_name text NOT NULL,
    source_digest text NOT NULL,
    cutoff text NOT NULL,
    counts jsonb NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: mock_summaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mock_summaries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    generation integer NOT NULL,
    report_ids uuid[] NOT NULL,
    body jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mock_summaries_report_ids_check CHECK ((cardinality(report_ids) = 3))
);


--
-- Name: model_calls; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.model_calls (
    id uuid NOT NULL,
    purpose text NOT NULL,
    run_id uuid,
    session_id uuid,
    generation integer,
    prior_call_id uuid,
    prompt_version text NOT NULL,
    input_hash text NOT NULL,
    requested_model text NOT NULL,
    actual_model text,
    request_object jsonb NOT NULL,
    response_object jsonb,
    status text NOT NULL,
    usage jsonb,
    http_status integer,
    error text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone
);


--
-- Name: practice_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_events (
    id bigint NOT NULL,
    session_id uuid NOT NULL,
    kind text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: practice_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.practice_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.practice_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: practice_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    device_id uuid NOT NULL,
    mode text NOT NULL,
    thinking text NOT NULL,
    state text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    deadline_at timestamp with time zone NOT NULL,
    upload_until timestamp with time zone NOT NULL,
    stopped_at timestamp with time zone,
    recording_at timestamp with time zone,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    generation integer DEFAULT 1 NOT NULL,
    rule_version text NOT NULL,
    source text DEFAULT 'practice'::text NOT NULL,
    parent_attempt_id uuid,
    start_key uuid NOT NULL,
    start_digest text NOT NULL,
    CONSTRAINT practice_sessions_check CHECK (((started_at < deadline_at) AND (upload_until >= started_at))),
    CONSTRAINT practice_sessions_generation_check CHECK ((generation > 0)),
    CONSTRAINT practice_sessions_mode_check CHECK ((mode = ANY (ARRAY['single'::text, 'mock'::text]))),
    CONSTRAINT practice_sessions_thinking_check CHECK ((thinking = ANY (ARRAY['sequential'::text, 'concentrated'::text])))
);


--
-- Name: processing_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.processing_events (
    id bigint NOT NULL,
    session_id uuid NOT NULL,
    run_id uuid,
    generation integer NOT NULL,
    stage text NOT NULL,
    status text NOT NULL,
    detail text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: processing_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.processing_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.processing_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: processing_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.processing_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    generation integer NOT NULL,
    stage text NOT NULL,
    scope_id uuid NOT NULL,
    job_id uuid,
    status text NOT NULL,
    output jsonb,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: product_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    intended_use text NOT NULL,
    price_note text,
    status text DEFAULT 'draft'::text NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT product_drafts_status_check CHECK ((status = 'draft'::text))
);


--
-- Name: question_catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.question_catalog (
    question_id text NOT NULL,
    current_version_id uuid NOT NULL,
    state text NOT NULL,
    CONSTRAINT question_catalog_state_check CHECK ((state = ANY (ARRAY['draft'::text, 'trial'::text, 'published'::text, 'withdrawn'::text])))
);


--
-- Name: question_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.question_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    question_id text NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    category text NOT NULL,
    source jsonb NOT NULL,
    rubric jsonb NOT NULL,
    digest text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT question_versions_version_check CHECK ((version >= 0))
);


--
-- Name: questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.questions (
    id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: recording_boundaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recording_boundaries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    item_id uuid,
    kind text NOT NULL,
    position_ms integer NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT recording_boundaries_kind_check CHECK ((kind = ANY (ARRAY['recording_ready'::text, 'answer_start'::text, 'answer_end'::text, 'cutoff'::text]))),
    CONSTRAINT recording_boundaries_position_ms_check CHECK ((position_ms >= 0))
);


--
-- Name: recovery_manifests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recovery_manifests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    schema_version text NOT NULL,
    object_count integer NOT NULL,
    record_counts jsonb NOT NULL,
    manifest_digest text NOT NULL
);


--
-- Name: report_review_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.report_review_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    work_id uuid NOT NULL,
    report_id uuid,
    core_finding text,
    prior_id uuid,
    original_text text NOT NULL,
    replacement text NOT NULL,
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    attempt_id uuid NOT NULL,
    transcript_id uuid NOT NULL,
    generation integer NOT NULL,
    schema_version text NOT NULL,
    body jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: research_answers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.research_answers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    case_id uuid NOT NULL,
    version_id uuid NOT NULL,
    attempt_id uuid,
    source text NOT NULL,
    stage text NOT NULL,
    parent_id uuid,
    recorded_at timestamp with time zone,
    transcript_id uuid,
    text text,
    segments jsonb,
    transcript_source text,
    reliability text,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT research_answers_source_check CHECK ((source = ANY (ARRAY['app'::text, 'class_recording'::text, 'synthetic'::text, 'archived_simulation'::text]))),
    CONSTRAINT research_answers_stage_check CHECK ((stage = ANY (ARRAY['initial'::text, 'repeat'::text, 'new_question'::text, 'trial'::text])))
);


--
-- Name: research_cases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.research_cases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    code text NOT NULL,
    account_id uuid,
    consent_id uuid,
    device text NOT NULL,
    conditions text NOT NULL,
    held_out boolean DEFAULT false NOT NULL,
    simulated boolean NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    setting text DEFAULT 'unknown'::text NOT NULL,
    CONSTRAINT research_cases_check CHECK ((simulated OR (consent_id IS NOT NULL))),
    CONSTRAINT research_cases_setting_check CHECK ((setting = ANY (ARRAY['independent'::text, 'class'::text, 'unknown'::text])))
);


--
-- Name: research_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.research_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    answer_id uuid NOT NULL,
    version_id uuid NOT NULL,
    kind text NOT NULL,
    state text DEFAULT 'queued'::text NOT NULL,
    requested_by uuid NOT NULL,
    transcript_id uuid,
    source_hash text,
    question_hash text NOT NULL,
    rubric_result jsonb,
    independent_result jsonb,
    blind_order boolean NOT NULL,
    error text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT research_runs_kind_check CHECK ((kind = ANY (ARRAY['trial'::text, 'blind'::text, 'asr'::text])))
);


--
-- Name: research_transcripts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.research_transcripts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    answer_id uuid NOT NULL,
    parent_id uuid,
    source text NOT NULL,
    actor_id uuid,
    text text NOT NULL,
    segments jsonb NOT NULL,
    sha256 text NOT NULL,
    engine jsonb NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: review_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.review_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version_id uuid NOT NULL,
    teacher_id uuid NOT NULL,
    seat text NOT NULL,
    assigned_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT review_assignments_seat_check CHECK ((seat = ANY (ARRAY['teacher1'::text, 'teacher2'::text])))
);


--
-- Name: review_decisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.review_decisions (
    assignment_id uuid NOT NULL,
    version_digest text NOT NULL,
    run_id uuid,
    decision text NOT NULL,
    reason text NOT NULL,
    simulated boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT review_decisions_decision_check CHECK ((decision = ANY (ARRAY['approve'::text, 'revise'::text])))
);


--
-- Name: rubric_proposals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rubric_proposals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    request_id uuid NOT NULL,
    state text DEFAULT 'queued'::text NOT NULL,
    result jsonb,
    model text,
    call_id uuid,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rule_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rule_versions (
    id text NOT NULL,
    settings jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    name text NOT NULL,
    digest text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: session_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    ordinal integer NOT NULL,
    question_id text NOT NULL,
    version_id uuid NOT NULL,
    snapshot jsonb NOT NULL,
    CONSTRAINT session_items_ordinal_check CHECK (((ordinal >= 1) AND (ordinal <= 3)))
);


--
-- Name: staff_archive_examples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_archive_examples (
    answer_id uuid NOT NULL,
    provenance text NOT NULL,
    source_digest text NOT NULL,
    old_payload jsonb NOT NULL
);


--
-- Name: staff_archive_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_archive_media (
    answer_id uuid NOT NULL,
    object_ref jsonb NOT NULL,
    sha256 text NOT NULL,
    duration_ms integer NOT NULL,
    CONSTRAINT staff_archive_media_duration_ms_check CHECK ((duration_ms > 0))
);


--
-- Name: staff_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_audit (
    id bigint NOT NULL,
    actor_id uuid,
    event text NOT NULL,
    entity_id text,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: staff_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.staff_audit ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.staff_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: staff_seed_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_seed_log (
    name text NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: study_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.study_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    label text NOT NULL,
    happened_on date NOT NULL,
    build text NOT NULL,
    question_scope text NOT NULL,
    conditions text NOT NULL,
    actor_id uuid NOT NULL,
    simulated boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: study_observations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.study_observations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    case_id uuid NOT NULL,
    answer_id uuid,
    kind text NOT NULL,
    details text NOT NULL,
    evidence text NOT NULL,
    saw_ai boolean,
    target text,
    report_origin text,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    acceptable text,
    substantive boolean,
    condition_label text,
    conclusion_scope text,
    CONSTRAINT study_observations_acceptable_check CHECK ((acceptable = ANY (ARRAY['acceptable'::text, 'needs_revision'::text, 'uncertain'::text]))),
    CONSTRAINT study_observations_kind_check CHECK ((kind = ANY (ARRAY['intervention'::text, 'learner_words'::text, 'comparison'::text, 'outcome'::text, 'teacher_judgment'::text])))
);


--
-- Name: time_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.time_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    occurred date NOT NULL,
    role text NOT NULL,
    work_id uuid NOT NULL,
    hours numeric(7,2) NOT NULL,
    activity text NOT NULL,
    answer_id uuid,
    actor_id uuid NOT NULL,
    simulated boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT time_entries_hours_check CHECK (((hours > (0)::numeric) AND (hours <= (24)::numeric)))
);


--
-- Name: transcript_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.transcript_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    attempt_id uuid NOT NULL,
    parent_id uuid,
    source text NOT NULL,
    text text NOT NULL,
    sha256 text NOT NULL,
    segments jsonb NOT NULL,
    reliability text NOT NULL,
    engine jsonb NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT transcript_versions_source_check CHECK ((source = ANY (ARRAY['asr'::text, 'technical'::text, 'staff'::text, 'legacy'::text])))
);


--
-- Name: upload_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.upload_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    account_id uuid NOT NULL,
    device_id uuid NOT NULL,
    request_id uuid NOT NULL,
    object_key text NOT NULL,
    content_type text NOT NULL,
    byte_length bigint NOT NULL,
    expected_hash text,
    status text DEFAULT 'upload_authorized'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    arrived_at timestamp with time zone,
    object_ref jsonb,
    version_id text,
    error text,
    receipt uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_checked_at timestamp with time zone,
    CONSTRAINT upload_sessions_byte_length_check CHECK (((byte_length >= 1) AND (byte_length <= 134217728))),
    CONSTRAINT upload_sessions_status_check CHECK ((status = ANY (ARRAY['upload_authorized'::text, 'uploaded_unverified'::text, 'accepted'::text, 'invalid'::text])))
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    username text NOT NULL,
    password_hash text NOT NULL,
    role text NOT NULL,
    simulated boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['candidate'::text, 'pm'::text, 'cto'::text, 'ops'::text, 'teacher1'::text, 'teacher2'::text])))
);


--
-- Name: work_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.work_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    chapter integer NOT NULL,
    owner_id uuid,
    owner_role text NOT NULL,
    collaborators text DEFAULT ''::text NOT NULL,
    verifier_id uuid,
    state text DEFAULT 'open'::text NOT NULL,
    criteria text NOT NULL,
    reproduction text,
    impact text,
    platform text,
    evidence text,
    blocker text,
    next_check date,
    fix_version text,
    verification text,
    feedback_id uuid,
    question_id text,
    answer_id uuid,
    report_id uuid,
    historical_ref text,
    simulation boolean DEFAULT false NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    parent_work_id uuid,
    category text,
    severity text,
    CONSTRAINT work_items_category_check CHECK ((category = ANY (ARRAY['product'::text, 'technical'::text, 'teaching'::text, 'operations'::text, 'privacy'::text]))),
    CONSTRAINT work_items_chapter_check CHECK (((chapter >= 1) AND (chapter <= 11))),
    CONSTRAINT work_items_kind_check CHECK ((kind = ANY (ARRAY['task'::text, 'issue'::text, 'feedback'::text, 'launch'::text]))),
    CONSTRAINT work_items_severity_check CHECK ((severity = ANY (ARRAY['normal'::text, 'major'::text, 'critical'::text]))),
    CONSTRAINT work_items_state_check CHECK ((state = ANY (ARRAY['open'::text, 'claimed'::text, 'in_progress'::text, 'verified'::text, 'closed'::text])))
);


--
-- Name: work_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.work_notes (
    id bigint NOT NULL,
    item_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    action text NOT NULL,
    message text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: work_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.work_notes ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.work_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: attempt_media attempt_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempt_media
    ADD CONSTRAINT attempt_media_pkey PRIMARY KEY (attempt_id);


--
-- Name: attempts attempts_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempts
    ADD CONSTRAINT attempts_item_id_key UNIQUE (item_id);


--
-- Name: attempts attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempts
    ADD CONSTRAINT attempts_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (token_hash);


--
-- Name: blind_judgments blind_judgments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blind_judgments
    ADD CONSTRAINT blind_judgments_pkey PRIMARY KEY (run_id, teacher_id);


--
-- Name: candidate_feedback candidate_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_feedback
    ADD CONSTRAINT candidate_feedback_pkey PRIMARY KEY (id);


--
-- Name: class_media class_media_batch_id_sha256_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_media
    ADD CONSTRAINT class_media_batch_id_sha256_key UNIQUE (batch_id, sha256);


--
-- Name: class_media class_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_media
    ADD CONSTRAINT class_media_pkey PRIMARY KEY (id);


--
-- Name: class_media_scopes class_media_scopes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_media_scopes
    ADD CONSTRAINT class_media_scopes_pkey PRIMARY KEY (media_id, case_id);


--
-- Name: class_segments class_segments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_segments
    ADD CONSTRAINT class_segments_pkey PRIMARY KEY (answer_id);


--
-- Name: command_receipts command_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.command_receipts
    ADD CONSTRAINT command_receipts_pkey PRIMARY KEY (session_id, request_key);


--
-- Name: consent_records consent_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_records
    ADD CONSTRAINT consent_records_pkey PRIMARY KEY (id);


--
-- Name: credit_ledger credit_ledger_account_id_kind_reference_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_account_id_kind_reference_key UNIQUE (account_id, kind, reference);


--
-- Name: credit_ledger credit_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_pkey PRIMARY KEY (id);


--
-- Name: credit_reservations credit_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_reservations
    ADD CONSTRAINT credit_reservations_pkey PRIMARY KEY (id);


--
-- Name: credit_reservations credit_reservations_session_id_generation_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_reservations
    ADD CONSTRAINT credit_reservations_session_id_generation_key UNIQUE (session_id, generation);


--
-- Name: data_object_jobs data_object_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_object_jobs
    ADD CONSTRAINT data_object_jobs_pkey PRIMARY KEY (id);


--
-- Name: data_object_jobs data_object_jobs_request_id_object_ref_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_object_jobs
    ADD CONSTRAINT data_object_jobs_request_id_object_ref_key UNIQUE (request_id, object_ref);


--
-- Name: data_requests data_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_requests
    ADD CONSTRAINT data_requests_pkey PRIMARY KEY (id);


--
-- Name: decisions decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.decisions
    ADD CONSTRAINT decisions_pkey PRIMARY KEY (id);


--
-- Name: devices devices_account_id_client_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_account_id_client_key_key UNIQUE (account_id, client_key);


--
-- Name: devices devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);


--
-- Name: editorial_drafts editorial_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_drafts
    ADD CONSTRAINT editorial_drafts_pkey PRIMARY KEY (question_id);


--
-- Name: editorial_drafts editorial_drafts_version_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_drafts
    ADD CONSTRAINT editorial_drafts_version_id_key UNIQUE (version_id);


--
-- Name: editorial_history editorial_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_history
    ADD CONSTRAINT editorial_history_pkey PRIMARY KEY (version_id);


--
-- Name: editorial_releases editorial_releases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_releases
    ADD CONSTRAINT editorial_releases_pkey PRIMARY KEY (id);


--
-- Name: expense_entries expense_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_entries
    ADD CONSTRAINT expense_entries_pkey PRIMARY KEY (id);


--
-- Name: legacy_anomalies legacy_anomalies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_anomalies
    ADD CONSTRAINT legacy_anomalies_pkey PRIMARY KEY (label);


--
-- Name: legacy_attempts legacy_attempts_device_hash_local_attempt_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_attempts
    ADD CONSTRAINT legacy_attempts_device_hash_local_attempt_key UNIQUE (device_hash, local_attempt);


--
-- Name: legacy_attempts legacy_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_attempts
    ADD CONSTRAINT legacy_attempts_pkey PRIMARY KEY (id);


--
-- Name: legacy_devices legacy_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_devices
    ADD CONSTRAINT legacy_devices_pkey PRIMARY KEY (device_hash);


--
-- Name: legacy_id_map legacy_id_map_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_id_map
    ADD CONSTRAINT legacy_id_map_pkey PRIMARY KEY (origin, kind, source_id);


--
-- Name: legacy_id_map legacy_id_map_target_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_id_map
    ADD CONSTRAINT legacy_id_map_target_key_key UNIQUE (target_key);


--
-- Name: legacy_issue_work legacy_issue_work_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_issue_work
    ADD CONSTRAINT legacy_issue_work_pkey PRIMARY KEY (label);


--
-- Name: legacy_issue_work legacy_issue_work_work_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_issue_work
    ADD CONSTRAINT legacy_issue_work_work_id_key UNIQUE (work_id);


--
-- Name: legacy_latest legacy_latest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_latest
    ADD CONSTRAINT legacy_latest_pkey PRIMARY KEY (origin);


--
-- Name: legacy_links legacy_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_links
    ADD CONSTRAINT legacy_links_pkey PRIMARY KEY (id);


--
-- Name: legacy_media_links legacy_media_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_media_links
    ADD CONSTRAINT legacy_media_links_pkey PRIMARY KEY (target_key, source_digest, field);


--
-- Name: legacy_media legacy_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_media
    ADD CONSTRAINT legacy_media_pkey PRIMARY KEY (id);


--
-- Name: legacy_notebook legacy_notebook_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_notebook
    ADD CONSTRAINT legacy_notebook_pkey PRIMARY KEY (id);


--
-- Name: legacy_records legacy_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_records
    ADD CONSTRAINT legacy_records_pkey PRIMARY KEY (target_key, source_digest);


--
-- Name: legacy_snapshot_members legacy_snapshot_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_snapshot_members
    ADD CONSTRAINT legacy_snapshot_members_pkey PRIMARY KEY (batch_id, target_key);


--
-- Name: media_assets media_assets_bucket_object_key_version_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_bucket_object_key_version_id_key UNIQUE (bucket, object_key, version_id);


--
-- Name: media_assets media_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_pkey PRIMARY KEY (id);


--
-- Name: media_assets media_assets_session_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_session_id_key UNIQUE (session_id);


--
-- Name: media_assets media_assets_upload_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_upload_id_key UNIQUE (upload_id);


--
-- Name: migration_batches migration_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migration_batches
    ADD CONSTRAINT migration_batches_pkey PRIMARY KEY (id);


--
-- Name: migration_batches migration_batches_source_name_source_digest_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migration_batches
    ADD CONSTRAINT migration_batches_source_name_source_digest_key UNIQUE (source_name, source_digest);


--
-- Name: mock_summaries mock_summaries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mock_summaries
    ADD CONSTRAINT mock_summaries_pkey PRIMARY KEY (id);


--
-- Name: mock_summaries mock_summaries_session_id_generation_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mock_summaries
    ADD CONSTRAINT mock_summaries_session_id_generation_key UNIQUE (session_id, generation);


--
-- Name: model_calls model_calls_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.model_calls
    ADD CONSTRAINT model_calls_pkey PRIMARY KEY (id);


--
-- Name: practice_events practice_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_events
    ADD CONSTRAINT practice_events_pkey PRIMARY KEY (id);


--
-- Name: practice_sessions practice_sessions_account_id_start_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_sessions
    ADD CONSTRAINT practice_sessions_account_id_start_key_key UNIQUE (account_id, start_key);


--
-- Name: practice_sessions practice_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_sessions
    ADD CONSTRAINT practice_sessions_pkey PRIMARY KEY (id);


--
-- Name: processing_events processing_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.processing_events
    ADD CONSTRAINT processing_events_pkey PRIMARY KEY (id);


--
-- Name: processing_runs processing_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.processing_runs
    ADD CONSTRAINT processing_runs_pkey PRIMARY KEY (id);


--
-- Name: processing_runs processing_runs_session_id_generation_stage_scope_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.processing_runs
    ADD CONSTRAINT processing_runs_session_id_generation_stage_scope_id_key UNIQUE (session_id, generation, stage, scope_id);


--
-- Name: product_drafts product_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_drafts
    ADD CONSTRAINT product_drafts_pkey PRIMARY KEY (id);


--
-- Name: question_catalog question_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_catalog
    ADD CONSTRAINT question_catalog_pkey PRIMARY KEY (question_id);


--
-- Name: question_versions question_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_pkey PRIMARY KEY (id);


--
-- Name: question_versions question_versions_question_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_question_id_id_key UNIQUE (question_id, id);


--
-- Name: question_versions question_versions_question_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_question_id_version_key UNIQUE (question_id, version);


--
-- Name: questions questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.questions
    ADD CONSTRAINT questions_pkey PRIMARY KEY (id);


--
-- Name: recording_boundaries recording_boundaries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recording_boundaries
    ADD CONSTRAINT recording_boundaries_pkey PRIMARY KEY (id);


--
-- Name: recovery_manifests recovery_manifests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recovery_manifests
    ADD CONSTRAINT recovery_manifests_pkey PRIMARY KEY (id);


--
-- Name: report_review_notes report_review_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_review_notes
    ADD CONSTRAINT report_review_notes_pkey PRIMARY KEY (id);


--
-- Name: reports reports_attempt_id_transcript_id_generation_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_attempt_id_transcript_id_generation_key UNIQUE (attempt_id, transcript_id, generation);


--
-- Name: reports reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_pkey PRIMARY KEY (id);


--
-- Name: research_answers research_answers_case_id_attempt_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_answers
    ADD CONSTRAINT research_answers_case_id_attempt_id_key UNIQUE (case_id, attempt_id);


--
-- Name: research_answers research_answers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_answers
    ADD CONSTRAINT research_answers_pkey PRIMARY KEY (id);


--
-- Name: research_cases research_cases_batch_id_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_cases
    ADD CONSTRAINT research_cases_batch_id_code_key UNIQUE (batch_id, code);


--
-- Name: research_cases research_cases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_cases
    ADD CONSTRAINT research_cases_pkey PRIMARY KEY (id);


--
-- Name: research_runs research_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_runs
    ADD CONSTRAINT research_runs_pkey PRIMARY KEY (id);


--
-- Name: research_transcripts research_transcripts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_transcripts
    ADD CONSTRAINT research_transcripts_pkey PRIMARY KEY (id);


--
-- Name: review_assignments review_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_assignments
    ADD CONSTRAINT review_assignments_pkey PRIMARY KEY (id);


--
-- Name: review_assignments review_assignments_version_id_seat_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_assignments
    ADD CONSTRAINT review_assignments_version_id_seat_key UNIQUE (version_id, seat);


--
-- Name: review_assignments review_assignments_version_id_teacher_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_assignments
    ADD CONSTRAINT review_assignments_version_id_teacher_id_key UNIQUE (version_id, teacher_id);


--
-- Name: review_decisions review_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_decisions
    ADD CONSTRAINT review_decisions_pkey PRIMARY KEY (assignment_id);


--
-- Name: rubric_proposals rubric_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rubric_proposals
    ADD CONSTRAINT rubric_proposals_pkey PRIMARY KEY (id);


--
-- Name: rubric_proposals rubric_proposals_requested_by_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rubric_proposals
    ADD CONSTRAINT rubric_proposals_requested_by_request_id_key UNIQUE (requested_by, request_id);


--
-- Name: rule_versions rule_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rule_versions
    ADD CONSTRAINT rule_versions_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (name);


--
-- Name: session_items session_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_pkey PRIMARY KEY (id);


--
-- Name: session_items session_items_session_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_session_id_id_key UNIQUE (session_id, id);


--
-- Name: session_items session_items_session_id_ordinal_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_session_id_ordinal_key UNIQUE (session_id, ordinal);


--
-- Name: session_items session_items_session_id_question_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_session_id_question_id_key UNIQUE (session_id, question_id);


--
-- Name: staff_archive_examples staff_archive_examples_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_archive_examples
    ADD CONSTRAINT staff_archive_examples_pkey PRIMARY KEY (answer_id);


--
-- Name: staff_archive_media staff_archive_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_archive_media
    ADD CONSTRAINT staff_archive_media_pkey PRIMARY KEY (answer_id);


--
-- Name: staff_audit staff_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_audit
    ADD CONSTRAINT staff_audit_pkey PRIMARY KEY (id);


--
-- Name: staff_seed_log staff_seed_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_seed_log
    ADD CONSTRAINT staff_seed_log_pkey PRIMARY KEY (name);


--
-- Name: study_batches study_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_batches
    ADD CONSTRAINT study_batches_pkey PRIMARY KEY (id);


--
-- Name: study_observations study_observations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_observations
    ADD CONSTRAINT study_observations_pkey PRIMARY KEY (id);


--
-- Name: time_entries time_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_entries
    ADD CONSTRAINT time_entries_pkey PRIMARY KEY (id);


--
-- Name: transcript_versions transcript_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transcript_versions
    ADD CONSTRAINT transcript_versions_pkey PRIMARY KEY (id);


--
-- Name: upload_sessions upload_sessions_account_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_sessions
    ADD CONSTRAINT upload_sessions_account_id_request_id_key UNIQUE (account_id, request_id);


--
-- Name: upload_sessions upload_sessions_object_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_sessions
    ADD CONSTRAINT upload_sessions_object_key_key UNIQUE (object_key);


--
-- Name: upload_sessions upload_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_sessions
    ADD CONSTRAINT upload_sessions_pkey PRIMARY KEY (id);


--
-- Name: upload_sessions upload_sessions_receipt_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_sessions
    ADD CONSTRAINT upload_sessions_receipt_key UNIQUE (receipt);


--
-- Name: upload_sessions upload_sessions_session_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_sessions
    ADD CONSTRAINT upload_sessions_session_id_key UNIQUE (session_id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);


--
-- Name: work_items work_items_feedback_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_feedback_id_key UNIQUE (feedback_id);


--
-- Name: work_items work_items_historical_ref_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_historical_ref_key UNIQUE (historical_ref);


--
-- Name: work_items work_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_pkey PRIMARY KEY (id);


--
-- Name: work_notes work_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_notes
    ADD CONSTRAINT work_notes_pkey PRIMARY KEY (id);


--
-- Name: accounts_history; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX accounts_history ON public.practice_sessions USING btree (account_id, started_at DESC);


--
-- Name: attempt_count; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX attempt_count ON public.attempts USING btree (account_id, question_id);


--
-- Name: auth_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_user_idx ON public.auth_sessions USING btree (account_id);


--
-- Name: boundaries_by_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX boundaries_by_session ON public.recording_boundaries USING btree (session_id, at, position_ms);


--
-- Name: consent_one_account; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX consent_one_account ON public.consent_records USING btree (account_id, purpose) WHERE ((revoked_at IS NULL) AND (account_id IS NOT NULL));


--
-- Name: consent_one_external; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX consent_one_external ON public.consent_records USING btree (subject_code, purpose) WHERE ((revoked_at IS NULL) AND (account_id IS NULL));


--
-- Name: held_by_account; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX held_by_account ON public.credit_reservations USING btree (account_id) WHERE (state = 'held'::text);


--
-- Name: model_calls_by_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX model_calls_by_run ON public.model_calls USING btree (run_id, started_at);


--
-- Name: model_calls_still_open; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX model_calls_still_open ON public.model_calls USING btree (started_at) WHERE (status = 'started'::text);


--
-- Name: one_held_reservation; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX one_held_reservation ON public.credit_reservations USING btree (session_id) WHERE (state = 'held'::text);


--
-- Name: one_open_session; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX one_open_session ON public.practice_sessions USING btree (account_id) WHERE (state = ANY (ARRAY['running'::text, 'awaiting_upload'::text]));


--
-- Name: pending_upload_checks; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_upload_checks ON public.upload_sessions USING btree (last_checked_at NULLS FIRST, expires_at) WHERE (status = 'upload_authorized'::text);


--
-- Name: practice_events_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX practice_events_session ON public.practice_events USING btree (session_id, id);


--
-- Name: processing_by_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX processing_by_session ON public.processing_events USING btree (session_id, id);


--
-- Name: research_answer_case; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX research_answer_case ON public.research_answers USING btree (case_id, created_at);


--
-- Name: transcript_attempt; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX transcript_attempt ON public.transcript_versions USING btree (attempt_id, created_at DESC);


--
-- Name: upload_sessions_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX upload_sessions_pending ON public.upload_sessions USING btree (status, created_at) WHERE (status = ANY (ARRAY['upload_authorized'::text, 'uploaded_unverified'::text]));


--
-- Name: attempt_media attempt_media_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempt_media
    ADD CONSTRAINT attempt_media_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.media_assets(id);


--
-- Name: attempt_media attempt_media_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempt_media
    ADD CONSTRAINT attempt_media_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES public.attempts(id) ON DELETE CASCADE;


--
-- Name: attempts attempts_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempts
    ADD CONSTRAINT attempts_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: attempts attempts_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempts
    ADD CONSTRAINT attempts_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: attempts attempts_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempts
    ADD CONSTRAINT attempts_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: attempts attempts_session_id_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attempts
    ADD CONSTRAINT attempts_session_id_item_id_fkey FOREIGN KEY (session_id, item_id) REFERENCES public.session_items(session_id, id);


--
-- Name: auth_sessions auth_sessions_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: auth_sessions auth_sessions_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: blind_judgments blind_judgments_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blind_judgments
    ADD CONSTRAINT blind_judgments_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.research_runs(id) ON DELETE CASCADE;


--
-- Name: blind_judgments blind_judgments_teacher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blind_judgments
    ADD CONSTRAINT blind_judgments_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES public.users(id);


--
-- Name: candidate_feedback candidate_feedback_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_feedback
    ADD CONSTRAINT candidate_feedback_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES public.attempts(id);


--
-- Name: candidate_feedback candidate_feedback_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_feedback
    ADD CONSTRAINT candidate_feedback_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id);


--
-- Name: candidate_feedback candidate_feedback_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_feedback
    ADD CONSTRAINT candidate_feedback_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.reports(id) ON DELETE SET NULL;


--
-- Name: class_media class_media_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_media
    ADD CONSTRAINT class_media_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: class_media class_media_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_media
    ADD CONSTRAINT class_media_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.study_batches(id);


--
-- Name: class_media_scopes class_media_scopes_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_media_scopes
    ADD CONSTRAINT class_media_scopes_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.research_cases(id);


--
-- Name: class_media_scopes class_media_scopes_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_media_scopes
    ADD CONSTRAINT class_media_scopes_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.class_media(id) ON DELETE CASCADE;


--
-- Name: class_segments class_segments_answer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_segments
    ADD CONSTRAINT class_segments_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.research_answers(id) ON DELETE CASCADE;


--
-- Name: class_segments class_segments_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_segments
    ADD CONSTRAINT class_segments_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.class_media(id);


--
-- Name: command_receipts command_receipts_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.command_receipts
    ADD CONSTRAINT command_receipts_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: consent_records consent_records_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_records
    ADD CONSTRAINT consent_records_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: consent_records consent_records_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_records
    ADD CONSTRAINT consent_records_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: consent_records consent_records_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_records
    ADD CONSTRAINT consent_records_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id);


--
-- Name: credit_ledger credit_ledger_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: credit_ledger credit_ledger_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: credit_reservations credit_reservations_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_reservations
    ADD CONSTRAINT credit_reservations_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: credit_reservations credit_reservations_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_reservations
    ADD CONSTRAINT credit_reservations_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: data_object_jobs data_object_jobs_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_object_jobs
    ADD CONSTRAINT data_object_jobs_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.data_requests(id);


--
-- Name: data_requests data_requests_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_requests
    ADD CONSTRAINT data_requests_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: data_requests data_requests_handler_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_requests
    ADD CONSTRAINT data_requests_handler_id_fkey FOREIGN KEY (handler_id) REFERENCES public.users(id);


--
-- Name: decisions decisions_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.decisions
    ADD CONSTRAINT decisions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: decisions decisions_work_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.decisions
    ADD CONSTRAINT decisions_work_id_fkey FOREIGN KEY (work_id) REFERENCES public.work_items(id);


--
-- Name: devices devices_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: editorial_drafts editorial_drafts_editor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_drafts
    ADD CONSTRAINT editorial_drafts_editor_id_fkey FOREIGN KEY (editor_id) REFERENCES public.users(id);


--
-- Name: editorial_drafts editorial_drafts_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_drafts
    ADD CONSTRAINT editorial_drafts_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.question_versions(id);


--
-- Name: editorial_drafts editorial_drafts_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_drafts
    ADD CONSTRAINT editorial_drafts_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: editorial_drafts editorial_drafts_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_drafts
    ADD CONSTRAINT editorial_drafts_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.question_versions(id);


--
-- Name: editorial_history editorial_history_editor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_history
    ADD CONSTRAINT editorial_history_editor_id_fkey FOREIGN KEY (editor_id) REFERENCES public.users(id);


--
-- Name: editorial_history editorial_history_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_history
    ADD CONSTRAINT editorial_history_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.question_versions(id);


--
-- Name: editorial_history editorial_history_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_history
    ADD CONSTRAINT editorial_history_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.question_versions(id);


--
-- Name: editorial_releases editorial_releases_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_releases
    ADD CONSTRAINT editorial_releases_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: editorial_releases editorial_releases_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_releases
    ADD CONSTRAINT editorial_releases_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: editorial_releases editorial_releases_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_releases
    ADD CONSTRAINT editorial_releases_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.question_versions(id);


--
-- Name: expense_entries expense_entries_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_entries
    ADD CONSTRAINT expense_entries_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: legacy_attempts legacy_attempts_device_hash_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_attempts
    ADD CONSTRAINT legacy_attempts_device_hash_fkey FOREIGN KEY (device_hash) REFERENCES public.legacy_devices(device_hash);


--
-- Name: legacy_attempts legacy_attempts_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_attempts
    ADD CONSTRAINT legacy_attempts_id_fkey FOREIGN KEY (id) REFERENCES public.legacy_id_map(target_key);


--
-- Name: legacy_devices legacy_devices_bound_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_devices
    ADD CONSTRAINT legacy_devices_bound_account_id_fkey FOREIGN KEY (bound_account_id) REFERENCES public.users(id);


--
-- Name: legacy_issue_work legacy_issue_work_label_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_issue_work
    ADD CONSTRAINT legacy_issue_work_label_fkey FOREIGN KEY (label) REFERENCES public.legacy_anomalies(label);


--
-- Name: legacy_issue_work legacy_issue_work_work_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_issue_work
    ADD CONSTRAINT legacy_issue_work_work_id_fkey FOREIGN KEY (work_id) REFERENCES public.work_items(id);


--
-- Name: legacy_latest legacy_latest_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_latest
    ADD CONSTRAINT legacy_latest_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.migration_batches(id);


--
-- Name: legacy_links legacy_links_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_links
    ADD CONSTRAINT legacy_links_id_fkey FOREIGN KEY (id) REFERENCES public.legacy_id_map(target_key);


--
-- Name: legacy_media_links legacy_media_links_media_sha_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_media_links
    ADD CONSTRAINT legacy_media_links_media_sha_fkey FOREIGN KEY (media_sha) REFERENCES public.legacy_media(id);


--
-- Name: legacy_media_links legacy_media_links_target_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_media_links
    ADD CONSTRAINT legacy_media_links_target_key_fkey FOREIGN KEY (target_key) REFERENCES public.legacy_id_map(target_key);


--
-- Name: legacy_media_links legacy_media_links_target_key_source_digest_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_media_links
    ADD CONSTRAINT legacy_media_links_target_key_source_digest_fkey FOREIGN KEY (target_key, source_digest) REFERENCES public.legacy_records(target_key, source_digest);


--
-- Name: legacy_notebook legacy_notebook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_notebook
    ADD CONSTRAINT legacy_notebook_id_fkey FOREIGN KEY (id) REFERENCES public.legacy_id_map(target_key);


--
-- Name: legacy_records legacy_records_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_records
    ADD CONSTRAINT legacy_records_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.migration_batches(id);


--
-- Name: legacy_records legacy_records_target_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_records
    ADD CONSTRAINT legacy_records_target_key_fkey FOREIGN KEY (target_key) REFERENCES public.legacy_id_map(target_key);


--
-- Name: legacy_snapshot_members legacy_snapshot_members_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_snapshot_members
    ADD CONSTRAINT legacy_snapshot_members_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.migration_batches(id);


--
-- Name: legacy_snapshot_members legacy_snapshot_members_target_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_snapshot_members
    ADD CONSTRAINT legacy_snapshot_members_target_key_fkey FOREIGN KEY (target_key) REFERENCES public.legacy_id_map(target_key);


--
-- Name: legacy_snapshot_members legacy_snapshot_members_target_key_source_digest_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_snapshot_members
    ADD CONSTRAINT legacy_snapshot_members_target_key_source_digest_fkey FOREIGN KEY (target_key, source_digest) REFERENCES public.legacy_records(target_key, source_digest);


--
-- Name: media_assets media_assets_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: media_assets media_assets_upload_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_upload_id_fkey FOREIGN KEY (upload_id) REFERENCES public.upload_sessions(id);


--
-- Name: mock_summaries mock_summaries_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mock_summaries
    ADD CONSTRAINT mock_summaries_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: model_calls model_calls_prior_call_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.model_calls
    ADD CONSTRAINT model_calls_prior_call_id_fkey FOREIGN KEY (prior_call_id) REFERENCES public.model_calls(id);


--
-- Name: model_calls model_calls_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.model_calls
    ADD CONSTRAINT model_calls_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: practice_events practice_events_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_events
    ADD CONSTRAINT practice_events_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: practice_sessions practice_sessions_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_sessions
    ADD CONSTRAINT practice_sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: practice_sessions practice_sessions_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_sessions
    ADD CONSTRAINT practice_sessions_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: practice_sessions practice_sessions_parent_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_sessions
    ADD CONSTRAINT practice_sessions_parent_attempt_id_fkey FOREIGN KEY (parent_attempt_id) REFERENCES public.attempts(id);


--
-- Name: practice_sessions practice_sessions_rule_version_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_sessions
    ADD CONSTRAINT practice_sessions_rule_version_fkey FOREIGN KEY (rule_version) REFERENCES public.rule_versions(id);


--
-- Name: processing_events processing_events_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.processing_events
    ADD CONSTRAINT processing_events_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.processing_runs(id);


--
-- Name: processing_events processing_events_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.processing_events
    ADD CONSTRAINT processing_events_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: processing_runs processing_runs_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.processing_runs
    ADD CONSTRAINT processing_runs_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: product_drafts product_drafts_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_drafts
    ADD CONSTRAINT product_drafts_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: question_catalog question_catalog_question_id_current_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_catalog
    ADD CONSTRAINT question_catalog_question_id_current_version_id_fkey FOREIGN KEY (question_id, current_version_id) REFERENCES public.question_versions(question_id, id);


--
-- Name: question_catalog question_catalog_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_catalog
    ADD CONSTRAINT question_catalog_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: question_versions question_versions_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: recording_boundaries recording_boundaries_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recording_boundaries
    ADD CONSTRAINT recording_boundaries_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: recording_boundaries recording_boundaries_session_id_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recording_boundaries
    ADD CONSTRAINT recording_boundaries_session_id_item_id_fkey FOREIGN KEY (session_id, item_id) REFERENCES public.session_items(session_id, id);


--
-- Name: report_review_notes report_review_notes_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_review_notes
    ADD CONSTRAINT report_review_notes_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: report_review_notes report_review_notes_prior_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_review_notes
    ADD CONSTRAINT report_review_notes_prior_id_fkey FOREIGN KEY (prior_id) REFERENCES public.report_review_notes(id);


--
-- Name: report_review_notes report_review_notes_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_review_notes
    ADD CONSTRAINT report_review_notes_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.reports(id) ON DELETE SET NULL;


--
-- Name: report_review_notes report_review_notes_work_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_review_notes
    ADD CONSTRAINT report_review_notes_work_id_fkey FOREIGN KEY (work_id) REFERENCES public.work_items(id);


--
-- Name: reports reports_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES public.attempts(id) ON DELETE CASCADE;


--
-- Name: reports reports_transcript_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_transcript_id_fkey FOREIGN KEY (transcript_id) REFERENCES public.transcript_versions(id);


--
-- Name: research_answers research_answers_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_answers
    ADD CONSTRAINT research_answers_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: research_answers research_answers_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_answers
    ADD CONSTRAINT research_answers_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES public.attempts(id);


--
-- Name: research_answers research_answers_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_answers
    ADD CONSTRAINT research_answers_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.research_cases(id);


--
-- Name: research_answers research_answers_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_answers
    ADD CONSTRAINT research_answers_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.research_answers(id);


--
-- Name: research_answers research_answers_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_answers
    ADD CONSTRAINT research_answers_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.question_versions(id);


--
-- Name: research_cases research_cases_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_cases
    ADD CONSTRAINT research_cases_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: research_cases research_cases_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_cases
    ADD CONSTRAINT research_cases_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: research_cases research_cases_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_cases
    ADD CONSTRAINT research_cases_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.study_batches(id);


--
-- Name: research_cases research_cases_consent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_cases
    ADD CONSTRAINT research_cases_consent_id_fkey FOREIGN KEY (consent_id) REFERENCES public.consent_records(id);


--
-- Name: research_runs research_runs_answer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_runs
    ADD CONSTRAINT research_runs_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.research_answers(id) ON DELETE CASCADE;


--
-- Name: research_runs research_runs_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_runs
    ADD CONSTRAINT research_runs_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: research_runs research_runs_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_runs
    ADD CONSTRAINT research_runs_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.question_versions(id);


--
-- Name: research_transcripts research_transcripts_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_transcripts
    ADD CONSTRAINT research_transcripts_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: research_transcripts research_transcripts_answer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_transcripts
    ADD CONSTRAINT research_transcripts_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.research_answers(id) ON DELETE CASCADE;


--
-- Name: research_transcripts research_transcripts_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_transcripts
    ADD CONSTRAINT research_transcripts_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.research_transcripts(id);


--
-- Name: review_assignments review_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_assignments
    ADD CONSTRAINT review_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id);


--
-- Name: review_assignments review_assignments_teacher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_assignments
    ADD CONSTRAINT review_assignments_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES public.users(id);


--
-- Name: review_assignments review_assignments_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_assignments
    ADD CONSTRAINT review_assignments_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.question_versions(id);


--
-- Name: review_decisions review_decisions_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_decisions
    ADD CONSTRAINT review_decisions_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.review_assignments(id);


--
-- Name: review_decisions review_decisions_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_decisions
    ADD CONSTRAINT review_decisions_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.research_runs(id) ON DELETE SET NULL;


--
-- Name: rubric_proposals rubric_proposals_call_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rubric_proposals
    ADD CONSTRAINT rubric_proposals_call_id_fkey FOREIGN KEY (call_id) REFERENCES public.model_calls(id);


--
-- Name: rubric_proposals rubric_proposals_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rubric_proposals
    ADD CONSTRAINT rubric_proposals_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: rubric_proposals rubric_proposals_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rubric_proposals
    ADD CONSTRAINT rubric_proposals_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.question_versions(id);


--
-- Name: session_items session_items_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: session_items session_items_question_id_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_question_id_version_id_fkey FOREIGN KEY (question_id, version_id) REFERENCES public.question_versions(question_id, id);


--
-- Name: session_items session_items_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: staff_archive_examples staff_archive_examples_answer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_archive_examples
    ADD CONSTRAINT staff_archive_examples_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.research_answers(id) ON DELETE CASCADE;


--
-- Name: staff_archive_media staff_archive_media_answer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_archive_media
    ADD CONSTRAINT staff_archive_media_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.research_answers(id) ON DELETE CASCADE;


--
-- Name: staff_audit staff_audit_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_audit
    ADD CONSTRAINT staff_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: study_batches study_batches_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_batches
    ADD CONSTRAINT study_batches_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: study_observations study_observations_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_observations
    ADD CONSTRAINT study_observations_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: study_observations study_observations_answer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_observations
    ADD CONSTRAINT study_observations_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.research_answers(id) ON DELETE CASCADE;


--
-- Name: study_observations study_observations_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_observations
    ADD CONSTRAINT study_observations_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.research_cases(id);


--
-- Name: time_entries time_entries_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_entries
    ADD CONSTRAINT time_entries_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: time_entries time_entries_answer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_entries
    ADD CONSTRAINT time_entries_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.research_answers(id) ON DELETE SET NULL;


--
-- Name: time_entries time_entries_work_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_entries
    ADD CONSTRAINT time_entries_work_id_fkey FOREIGN KEY (work_id) REFERENCES public.work_items(id);


--
-- Name: transcript_versions transcript_versions_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transcript_versions
    ADD CONSTRAINT transcript_versions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: transcript_versions transcript_versions_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transcript_versions
    ADD CONSTRAINT transcript_versions_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES public.attempts(id) ON DELETE CASCADE;


--
-- Name: transcript_versions transcript_versions_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transcript_versions
    ADD CONSTRAINT transcript_versions_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.transcript_versions(id);


--
-- Name: upload_sessions upload_sessions_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_sessions
    ADD CONSTRAINT upload_sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id);


--
-- Name: upload_sessions upload_sessions_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_sessions
    ADD CONSTRAINT upload_sessions_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.practice_sessions(id);


--
-- Name: work_items work_items_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: work_items work_items_answer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_answer_id_fkey FOREIGN KEY (answer_id) REFERENCES public.research_answers(id) ON DELETE SET NULL;


--
-- Name: work_items work_items_feedback_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_feedback_id_fkey FOREIGN KEY (feedback_id) REFERENCES public.candidate_feedback(id);


--
-- Name: work_items work_items_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id);


--
-- Name: work_items work_items_parent_work_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_parent_work_id_fkey FOREIGN KEY (parent_work_id) REFERENCES public.work_items(id) ON DELETE SET NULL;


--
-- Name: work_items work_items_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: work_items work_items_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.reports(id) ON DELETE SET NULL;


--
-- Name: work_items work_items_verifier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_items
    ADD CONSTRAINT work_items_verifier_id_fkey FOREIGN KEY (verifier_id) REFERENCES public.users(id);


--
-- Name: work_notes work_notes_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_notes
    ADD CONSTRAINT work_notes_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: work_notes work_notes_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_notes
    ADD CONSTRAINT work_notes_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.work_items(id);


--
-- PostgreSQL database dump complete
--

\unrestrict Omn3Cv9PvDxqPHQ8Ffhx2nyHzFC1Kb3fuo7ROpT7ZJ6PheuNC9JJ510qwWwnKhw
