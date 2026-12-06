CREATE TABLE meeting_demo_accounts (
  role text PRIMARY KEY CHECK (role IN ('candidate','pm','cto','ops','teacher1','teacher2')),
  account_id uuid NOT NULL UNIQUE REFERENCES users(id)
);
