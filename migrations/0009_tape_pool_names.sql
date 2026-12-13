-- Each tape pool's token symbols and DEX, as the pool picker read them from CoinGecko, so
-- the catalog can name a pool instead of showing its address. Keyed by (tape, pool): a name
-- belongs to one pool on one tape (MN-TR-8). Append-only like the rest of a tape (MN-TR-1):
-- a row is written once and never changed.

CREATE TABLE tape_pool_names (
  tape_id      TEXT NOT NULL REFERENCES tapes(id),
  pool_address TEXT NOT NULL,
  base_symbol  TEXT NOT NULL CHECK (length(base_symbol) BETWEEN 1 AND 100),
  quote_symbol TEXT NOT NULL CHECK (length(quote_symbol) BETWEEN 1 AND 100),
  dex          TEXT NOT NULL CHECK (length(dex) BETWEEN 1 AND 100),
  PRIMARY KEY (tape_id, pool_address)
);
