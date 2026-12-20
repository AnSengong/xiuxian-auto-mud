import {preparedStatement} from '../prepared-statement.ts';
/** Explicit isolated world-profile draft. No Player SQL, rewards, population or AI side effects. */
import fs from 'node:fs';
import { getDb } from '../driver.ts';
import type { SectConfig } from '../../domain/data/sects.ts';
import { createMentorProfile, parseMentorProfile, mentorCanonical, validateMentorRoster,
  type MentorProfile, type MentorWorld } from '../../domain/ch3-mentor-profile.ts';

export function installMentorProfileDraft(): void {
  getDb().exec(fs.readFileSync(new URL('../ch3-mentor-profiles-draft.sql', import.meta.url), 'utf8'));
}
export class MentorProfileDraftRepository {
  /** Validate/persist an entire admitted roster before callers mutate world or global registries.
   * SAVEPOINT composes with Runtime's outer world transaction and rolls back late slot conflicts. */
  ensureBatch(entries:readonly {world:MentorWorld;c:SectConfig;slot:string;tick:number}[]):MentorProfile[] {
    const db=getDb();db.exec('SAVEPOINT ch3_mentor_roster_creation');
    try {
      const profiles=entries.map(e=>this.ensure(e.world,e.c,e.slot,e.tick));
      db.exec('RELEASE ch3_mentor_roster_creation');return profiles;
    } catch(error) {
      db.exec('ROLLBACK TO ch3_mentor_roster_creation');db.exec('RELEASE ch3_mentor_roster_creation');throw error;
    }
  }
  get(worldId: string, npcId: string): MentorProfile | undefined {
    const row = preparedStatement(getDb(),'SELECT sect_id,slot,world_seed,body FROM ch3_mentor_profiles_draft WHERE world_id=? AND npc_id=?').get(worldId,npcId);
    if (!row) return;
    let p: MentorProfile | undefined;
    try { p = parseMentorProfile(JSON.parse(String(row.body))); } catch { /* preserved corrupt row */ }
    if (!p || p.worldId !== worldId || p.binding.npcId !== npcId || p.sectId !== row.sect_id ||
        p.binding.slot !== row.slot || p.worldSeed !== row.world_seed) throw Error('corrupt_mentor_profile');
    return p;
  }
  /** First successful creator wins, even if another caller supplies later creation tick/config. */
  ensure(world: MentorWorld, c: SectConfig, slot: string, tick: number): MentorProfile {
    const roster = validateMentorRoster(c), b = roster.members.find(x => x.slot === slot);
    if (!b) throw Error('unknown_mentor_slot');
    const draft = createMentorProfile(world,c,slot,tick);
    const db = getDb();
    db.exec('SAVEPOINT ch3_mentor_profile_creation');
    try {
      // Even zero matching rows acquires SQLite's writer lock before the read snapshot.
      // A deferred SELECT followed by INSERT can otherwise fail with SQLITE_BUSY_SNAPSHOT.
      preparedStatement(db,'UPDATE ch3_mentor_profiles_draft SET npc_id=npc_id WHERE world_id=? AND npc_id=?').run(world.id,b.npcId);
      const old = this.get(world.id,b.npcId);
      if (old) {
        if (old.sectId !== c.id || old.binding.slot !== slot || old.worldSeed !== world.seed) throw Error('mentor_identity_conflict');
        db.exec('RELEASE ch3_mentor_profile_creation'); return old;
      }
      const occupied = preparedStatement(db,'SELECT npc_id FROM ch3_mentor_profiles_draft WHERE world_id=? AND sect_id=? AND slot=?').get(world.id,c.id,slot);
      if (occupied) throw Error('mentor_slot_identity_conflict');
      preparedStatement(db,'INSERT INTO ch3_mentor_profiles_draft VALUES(?,?,?,?,?,?)').run(world.id,b.npcId,c.id,slot,world.seed,mentorCanonical(draft));
      const saved = this.get(world.id,b.npcId)!;
      db.exec('RELEASE ch3_mentor_profile_creation'); return saved;
    } catch (e) {
      db.exec('ROLLBACK TO ch3_mentor_profile_creation'); db.exec('RELEASE ch3_mentor_profile_creation'); throw e;
    }
  }
}
