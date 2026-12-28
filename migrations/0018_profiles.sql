-- One private profile per account (SPEC.md "Profiles and portfolio"). Preferences only: no secret column.
CREATE TABLE profiles (
  user_id         TEXT PRIMARY KEY REFERENCES users(id),
  display_name    TEXT NOT NULL,
  timezone        TEXT NOT NULL,
  risk_posture    TEXT NOT NULL CHECK (risk_posture IN ('conservative', 'balanced', 'aggressive')),
  default_program TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
