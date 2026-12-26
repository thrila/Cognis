-- The leaderboard (SPEC.md "Leaderboard"): validated playbooks their authors chose to show.
-- The rules are never in here, only the results.
CREATE TABLE listings (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  playbook_id  TEXT NOT NULL,
  version      INTEGER NOT NULL,
  proof_id     TEXT NOT NULL REFERENCES playbook_proofs(id),
  title        TEXT NOT NULL,
  author       TEXT NOT NULL,
  about        TEXT NOT NULL,
  -- micro-USDC. Null: the author lets people in by hand, for free.
  price        TEXT,
  -- The author's Solana address, for a paid listing.
  pay_to       TEXT,
  created_at   INTEGER NOT NULL,
  removed_at   INTEGER,
  CHECK ((price IS NULL) = (pay_to IS NULL)),
  FOREIGN KEY (playbook_id, version) REFERENCES playbooks(id, version)
);
CREATE UNIQUE INDEX one_listing_per_playbook ON listings (playbook_id) WHERE removed_at IS NULL;

-- Who may paper trade a listed playbook without seeing its rules (MN-LB-2).
CREATE TABLE listing_access (
  listing_id   TEXT NOT NULL REFERENCES listings(id),
  user_id      TEXT NOT NULL REFERENCES users(id),
  status       TEXT NOT NULL CHECK (status IN ('asked', 'paying', 'granted', 'refused')),
  -- What the person wrote to the author when asking.
  note         TEXT NOT NULL DEFAULT '',
  -- Solana Pay: a one-off address that marks this person's payment.
  reference    TEXT UNIQUE,
  price        TEXT,
  pay_to       TEXT,
  -- One payment opens one door (MN-LB-3).
  signature    TEXT UNIQUE,
  created_at   INTEGER NOT NULL,
  settled_at   INTEGER,
  PRIMARY KEY (listing_id, user_id)
);
CREATE INDEX listing_access_by_user ON listing_access (user_id);
