-- Watches (docs/mvp-spec.md "Watches"): a standing question checked on every live tick.
-- spec_json holds the parsed create_watch input; it is parsed and compiled again on read.
-- A firing sets last_fired_* and fire_id in the same batch that writes its notification, and
-- that notification and its deliveries are written only if fire_id is still theirs, so a
-- watch fires at most once per tick and a recorded firing always has its notification.

CREATE TABLE watches (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  name            TEXT NOT NULL,
  spec_json       TEXT NOT NULL,
  severity        TEXT NOT NULL CHECK (severity IN ('info', 'notable', 'urgent')),
  cooldown_ticks  INTEGER NOT NULL CHECK (cooldown_ticks >= 0),
  expires_at      INTEGER,
  last_fired_tape TEXT,
  last_fired_tick INTEGER,
  last_fired_at   INTEGER,
  fire_id         TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX watches_by_user ON watches (user_id, created_at);
