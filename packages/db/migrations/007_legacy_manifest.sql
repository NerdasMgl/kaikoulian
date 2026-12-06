CREATE TABLE legacy_snapshot_members (
  batch_id uuid NOT NULL REFERENCES migration_batches,
  target_key uuid NOT NULL REFERENCES legacy_id_map(target_key), source_digest text NOT NULL,
  PRIMARY KEY(batch_id,target_key),FOREIGN KEY(target_key,source_digest) REFERENCES legacy_records(target_key,source_digest)
);
CREATE TABLE legacy_latest (
  origin text PRIMARY KEY,batch_id uuid NOT NULL REFERENCES migration_batches,checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE legacy_media_links (
  target_key uuid NOT NULL REFERENCES legacy_id_map(target_key), source_digest text NOT NULL, field text NOT NULL,
  media_sha text NOT NULL REFERENCES legacy_media(id), PRIMARY KEY(target_key,source_digest,field),
  FOREIGN KEY(target_key,source_digest) REFERENCES legacy_records(target_key,source_digest)
);
CREATE VIEW active_legacy_attempts AS
 SELECT a.* FROM legacy_attempts a JOIN legacy_id_map m ON m.target_key=a.id
 JOIN legacy_latest h ON h.origin=m.origin JOIN legacy_snapshot_members b ON b.batch_id=h.batch_id AND b.target_key=a.id AND b.source_digest=a.source_digest;
