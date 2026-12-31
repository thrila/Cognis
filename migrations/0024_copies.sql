-- Copies of a wallet's public Phoenix trades (SPEC.md "Wider strategy language"). There is no mode and
-- no connection here on purpose: a copy is on paper and has nowhere to send an order (MN-WL-4).
-- The whole state is one row, replaced by compare-and-swap on `rev`.
CREATE TABLE copies (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  rules_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'stopping', 'stopped')),
  reason TEXT,
  state_json TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX copies_user ON copies(user_id, created_at);
CREATE INDEX copies_due ON copies(status, next_at);
