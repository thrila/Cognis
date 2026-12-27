-- Sign-in with Privy: identities may come from it too. SQLite cannot change a CHECK, so the table
-- is built again with the same rows. Nothing refers to it.
CREATE TABLE identities_new (
  provider   TEXT NOT NULL CHECK (provider IN ('github', 'google', 'privy')),
  subject    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id),
  handle     TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
INSERT INTO identities_new (provider, subject, user_id, handle, created_at)
  SELECT provider, subject, user_id, handle, created_at FROM identities;
DROP TABLE identities;
ALTER TABLE identities_new RENAME TO identities;
CREATE INDEX identities_user ON identities(user_id);
