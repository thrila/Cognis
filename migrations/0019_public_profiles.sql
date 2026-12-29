-- Public profiles (SPEC.md "Profiles and portfolio"). Everyone who has a profile stays private.
ALTER TABLE profiles ADD COLUMN handle TEXT;
ALTER TABLE profiles ADD COLUMN bio TEXT NOT NULL DEFAULT '';
ALTER TABLE profiles ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility = 'private' OR (visibility = 'public' AND handle IS NOT NULL));
CREATE UNIQUE INDEX profiles_by_handle ON profiles (handle) WHERE handle IS NOT NULL;

-- A JPEG as base64, already checked and stripped of its metadata. In a table of its own so
-- reading a profile never loads it.
CREATE TABLE profile_pictures (
  user_id     TEXT PRIMARY KEY REFERENCES users(id),
  jpeg        TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);
