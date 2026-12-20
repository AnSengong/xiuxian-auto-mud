-- Explicit isolated installation only. Formal migration belongs to CH3-G4-LIFE-I.
CREATE TABLE IF NOT EXISTS ch3_mentor_life_profiles_draft (
 world_id TEXT NOT NULL, npc_id TEXT NOT NULL, sect_id TEXT NOT NULL,
 body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(world_id,npc_id)
);
CREATE TABLE IF NOT EXISTS ch3_mentor_life_activity_draft (
 world_id TEXT NOT NULL, npc_id TEXT NOT NULL, tick INTEGER NOT NULL CHECK(tick>=0),
 body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(world_id,npc_id),
 FOREIGN KEY(world_id,npc_id) REFERENCES ch3_mentor_life_profiles_draft(world_id,npc_id)
);
CREATE TABLE IF NOT EXISTS ch3_mentor_life_encounters_draft (
 world_id TEXT NOT NULL, receipt_id TEXT NOT NULL, sect_id TEXT NOT NULL,
 a TEXT NOT NULL, b TEXT NOT NULL, source_event_id INTEGER NOT NULL CHECK(source_event_id>0),
 body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(world_id,receipt_id),
 FOREIGN KEY(world_id,a) REFERENCES ch3_mentor_life_profiles_draft(world_id,npc_id),
 FOREIGN KEY(world_id,b) REFERENCES ch3_mentor_life_profiles_draft(world_id,npc_id)
);
