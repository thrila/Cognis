-- Validation (SPEC.md "Validation"): one row per run of the loop. Never updated. A live
-- deployment needs one that passed for its exact version, program and guardrails (MN-EX-7).
-- `opened` counts how often the sealed piece was played for a playbook.
CREATE TABLE playbook_proofs (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  playbook_id  TEXT NOT NULL,
  version      INTEGER NOT NULL,
  program      TEXT NOT NULL,
  -- The guardrails with the risk per trade the loop settled on.
  policy_json  TEXT NOT NULL,
  passed       INTEGER NOT NULL CHECK (passed IN (0, 1)),
  opened       INTEGER NOT NULL CHECK (opened IN (0, 1)),
  result_json  TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  CHECK (passed = 0 OR opened = 1),
  FOREIGN KEY (playbook_id, version) REFERENCES playbooks(id, version)
);
CREATE INDEX playbook_proofs_by_version ON playbook_proofs (playbook_id, version, program, created_at DESC);
