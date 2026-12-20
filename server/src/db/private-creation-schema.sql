-- LW-5-B migration draft. INTEGRATE must add these tables to schema.sql
-- and REQUIRED_TABLES; this file is not loaded by the production driver yet.
CREATE TABLE IF NOT EXISTS player_creations (
  owner_id TEXT NOT NULL REFERENCES players(id),
  id TEXT NOT NULL,
  head_revision INTEGER NOT NULL CHECK (head_revision BETWEEN 1 AND 20),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (owner_id, id),
  UNIQUE (id)
);

CREATE TABLE IF NOT EXISTS player_creation_versions (
  owner_id TEXT NOT NULL,
  creation_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 20),
  kind TEXT NOT NULL CHECK (kind = 'scene_text'),
  location_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  request_id TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  PRIMARY KEY (owner_id, creation_id, revision),
  UNIQUE (owner_id, request_id),
  FOREIGN KEY (owner_id, creation_id) REFERENCES player_creations(owner_id, id)
);

-- Defence in depth: saved versions are append-only, including for accidental SQL.
CREATE TRIGGER IF NOT EXISTS player_creation_versions_no_update
BEFORE UPDATE ON player_creation_versions BEGIN
  SELECT RAISE(ABORT, 'immutable_creation_version');
END;
CREATE TRIGGER IF NOT EXISTS player_creation_versions_no_delete
BEFORE DELETE ON player_creation_versions BEGIN
  SELECT RAISE(ABORT, 'immutable_creation_version');
END;
