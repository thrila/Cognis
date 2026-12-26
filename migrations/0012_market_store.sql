-- The last good copy of what Garuda publishes (tiers, markets), so a page can still be drawn
-- when Garuda does not answer (SPEC.md "Market store").
CREATE TABLE venue_copies (
  kind      TEXT PRIMARY KEY CHECK (kind IN ('rules', 'markets')),
  body_json TEXT NOT NULL,
  saved_at  INTEGER NOT NULL
);

-- Closed candles, a page of up to ~900 to a row. Pages of a series never overlap and are never
-- updated (MN-ST-1, MN-ST-2). `data` is the text form in src/core/candle-codec.ts.
CREATE TABLE candle_pages (
  symbol     TEXT NOT NULL,
  timeframe  TEXT NOT NULL CHECK (timeframe IN ('5m', '15m', '1h', '4h')),
  first      INTEGER NOT NULL,
  last       INTEGER NOT NULL,
  bars       INTEGER NOT NULL CHECK (bars > 0),
  data       TEXT NOT NULL,
  PRIMARY KEY (symbol, timeframe, first),
  CHECK (last >= first)
);

-- What has been asked for so far: everything Garuda had in [oldest, newest) is stored.
CREATE TABLE candle_series (
  symbol      TEXT NOT NULL,
  timeframe   TEXT NOT NULL,
  oldest      INTEGER NOT NULL,
  newest      INTEGER NOT NULL,
  -- Pages in a row that came back empty going back in time; at the limit the start is reached.
  empty_pages INTEGER NOT NULL DEFAULT 0,
  checked_at  INTEGER NOT NULL,
  PRIMARY KEY (symbol, timeframe),
  CHECK (newest >= oldest)
);
CREATE INDEX candle_series_by_check ON candle_series (checked_at);
