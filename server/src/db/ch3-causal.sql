-- G7-I additive durable state. Event ids are global; every authority join is scoped to world_id.
CREATE TABLE IF NOT EXISTS ch3_causal_ledgers (
 world_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('relay','help','investigation')),
 revision INTEGER NOT NULL CHECK(revision>=0), body TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(world_id,kind)
);
CREATE TABLE IF NOT EXISTS ch3_causal_sources (
 world_id TEXT NOT NULL,event_id INTEGER NOT NULL,clinic_id TEXT NOT NULL,
 generation INTEGER NOT NULL CHECK(generation>=0),state TEXT NOT NULL CHECK(state IN ('live','pruned','deleted')),
 body TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(world_id,event_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_grants (
 world_id TEXT NOT NULL,grant_id TEXT NOT NULL,source_event_id INTEGER NOT NULL,
 body TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(world_id,grant_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_receipts (
 world_id TEXT NOT NULL,event_id INTEGER NOT NULL,kind TEXT NOT NULL,
 body TEXT NOT NULL,native TEXT NOT NULL,digest TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'live' CHECK(state IN ('live','pruned','deleted')),
 PRIMARY KEY(world_id,event_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_knowledge (
 world_id TEXT NOT NULL,actor_id TEXT NOT NULL,source_event_id INTEGER NOT NULL,
 receipt_event_id INTEGER NOT NULL,learned_tick INTEGER NOT NULL,expires_tick INTEGER NOT NULL,source_version TEXT NOT NULL,
 PRIMARY KEY(world_id,actor_id,source_event_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_results (
 world_id TEXT NOT NULL,actor_id TEXT NOT NULL,event_id INTEGER NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(world_id,actor_id,event_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_requests (
 world_id TEXT NOT NULL,actor_id TEXT NOT NULL,request_id TEXT NOT NULL,
 source_event_id INTEGER NOT NULL,clinic_id TEXT NOT NULL,op TEXT NOT NULL,policy_version TEXT NOT NULL,
 payload TEXT NOT NULL,event_id INTEGER NOT NULL,status TEXT NOT NULL,
 PRIMARY KEY(world_id,actor_id,request_id)
);
CREATE TABLE IF NOT EXISTS ch3_causal_pools (
 world_id TEXT PRIMARY KEY,revision INTEGER NOT NULL CHECK(revision>=0),free_slots INTEGER NOT NULL CHECK(free_slots>=0 AND free_slots<=32)
);
CREATE TABLE IF NOT EXISTS ch3_causal_reservations (
 world_id TEXT NOT NULL,contract_id TEXT NOT NULL,helper_id TEXT NOT NULL,
 PRIMARY KEY(world_id,contract_id),UNIQUE(world_id,helper_id)
);
