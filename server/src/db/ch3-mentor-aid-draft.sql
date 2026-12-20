-- Independent draft; G4-I installs this with the original production schema.
CREATE TABLE IF NOT EXISTS ch3_mentor_aid_receipts(
 id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 sect_id TEXT NOT NULL, entitlement_group TEXT NOT NULL,
 source_id TEXT NOT NULL UNIQUE REFERENCES ch3_school_sources(id) ON DELETE CASCADE,
 body TEXT NOT NULL, UNIQUE(player_id,sect_id,entitlement_group)
);
