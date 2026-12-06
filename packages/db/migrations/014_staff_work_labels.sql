ALTER TABLE work_items ADD COLUMN category text CHECK(category IN ('product','technical','teaching','operations','privacy'));
ALTER TABLE work_items ADD COLUMN severity text CHECK(severity IN ('normal','major','critical'));
CREATE TABLE report_review_notes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), work_id uuid NOT NULL REFERENCES work_items(id),
 report_id uuid REFERENCES reports(id) ON DELETE SET NULL,
 core_finding text, prior_id uuid REFERENCES report_review_notes(id),
 original_text text NOT NULL, replacement text NOT NULL, reason text NOT NULL, actor_id uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
