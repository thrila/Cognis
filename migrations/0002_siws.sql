-- Sign-In With Solana challenges (SPEC.md "Solana anchoring and sign-in"). One row per
-- challenge; used_at is set once, by a conditional UPDATE, so a signature works only once.
CREATE TABLE siws_challenges (
  nonce      TEXT PRIMARY KEY,
  address    TEXT NOT NULL,
  message    TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
