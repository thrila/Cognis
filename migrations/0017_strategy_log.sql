-- What each running strategy did, step by step (SPEC.md "Strategy logs"). `run_id` is a
-- deployment or a token hunt. `written_by` is 'cognis' or the agent that wrote the step.
CREATE TABLE strategy_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id      TEXT NOT NULL,
  at          INTEGER NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('signal', 'decision', 'order', 'fill', 'track', 'limit', 'note')),
  name        TEXT NOT NULL,
  text        TEXT NOT NULL,
  symbol      TEXT,
  bar         INTEGER,
  thread      TEXT,
  signals     TEXT NOT NULL,
  vals        TEXT NOT NULL,
  written_by  TEXT NOT NULL,
  CHECK (written_by = 'cognis' OR kind IN ('signal', 'decision', 'track', 'note'))
);
CREATE INDEX strategy_log_by_run ON strategy_log (run_id, id DESC);
