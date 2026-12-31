-- The share of equity a run risks per trade, when set below its guardrail (SPEC.md "Sizing shown live, by
-- Kelly"). Null: the guardrail's own. It never raises a trade above the guardrail (MN-KS-1).
ALTER TABLE deployments ADD COLUMN risk_bps INTEGER CHECK (risk_bps IS NULL OR risk_bps BETWEEN 1 AND 200);

-- Paper hedges (SPEC.md "Hedging"). There is no mode and no connection here on purpose: a hedge has
-- nowhere to send an order (MN-HG-1). Money, prices and sizes are whole numbers kept as text.
CREATE TABLE hedges (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  symbol      TEXT NOT NULL,
  side        TEXT NOT NULL CHECK (side IN ('long', 'short')),
  size        TEXT NOT NULL,
  entry       TEXT NOT NULL,
  fee_open    TEXT NOT NULL,
  -- It closes itself when it has lost this much: what the guardrails it shares had left.
  loss_limit  TEXT NOT NULL,
  -- Paid so far; below zero when it was paid to the hedge.
  funding     TEXT NOT NULL,
  mark        TEXT NOT NULL,
  marked_at   INTEGER NOT NULL,
  -- Funding is counted up to here; it waits while the rate cannot be read, and catches up after.
  funded_at   INTEGER NOT NULL,
  pnl         TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  reason      TEXT,
  exit        TEXT,
  -- The person was told that what it covers has closed.
  told        INTEGER NOT NULL DEFAULT 0,
  rev         INTEGER NOT NULL DEFAULT 0,
  next_at     INTEGER NOT NULL,
  opened_at   INTEGER NOT NULL,
  closed_at   INTEGER,
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CHECK ((status = 'closed') = (exit IS NOT NULL))
);
CREATE INDEX hedges_user ON hedges (user_id, opened_at);
CREATE INDEX hedges_due ON hedges (status, next_at);
CREATE UNIQUE INDEX one_open_hedge ON hedges (user_id) WHERE status = 'open';

-- The trades a hedge covers, and the share of it each run's own guardrails answer for (MN-HG-3).
CREATE TABLE hedge_covers (
  hedge_id       TEXT NOT NULL REFERENCES hedges(id),
  deployment_id  TEXT NOT NULL REFERENCES deployments(id),
  trade          TEXT NOT NULL,
  share_bps      INTEGER NOT NULL CHECK (share_bps BETWEEN 0 AND 10000),
  PRIMARY KEY (hedge_id, deployment_id)
);
CREATE INDEX hedge_covers_deployment ON hedge_covers (deployment_id);
