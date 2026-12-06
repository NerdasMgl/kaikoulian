CREATE TABLE rubric_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), version_id uuid NOT NULL REFERENCES question_versions(id),
 requested_by uuid NOT NULL REFERENCES users(id), request_id uuid NOT NULL, state text NOT NULL DEFAULT 'queued',
 result jsonb, model text, call_id uuid REFERENCES model_calls(id), error text, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(requested_by,request_id)
);
