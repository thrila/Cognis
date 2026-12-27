-- Assets a person added to their own list (SPEC.md "Assets"). `ref` is a market's symbol or a token's mint.
CREATE TABLE assets (
  user_id  TEXT NOT NULL REFERENCES users(id),
  kind     TEXT NOT NULL CHECK (kind IN ('perp', 'token')),
  ref      TEXT NOT NULL,
  symbol   TEXT NOT NULL,
  name     TEXT NOT NULL,
  logo     TEXT,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, ref)
);
