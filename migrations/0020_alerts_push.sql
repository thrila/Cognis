-- Market pattern alerts and push to devices (SPEC.md "Market pattern alerts", "Phone and desktop
-- app (PWA) and push").

-- checked_bar: the newest closed bar this alert has been judged on. A firing sets fired_bar and
-- fire_id in the same batch that writes its notification, as watches do (MN-AL-2, MN-AL-3).
CREATE TABLE alerts (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  name          TEXT NOT NULL,
  symbol        TEXT NOT NULL,
  timeframe     TEXT NOT NULL CHECK (timeframe IN ('5m', '15m', '1h', '4h')),
  pattern_json  TEXT NOT NULL,
  severity      TEXT NOT NULL CHECK (severity IN ('info', 'notable', 'urgent')),
  cooldown_bars INTEGER NOT NULL CHECK (cooldown_bars >= 0),
  sure_json     TEXT NOT NULL,           -- how sure the pattern looked when the alert was made
  checked_bar   INTEGER NOT NULL,
  tried_at      INTEGER NOT NULL DEFAULT 0,
  fired_bar     INTEGER,
  fired_at      INTEGER,
  fired_count   INTEGER NOT NULL DEFAULT 0,
  fire_id       TEXT,
  created_at    INTEGER NOT NULL
);
CREATE INDEX alerts_by_user ON alerts (user_id, created_at);
CREATE INDEX alerts_by_market ON alerts (symbol, timeframe, checked_bar);

-- One row per browser that asked for push. The endpoint is a secret address: only its owner's
-- notifications go to it, and it is never shown.
CREATE TABLE push_devices (
  id         TEXT PRIMARY KEY,           -- SHA-256 of the endpoint
  user_id    TEXT NOT NULL REFERENCES users(id),
  endpoint   TEXT NOT NULL,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  label      TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX push_devices_by_user ON push_devices (user_id, created_at);

-- SQLite cannot widen a CHECK, so the two tables that name channels are copied with 'push' added.
CREATE TABLE deliveries_next (
  notification_id TEXT NOT NULL REFERENCES notifications(id),
  channel         TEXT NOT NULL CHECK (channel IN ('telegram', 'webhook', 'push')),
  status          TEXT NOT NULL CHECK (status IN ('pending', 'claimed', 'sending', 'sent', 'failed')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  token           INTEGER NOT NULL DEFAULT 0,
  holder          TEXT,
  lease_until     INTEGER,
  next_at         INTEGER NOT NULL,
  last_error      TEXT,
  PRIMARY KEY (notification_id, channel)
);
INSERT INTO deliveries_next (notification_id, channel, status, attempts, token, holder, lease_until, next_at, last_error)
  SELECT notification_id, channel, status, attempts, token, holder, lease_until, next_at, last_error FROM deliveries;
DROP TABLE deliveries;
ALTER TABLE deliveries_next RENAME TO deliveries;
CREATE INDEX deliveries_due ON deliveries (status, next_at);

CREATE TABLE channels_next (
  user_id      TEXT NOT NULL REFERENCES users(id),
  kind         TEXT NOT NULL CHECK (kind IN ('telegram', 'webhook', 'push')),
  target       TEXT NOT NULL,
  secret       TEXT,
  min_severity TEXT NOT NULL CHECK (min_severity IN ('info', 'notable', 'urgent')),
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind)
);
INSERT INTO channels_next (user_id, kind, target, secret, min_severity, created_at)
  SELECT user_id, kind, target, secret, min_severity, created_at FROM channels;
DROP TABLE channels;
ALTER TABLE channels_next RENAME TO channels;
