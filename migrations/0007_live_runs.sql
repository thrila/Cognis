-- Forward tests: a live run follows a tape while it records. from_tick is the first tick it may
-- see and to_tick the last, set when it finishes. Both null means the whole tape, as for every
-- run before this. The window is part of the run's input, so its report replays exactly (MN-RU-1).
ALTER TABLE runs ADD COLUMN from_tick INTEGER;
ALTER TABLE runs ADD COLUMN to_tick INTEGER;
CREATE INDEX runs_live ON runs(user_id, status) WHERE from_tick IS NOT NULL;
