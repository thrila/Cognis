-- Sign-in with GitHub and Google (docs/CHECKLIST.md section 10).
--
-- identities: one row per provider account, pointing at the user it signs in. Only the
-- provider's stable user id and a display handle are kept; no email, no provider token.
CREATE TABLE identities (
  provider   TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  subject    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id),
  handle     TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX identities_user ON identities(user_id);

-- One row per sign-in attempt: the OAuth state and its PKCE verifier. used_at is set once, by
-- a conditional UPDATE, so a state works only once and only before it expires.
CREATE TABLE oauth_states (
  state      TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  verifier   TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

-- What the callback hands the web app instead of a key: single use, short-lived, stored as a
-- SHA-256 like API keys (MN-API-3).
CREATE TABLE login_tickets (
  ticket_hash TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  provider    TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);
