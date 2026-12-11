-- Gaps in a recording (MN-TR-6): windows the recorder could not fill are facts on the tape,
-- never silence. Append-only like the rest of a tape (MN-TR-1): a gap row is written once,
-- when the gap closes (or when the tape is finished with a gap still open).

CREATE TABLE tape_gaps (
  tape_id   TEXT NOT NULL REFERENCES tapes(id),
  from_tick INTEGER NOT NULL CHECK (from_tick >= 0),
  to_tick   INTEGER NOT NULL,
  reason    TEXT NOT NULL,
  PRIMARY KEY (tape_id, from_tick),
  CHECK (to_tick >= from_tick)
);
