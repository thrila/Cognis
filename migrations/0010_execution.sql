-- Venue execution (SPEC.md "Execution"): playbooks, sealed venue keys,
-- deployments, and what each deployment did.

CREATE TABLE playbooks (
  id          TEXT NOT NULL,
  version     INTEGER NOT NULL CHECK (version >= 1),
  user_id     TEXT NOT NULL REFERENCES users(id),
  name        TEXT NOT NULL,
  symbol      TEXT NOT NULL,
  spec_json   TEXT NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE INDEX playbooks_by_user ON playbooks (user_id, created_at DESC);

-- MN-EX-5: only the sealed key and its last four characters are stored.
CREATE TABLE venue_connections (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  label          TEXT NOT NULL,
  mode           TEXT NOT NULL CHECK (mode IN ('sandbox', 'live')),
  tier           TEXT NOT NULL,
  venue_account  TEXT NOT NULL,
  personal       INTEGER NOT NULL CHECK (personal IN (0, 1)),
  sealed_key     TEXT NOT NULL,
  hint           TEXT NOT NULL CHECK (length(hint) <= 4),
  created_at     INTEGER NOT NULL,
  -- Removing a connection empties sealed_key; the row stays for past deployments.
  removed_at     INTEGER
);
CREATE INDEX venue_connections_by_user ON venue_connections (user_id, created_at);

CREATE TABLE deployments (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  playbook_id       TEXT NOT NULL,
  playbook_version  INTEGER NOT NULL,
  mode              TEXT NOT NULL CHECK (mode IN ('paper', 'sandbox', 'live')),
  connection_id     TEXT REFERENCES venue_connections(id),
  -- The venue's own account id, so two keys for one account still collide below.
  venue_account     TEXT,
  program_json      TEXT NOT NULL,
  policy_json       TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('active', 'stopping', 'stopped', 'passed', 'breached')),
  status_reason     TEXT,
  state_json        TEXT NOT NULL,
  -- One worker at a time; every write names the token it claimed with (MN-EX-3).
  lease_token       TEXT,
  lease_until       INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  ended_at          INTEGER,
  CHECK ((mode = 'paper') = (connection_id IS NULL)),
  CHECK ((mode = 'paper') = (venue_account IS NULL)),
  FOREIGN KEY (playbook_id, playbook_version) REFERENCES playbooks(id, version)
);
CREATE INDEX deployments_by_user ON deployments (user_id, created_at DESC);
CREATE INDEX deployments_running ON deployments (lease_until) WHERE status IN ('active', 'stopping');
-- MN-EX-8: the database itself refuses a second running deployment on one venue account.
CREATE UNIQUE INDEX one_deployment_per_account ON deployments (venue_account) WHERE status IN ('active', 'stopping');

-- An order is written as 'sending' before it is sent and leaves that state once (MN-EX-3).
CREATE TABLE execution_orders (
  id             TEXT PRIMARY KEY,
  deployment_id  TEXT NOT NULL REFERENCES deployments(id),
  kind           TEXT NOT NULL CHECK (kind IN ('open', 'close')),
  side           TEXT NOT NULL CHECK (side IN ('long', 'short')),
  size           TEXT NOT NULL,
  stop           TEXT,
  take           TEXT,
  reason         TEXT NOT NULL,
  balance_before TEXT NOT NULL,
  bar            INTEGER NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('sending', 'filled', 'rejected', 'lost')),
  price          TEXT,
  pnl            TEXT,
  note           TEXT,
  created_at     INTEGER NOT NULL,
  settled_at     INTEGER
);
CREATE INDEX execution_orders_by_deployment ON execution_orders (deployment_id, created_at DESC);
CREATE UNIQUE INDEX one_order_in_flight ON execution_orders (deployment_id) WHERE status = 'sending';

CREATE TABLE execution_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  deployment_id  TEXT NOT NULL REFERENCES deployments(id),
  at             INTEGER NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('started', 'opened', 'closed', 'paused', 'halted', 'rejected', 'unreachable', 'recovered')),
  text           TEXT NOT NULL
);
CREATE INDEX execution_events_by_deployment ON execution_events (deployment_id, id DESC);

CREATE TABLE execution_points (
  deployment_id  TEXT NOT NULL REFERENCES deployments(id),
  at             INTEGER NOT NULL,
  equity         TEXT NOT NULL,
  start_of_day   TEXT NOT NULL,
  PRIMARY KEY (deployment_id, at)
);

-- What a user says about joining a program through Cognis's link. Stated, not verified.
CREATE TABLE program_signups (
  user_id     TEXT NOT NULL REFERENCES users(id),
  venue       TEXT NOT NULL CHECK (venue IN ('garuda')),
  ref_code    TEXT NOT NULL,
  stated_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, venue)
);
