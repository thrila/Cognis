-- Token hunts on pump.fun (SPEC.md "Pump.fun"). The whole state is one row, replaced by
-- compare-and-swap on `rev`, so a step is one write (MN-PF-5).
CREATE TABLE hunts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  spec_json TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('paper', 'live')),
  -- Live only: the wallet that signs, and the paper trial that earned it.
  wallet TEXT,
  trial_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'stopping', 'stopped')),
  reason TEXT,
  state_json TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX hunts_user ON hunts(user_id, created_at);
CREATE INDEX hunts_due ON hunts(status, next_at);

CREATE TABLE hunt_trades (
  hunt_id TEXT NOT NULL REFERENCES hunts(id),
  rev INTEGER NOT NULL,
  mint TEXT NOT NULL,
  symbol TEXT NOT NULL,
  cost TEXT NOT NULL,
  proceeds TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER NOT NULL,
  exit TEXT NOT NULL,
  PRIMARY KEY (hunt_id, rev)
);

CREATE TABLE hunt_points (
  hunt_id TEXT NOT NULL REFERENCES hunts(id),
  at INTEGER NOT NULL,
  equity TEXT NOT NULL,
  PRIMARY KEY (hunt_id, at)
);

-- One transaction answers one request, once.
CREATE TABLE hunt_signatures (
  signature TEXT PRIMARY KEY,
  hunt_id TEXT NOT NULL REFERENCES hunts(id),
  ask_id TEXT NOT NULL
);
