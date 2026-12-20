-- LW-7-B draft: root must integrate into schema.sql and REQUIRED_TABLES.
CREATE TABLE IF NOT EXISTS private_world_instances (
 instance_id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL UNIQUE REFERENCES players(id) ON DELETE RESTRICT,
 schema_version INTEGER NOT NULL CHECK(schema_version=1),
 template_revision TEXT NOT NULL,
 created_at INTEGER NOT NULL CHECK(created_at>0),
 state TEXT NOT NULL CHECK(state IN ('provisioning','ready','stopped','failed')),
 generation INTEGER NOT NULL CHECK(generation>0)
);
CREATE TABLE IF NOT EXISTS private_world_operations (
 owner_id TEXT NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
 request_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 instance_id TEXT NOT NULL REFERENCES private_world_instances(instance_id) ON DELETE RESTRICT,
 receipt TEXT NOT NULL,
 PRIMARY KEY(owner_id,request_id)
);
-- Accepted control saga intent survives a controller crash before host confirmation/receipt.
CREATE TABLE IF NOT EXISTS private_world_control_intents (
 owner_id TEXT NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
 request_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('start','stop','enter')),
 instance_id TEXT NOT NULL REFERENCES private_world_instances(instance_id) ON DELETE RESTRICT,
 expected_generation INTEGER NOT NULL,
 target_generation INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','failed')),
 error TEXT,
 PRIMARY KEY(owner_id,request_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS private_world_one_pending_control ON private_world_control_intents(instance_id) WHERE status='pending';
CREATE TRIGGER IF NOT EXISTS private_world_intent_identity_immutable
BEFORE UPDATE ON private_world_control_intents
WHEN OLD.owner_id<>NEW.owner_id OR OLD.request_id<>NEW.request_id OR OLD.fingerprint<>NEW.fingerprint OR
 OLD.kind<>NEW.kind OR OLD.instance_id<>NEW.instance_id OR OLD.expected_generation<>NEW.expected_generation OR
 OLD.target_generation<>NEW.target_generation OR OLD.status<>'pending' OR NEW.status<>'failed' OR NEW.error IS NOT 'host_failed'
BEGIN SELECT RAISE(ABORT,'private_world_intent_immutable'); END;
CREATE TRIGGER IF NOT EXISTS private_world_intent_preserve_audit
BEFORE DELETE ON private_world_control_intents
WHEN NOT EXISTS(SELECT 1 FROM private_world_operations o WHERE o.owner_id=OLD.owner_id AND o.request_id=OLD.request_id AND o.fingerprint=OLD.fingerprint AND o.instance_id=OLD.instance_id)
BEGIN SELECT RAISE(ABORT,'private_world_intent_preserve_audit'); END;
CREATE TRIGGER IF NOT EXISTS private_world_identity_immutable
BEFORE UPDATE ON private_world_instances
WHEN OLD.instance_id<>NEW.instance_id OR OLD.owner_id<>NEW.owner_id OR
 OLD.schema_version<>NEW.schema_version OR OLD.template_revision<>NEW.template_revision OR OLD.created_at<>NEW.created_at
BEGIN SELECT RAISE(ABORT,'private_world_identity_immutable'); END;
CREATE TRIGGER IF NOT EXISTS private_world_operation_immutable
BEFORE UPDATE ON private_world_operations
BEGIN SELECT RAISE(ABORT,'private_world_operation_immutable'); END;
CREATE TRIGGER IF NOT EXISTS private_world_operation_no_delete
BEFORE DELETE ON private_world_operations
BEGIN SELECT RAISE(ABORT,'private_world_operation_immutable'); END;
