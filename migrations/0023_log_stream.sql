-- How far a run's log has been cut from its old end (SPEC.md "Wider strategy language"), so a reader
-- coming back can be told which steps are gone, not left to think there were none (MN-WL-6).
CREATE TABLE strategy_log_trimmed (
  run_id TEXT PRIMARY KEY,
  up_to  INTEGER NOT NULL
);
CREATE TRIGGER strategy_log_trim AFTER DELETE ON strategy_log
BEGIN
  INSERT INTO strategy_log_trimmed (run_id, up_to) VALUES (OLD.run_id, OLD.id)
  ON CONFLICT (run_id) DO UPDATE SET up_to = MAX(up_to, excluded.up_to);
END;
-- Logs that are full today may have been cut before anyone kept count.
INSERT INTO strategy_log_trimmed (run_id, up_to)
SELECT run_id, MIN(id) - 1 FROM strategy_log GROUP BY run_id HAVING COUNT(*) >= 2000;
