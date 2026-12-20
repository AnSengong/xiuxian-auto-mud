-- LW-6-B migration draft. Root INTEGRATE copies into schema.sql and registers
-- both tables in REQUIRED_TABLES. This draft is not loaded by production.
CREATE TABLE IF NOT EXISTS shared_creation_publications (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES players(id),
  creation_id TEXT NOT NULL,
  creation_revision INTEGER NOT NULL CHECK (creation_revision BETWEEN 1 AND 20),
  location_id TEXT NOT NULL,
  author_name_at_publish TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active','withdrawn')),
  publication_revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  withdrawn_at INTEGER,
  UNIQUE(owner_id,id),
  FOREIGN KEY(owner_id,creation_id,creation_revision)
    REFERENCES player_creation_versions(owner_id,creation_id,revision),
  CHECK ((state='active' AND publication_revision=1 AND withdrawn_at IS NULL)
      OR (state='withdrawn' AND publication_revision=2 AND withdrawn_at IS NOT NULL AND withdrawn_at>=created_at))
);
CREATE UNIQUE INDEX IF NOT EXISTS shared_creation_active_owner
  ON shared_creation_publications(owner_id) WHERE state='active';
CREATE INDEX IF NOT EXISTS shared_creation_active_location
  ON shared_creation_publications(location_id,state);
CREATE TABLE IF NOT EXISTS shared_creation_operations (
  owner_id TEXT NOT NULL REFERENCES players(id),
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL CHECK (length(fingerprint)=64),
  kind TEXT NOT NULL CHECK (kind IN ('publish','withdraw')),
  publication_id TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  PRIMARY KEY(owner_id,request_id),
  FOREIGN KEY(owner_id,publication_id) REFERENCES shared_creation_publications(owner_id,id)
);
CREATE TRIGGER IF NOT EXISTS shared_creation_operations_no_update
BEFORE UPDATE ON shared_creation_operations BEGIN
  SELECT RAISE(ABORT,'immutable_creation_operation');
END;
CREATE TRIGGER IF NOT EXISTS shared_creation_operations_no_delete
BEFORE DELETE ON shared_creation_operations BEGIN
  SELECT RAISE(ABORT,'immutable_creation_operation');
END;
CREATE TRIGGER IF NOT EXISTS shared_creation_publications_no_delete
BEFORE DELETE ON shared_creation_publications BEGIN
  SELECT RAISE(ABORT,'immutable_creation_publication');
END;
CREATE TRIGGER IF NOT EXISTS shared_creation_publications_transition
BEFORE UPDATE ON shared_creation_publications
WHEN NOT (
  OLD.state='active' AND OLD.publication_revision=1
  AND NEW.state='withdrawn' AND NEW.publication_revision=2
  AND NEW.id=OLD.id AND NEW.owner_id=OLD.owner_id
  AND NEW.creation_id=OLD.creation_id AND NEW.creation_revision=OLD.creation_revision
  AND NEW.location_id=OLD.location_id AND NEW.author_name_at_publish=OLD.author_name_at_publish
  AND NEW.created_at=OLD.created_at AND NEW.withdrawn_at IS NOT NULL AND NEW.withdrawn_at>=OLD.created_at
) BEGIN
  SELECT RAISE(ABORT,'invalid_publication_transition');
END;
