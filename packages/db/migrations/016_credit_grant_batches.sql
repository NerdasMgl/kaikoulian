CREATE TABLE credit_grant_batches (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES users(id),
  account_ids uuid[] NOT NULL CHECK (cardinality(account_ids) BETWEEN 1 AND 100),
  amount integer NOT NULL CHECK (amount BETWEEN 1 AND 10000),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
