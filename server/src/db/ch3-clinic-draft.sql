-- G5 independent schema proposal. Explicit fixture installation only; no production migration.
CREATE TABLE IF NOT EXISTS ch3_clinic_sources_draft (
 world_id TEXT NOT NULL, clinic_id TEXT NOT NULL, world_day INTEGER NOT NULL CHECK(world_day>=1),
 event_id INTEGER NOT NULL UNIQUE CHECK(event_id>0), config_ref TEXT NOT NULL,
 body TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(world_id,clinic_id,world_day),
 FOREIGN KEY(event_id) REFERENCES world_events(id)
);
CREATE TABLE IF NOT EXISTS ch3_clinic_batches_draft (
 world_id TEXT NOT NULL, clinic_id TEXT NOT NULL, world_day INTEGER NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>=0), source_event_id INTEGER NOT NULL UNIQUE, expiry_event_id INTEGER UNIQUE,
 body TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(world_id,clinic_id,world_day),
 FOREIGN KEY(world_id,clinic_id,world_day) REFERENCES ch3_clinic_sources_draft(world_id,clinic_id,world_day),
 FOREIGN KEY(source_event_id) REFERENCES world_events(id),
 FOREIGN KEY(expiry_event_id) REFERENCES world_events(id)
);
CREATE TABLE IF NOT EXISTS ch3_clinic_operations_draft (
 world_id TEXT NOT NULL, clinic_id TEXT NOT NULL, world_day INTEGER NOT NULL,
 actor_id TEXT NOT NULL, request_id TEXT NOT NULL,
 event_id INTEGER NOT NULL UNIQUE CHECK(event_id>0),
 body TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(world_id,clinic_id,world_day,actor_id,request_id),
 FOREIGN KEY(world_id,clinic_id,world_day) REFERENCES ch3_clinic_batches_draft(world_id,clinic_id,world_day),
 FOREIGN KEY(event_id) REFERENCES world_events(id)
);
