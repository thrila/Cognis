-- Studies and findings (SPEC.md "Studies and findings").
-- MN-SD-1: a study version is never updated. A change inserts the next version, so the
-- question, hypothesis, criteria and tape split a run was made under can never move.

CREATE TABLE studies (
  id                  TEXT NOT NULL,
  version             INTEGER NOT NULL CHECK (version >= 1),
  user_id             TEXT NOT NULL REFERENCES users(id),
  question            TEXT NOT NULL,
  hypothesis          TEXT NOT NULL,
  strategies_json     TEXT NOT NULL,  -- JSON array of strategy ids
  criteria_json       TEXT NOT NULL,  -- JSON array of structured criteria
  tuning_tapes_json   TEXT NOT NULL,
  test_tapes_json     TEXT NOT NULL,
  test_scenarios_json TEXT NOT NULL,
  created_at          INTEGER NOT NULL,
  PRIMARY KEY (id, version)
);

-- Which runs belong to which study version, and in which role. A run belongs to at most one.
CREATE TABLE study_runs (
  run_id        TEXT PRIMARY KEY REFERENCES runs(id),
  study_id      TEXT NOT NULL,
  study_version INTEGER NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('tune', 'test')),
  FOREIGN KEY (study_id, study_version) REFERENCES studies(id, version)
);
CREATE INDEX study_runs_by_study ON study_runs (study_id, study_version);

-- Published findings. Never updated; share_id is the unguessable public link (MN-SD-7).
CREATE TABLE findings (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  study_id      TEXT NOT NULL,
  study_version INTEGER NOT NULL,
  share_id      TEXT NOT NULL UNIQUE,
  body_json     TEXT NOT NULL,
  body_hash     TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  FOREIGN KEY (study_id, study_version) REFERENCES studies(id, version)
);
