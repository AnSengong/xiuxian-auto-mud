-- CH3-G4-MENTOR-DATA isolated draft ONLY; production registration/migration is G4-I.
CREATE TABLE IF NOT EXISTS ch3_mentor_profiles_draft (
  world_id TEXT NOT NULL, npc_id TEXT NOT NULL, sect_id TEXT NOT NULL, slot TEXT NOT NULL,
  world_seed INTEGER NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(world_id,npc_id), UNIQUE(world_id,sect_id,slot)
);
