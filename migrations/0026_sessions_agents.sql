-- A sign-in lasts five days (SPEC.md MN-WEB-2). Null: a key made for an agent, which lasts until it is turned off.
ALTER TABLE api_keys ADD COLUMN expires_at INTEGER;

-- Which agents have connected, by the name each gives itself when it does.
CREATE TABLE agents (
  user_id       TEXT NOT NULL REFERENCES users(id),
  key_id        TEXT NOT NULL REFERENCES api_keys(id),
  name          TEXT NOT NULL,
  version       TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  PRIMARY KEY (key_id, name)
);
CREATE INDEX agents_by_user ON agents (user_id, last_seen_at);
