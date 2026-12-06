ALTER TABLE study_observations
  ADD COLUMN acceptable text CHECK(acceptable IN ('acceptable','needs_revision','uncertain')),
  ADD COLUMN substantive boolean,
  ADD COLUMN condition_label text,
  ADD COLUMN conclusion_scope text;
ALTER TABLE research_cases ADD COLUMN setting text CHECK(setting IN('independent','class','unknown')) NOT NULL DEFAULT 'unknown';
ALTER TABLE work_items ADD COLUMN parent_work_id uuid REFERENCES work_items(id) ON DELETE SET NULL;
