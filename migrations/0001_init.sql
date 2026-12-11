-- Cognis schema, D1 (SQLite). docs/mvp-spec.md "Data model".
-- Amounts that can exceed 2^53 (u64 reserves, micro-USDC, seeds) are TEXT holding a decimal
-- integer, never REAL. Times are INTEGER UTC milliseconds.
-- Each table has exactly one writer: the DAO named after it (src/dao/).

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  wallet_pubkey TEXT UNIQUE,
  created_at    INTEGER NOT NULL
);

-- MN-API-3: only the SHA-256 of a key is stored.
CREATE TABLE api_keys (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  key_hash   TEXT NOT NULL UNIQUE,
  label      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX api_keys_user ON api_keys(user_id);

CREATE TABLE pools (
  address       TEXT PRIMARY KEY,
  dex           TEXT NOT NULL,
  base_mint     TEXT NOT NULL,
  quote_mint    TEXT NOT NULL,
  base_symbol   TEXT NOT NULL,
  quote_symbol  TEXT NOT NULL,
  base_decimals INTEGER NOT NULL,
  fee_bps       INTEGER NOT NULL,
  is_cpmm       INTEGER NOT NULL
);

CREATE TABLE tapes (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  pool_addresses TEXT NOT NULL,          -- JSON array of pool addresses
  tick_seconds   INTEGER NOT NULL,
  started_at     INTEGER NOT NULL,
  ended_at       INTEGER,
  status         TEXT NOT NULL CHECK (status IN ('recording', 'done')),
  r2_key         TEXT                    -- set when the finished tape is written to R2
);

-- One row per tick: the canonical JSON of a TapeFrame (src/core/tape.ts).
CREATE TABLE tape_frames (
  tape_id    TEXT NOT NULL REFERENCES tapes(id),
  tick       INTEGER NOT NULL,
  ts         INTEGER NOT NULL,
  frame_json TEXT NOT NULL,
  PRIMARY KEY (tape_id, tick)
);

-- MN-TR-5: one row per swap. The key includes swap_index so two swaps in one transaction
-- are both kept (spec/tla/TapeDedupe.tla). Written only with INSERT ... ON CONFLICT DO NOTHING.
CREATE TABLE trades (
  tape_id      TEXT NOT NULL REFERENCES tapes(id),
  pool_address TEXT NOT NULL,
  tx_hash      TEXT NOT NULL,
  swap_index   INTEGER NOT NULL,
  ts           INTEGER NOT NULL,
  side         TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  amount_base  TEXT NOT NULL,
  amount_quote TEXT NOT NULL,
  price_usd    TEXT NOT NULL,
  PRIMARY KEY (tape_id, pool_address, tx_hash, swap_index)
);
CREATE INDEX trades_tick ON trades(tape_id, pool_address, ts);

-- MN-ST-4 / scenarios: versions are never edited; an edit inserts the next version.
CREATE TABLE scenarios (
  id          TEXT NOT NULL,
  version     INTEGER NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id),
  name        TEXT NOT NULL,
  shocks_json TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE INDEX scenarios_user ON scenarios(user_id);

CREATE TABLE strategies (
  id         TEXT NOT NULL,
  version    INTEGER NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id),
  name       TEXT NOT NULL,
  spec_json  TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE INDEX strategies_user ON strategies(user_id);

-- MN-RU-3: (user_id, idempotency_key) is unique, so two starts with one key make one row.
CREATE TABLE runs (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  strategy_id       TEXT NOT NULL,
  strategy_version  INTEGER NOT NULL,
  scenario_id       TEXT,
  scenario_version  INTEGER,
  preset            TEXT,
  tape_id           TEXT NOT NULL,
  seed              TEXT NOT NULL,
  settings_json     TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed', 'archived')),
  idempotency_key   TEXT,
  report_json       TEXT,
  report_hash       TEXT,
  error             TEXT,
  devnet_tx         TEXT,
  created_at        INTEGER NOT NULL,
  finished_at       INTEGER,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX runs_user ON runs(user_id, created_at);
CREATE INDEX runs_lineage ON runs(user_id, strategy_id, tape_id, scenario_id);
