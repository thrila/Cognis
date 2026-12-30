-- Where each saved version stands, kept by the database (SPEC.md "Locked phases").
-- test: may be backtested. validating: being validated. failed: missed, may be validated again.
-- paper: passed, may run on paper or sandbox. live: has been started live.
ALTER TABLE playbooks ADD COLUMN stage TEXT NOT NULL DEFAULT 'test' CHECK (stage IN ('test', 'validating', 'failed', 'paper', 'live'));
-- The program it was last validated on. A passed version trades that one only.
ALTER TABLE playbooks ADD COLUMN stage_program TEXT;

-- Versions from before this change. Standing passes first: the newest validation on their program passed.
UPDATE playbooks SET
  stage = 'failed',
  stage_program = (SELECT program FROM playbook_proofs f WHERE f.playbook_id = playbooks.id AND f.version = playbooks.version ORDER BY f.created_at DESC, f.rowid DESC LIMIT 1)
WHERE EXISTS (SELECT 1 FROM playbook_proofs f WHERE f.playbook_id = playbooks.id AND f.version = playbooks.version);

UPDATE playbooks SET
  stage = 'paper',
  stage_program = (
    SELECT f.program FROM playbook_proofs f WHERE f.playbook_id = playbooks.id AND f.version = playbooks.version AND f.passed = 1
      AND NOT EXISTS (SELECT 1 FROM playbook_proofs l WHERE l.playbook_id = f.playbook_id AND l.version = f.version AND l.program = f.program AND l.rowid > f.rowid AND l.created_at >= f.created_at)
    ORDER BY f.created_at DESC, f.rowid DESC LIMIT 1)
WHERE EXISTS (
  SELECT 1 FROM playbook_proofs f WHERE f.playbook_id = playbooks.id AND f.version = playbooks.version AND f.passed = 1
    AND NOT EXISTS (SELECT 1 FROM playbook_proofs l WHERE l.playbook_id = f.playbook_id AND l.version = f.version AND l.program = f.program AND l.rowid > f.rowid AND l.created_at >= f.created_at));

UPDATE playbooks SET stage = 'live'
WHERE stage = 'paper' AND EXISTS (SELECT 1 FROM deployments d WHERE d.playbook_id = playbooks.id AND d.playbook_version = playbooks.version AND d.mode = 'live');

-- MN-LP-1: a stage moves only along the path, whoever writes it.
CREATE TRIGGER playbooks_stage_path BEFORE UPDATE OF stage ON playbooks
WHEN NOT (
  (OLD.stage IN ('test', 'failed', 'validating') AND NEW.stage = 'validating')
  OR (OLD.stage = 'validating' AND NEW.stage IN ('paper', 'failed'))
  OR (OLD.stage IN ('paper', 'live') AND NEW.stage = 'live'))
BEGIN SELECT RAISE(ABORT, 'stage: not a step on the path'); END;

CREATE TRIGGER playbooks_stage_first BEFORE INSERT ON playbooks WHEN NEW.stage <> 'test'
BEGIN SELECT RAISE(ABORT, 'stage: a new version starts at test'); END;

-- A saved version is what was tested: its rules never change.
CREATE TRIGGER playbooks_fixed BEFORE UPDATE OF id, version, user_id, spec_json ON playbooks
BEGIN SELECT RAISE(ABORT, 'stage: a saved version never changes'); END;

CREATE TRIGGER deployments_need_a_pass BEFORE INSERT ON deployments
WHEN COALESCE((SELECT stage FROM playbooks WHERE id = NEW.playbook_id AND version = NEW.playbook_version), '') NOT IN ('paper', 'live')
BEGIN SELECT RAISE(ABORT, 'stage: this version has not passed validation'); END;

-- Every backtest of a saved version, as it was shown, with what it takes to run it again.
CREATE TABLE playbook_tests (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  playbook_id   TEXT NOT NULL,
  version       INTEGER NOT NULL,
  program       TEXT NOT NULL,
  fingerprint   TEXT NOT NULL,
  -- A few numbers for the list, so it need not read whole results.
  summary_json  TEXT NOT NULL,
  result_json   TEXT NOT NULL,
  -- Null when the record was too long to keep: the result can be read, not replayed.
  record_json   TEXT,
  times         INTEGER NOT NULL DEFAULT 1 CHECK (times >= 1),
  created_at    INTEGER NOT NULL,
  last_at       INTEGER NOT NULL,
  UNIQUE (playbook_id, version, fingerprint),
  FOREIGN KEY (playbook_id, version) REFERENCES playbooks(id, version)
);
CREATE INDEX playbook_tests_by_playbook ON playbook_tests (user_id, playbook_id, last_at DESC);

CREATE TRIGGER playbook_tests_only_while_testing BEFORE INSERT ON playbook_tests
WHEN COALESCE((SELECT stage FROM playbooks WHERE id = NEW.playbook_id AND version = NEW.version), '') <> 'test'
BEGIN SELECT RAISE(ABORT, 'stage: this version is locked'); END;
