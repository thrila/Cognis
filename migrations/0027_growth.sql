-- Visits as daily totals only, and where an account first came from (SPEC.md "Growth numbers").
-- day is the UTC day number (milliseconds / 86400000). Nothing here tells one visitor from another.
CREATE TABLE visits (
  day    INTEGER NOT NULL,
  page   TEXT NOT NULL,
  source TEXT NOT NULL,
  device TEXT NOT NULL,
  count  INTEGER NOT NULL CHECK (count >= 1),
  PRIMARY KEY (day, page, source, device)
);
-- A checked host name, 'direct' or 'other'. Null: signed up before this, or by a client that sends none.
ALTER TABLE users ADD COLUMN first_source TEXT;
