import {preparedStatement} from '../prepared-statement.ts';
/** Isolated extension repository. The real Event adapter and migration are integration tasks. */
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {NpcPersonality} from '../../domain/types.ts';
import type {SectConfig} from '../../domain/data/sects.ts';
import {mentorCanonical,type MentorProfile} from '../../domain/ch3-mentor-profile.ts';
import {createMentorLifeProfile,parseMentorLifeProfile,planMentorLife,planMentorEncounter,
 type MentorLifeProfile,type MentorLifeContext,type MentorLifePlan,type MentorPair,type MentorPublicFact,type MentorEncounter} from '../../domain/ch3-mentor-life.ts';
const digest=(body:string)=>createHash('sha256').update(body).digest('hex');
const identity=(x:string)=>/^[a-z][a-z0-9_-]{0,95}$/.test(x)&&!['constructor','prototype'].includes(x);
export function installMentorLifeDraft(db:DatabaseSync):void {
 db.exec(fs.readFileSync(new URL('../ch3-mentor-life-draft.sql',import.meta.url),'utf8'));
}
export class MentorLifeDraftRepository {
 private readonly db:DatabaseSync;
 constructor(db:DatabaseSync){this.db=db;}
 private transaction<T>(f:()=>T):T {
  this.db.exec('SAVEPOINT mentor_life_write');
  try {const result=f();this.db.exec('RELEASE mentor_life_write');return result;}
  catch(e){this.db.exec('ROLLBACK TO mentor_life_write');this.db.exec('RELEASE mentor_life_write');throw e;}
 }
 private unpack(row:Record<string,unknown>):unknown {
  if(typeof row.body!=='string'||digest(row.body)!==row.digest)throw Error('corrupt_mentor_life_row');
  try{return JSON.parse(row.body);}catch{throw Error('corrupt_mentor_life_row');}
 }
 get(worldId:string,npcId:string):MentorLifeProfile|undefined {
  const row=preparedStatement(this.db,'SELECT sect_id,body,digest FROM ch3_mentor_life_profiles_draft WHERE world_id=? AND npc_id=?').get(worldId,npcId);
  if(!row)return;const p=parseMentorLifeProfile(this.unpack(row));
  if(!p||p.npcId!==npcId||p.sectId!==row.sect_id)throw Error('corrupt_mentor_life_profile');return p;
 }
 ensure(base:MentorProfile,c:SectConfig,personality:Readonly<NpcPersonality>):MentorLifeProfile {
  const fresh=createMentorLifeProfile(base,c,personality);
  return this.transaction(()=>{
   preparedStatement(this.db,'UPDATE ch3_mentor_life_profiles_draft SET npc_id=npc_id WHERE world_id=? AND npc_id=?').run(base.worldId,fresh.npcId);
   const old=this.get(base.worldId,fresh.npcId);
   if(old){if(mentorCanonical(old)!==mentorCanonical(fresh))throw Error('mentor_life_identity_conflict');return old;}
   const body=mentorCanonical(fresh);
   preparedStatement(this.db,'INSERT INTO ch3_mentor_life_profiles_draft VALUES(?,?,?,?,?)').run(base.worldId,fresh.npcId,fresh.sectId,body,digest(body));return this.get(base.worldId,fresh.npcId)!;
  });
 }
 /** Stores a plan/description only; never applies movement. Old tick cannot replace newer activity. */
 recordActivity(worldId:string,p:MentorLifeProfile,c:SectConfig,x:MentorLifeContext):MentorLifePlan {
  return this.transaction(()=>{
   preparedStatement(this.db,'UPDATE ch3_mentor_life_profiles_draft SET npc_id=npc_id WHERE world_id=? AND npc_id=?').run(worldId,p.npcId);
   this.requireIdentity(worldId,p);
   const plan=planMentorLife(p,c,x),old=this.activity(worldId,p.npcId);
   if(old&&(old.tick>x.tick||old.tick===x.tick&&mentorCanonical(old.plan)!==mentorCanonical(plan)))throw Error('stale_mentor_life_activity');
   const body=mentorCanonical({tick:x.tick,plan});
   preparedStatement(this.db,'INSERT INTO ch3_mentor_life_activity_draft VALUES(?,?,?,?,?) ON CONFLICT(world_id,npc_id) DO UPDATE SET tick=excluded.tick,body=excluded.body,digest=excluded.digest').run(worldId,p.npcId,x.tick,body,digest(body));return plan;
  });
 }
 activity(worldId:string,npcId:string):{tick:number;plan:MentorLifePlan}|undefined {
  const row=preparedStatement(this.db,'SELECT tick,body,digest FROM ch3_mentor_life_activity_draft WHERE world_id=? AND npc_id=?').get(worldId,npcId);
  if(!row)return;const value=this.unpack(row) as {tick:number;plan:MentorLifePlan};
  if(!value||value.tick!==row.tick||!Number.isSafeInteger(value.tick)||value.tick<0||!value.plan||!['stay','move_to'].includes(value.plan.kind)||!/^[a-f0-9]{64}$/.test(value.plan.stateHash))throw Error('corrupt_mentor_life_activity');return value;
 }
 private requireIdentity(worldId:string,p:MentorLifeProfile):void {
  if(!identity(worldId)||mentorCanonical(this.get(worldId,p.npcId))!==mentorCanonical(p))throw Error('unregistered_mentor_life_identity');
 }
 /** Host must resolve canonical committed Event facts; client facts are never authoritative.
  * writeWorld performs the original event/tie write in this same DB transaction. Runtime must
  * separately roll back its in-memory state. No movement, player reward or relation write here.
  */
 commitEncounter(worldId:string,pair:MentorPair,a:MentorLifeProfile,b:MentorLifeProfile,xa:MentorLifeContext,xb:MentorLifeContext,
  committedFact:(eventId:number)=>MentorPublicFact|undefined,writeWorld:(e:MentorEncounter)=>void):MentorEncounter|undefined {
  return this.transaction(()=>{
   preparedStatement(this.db,'UPDATE ch3_mentor_life_profiles_draft SET npc_id=npc_id WHERE world_id=? AND npc_id=?').run(worldId,a.npcId);
   this.requireIdentity(worldId,a);this.requireIdentity(worldId,b);
   const rows=preparedStatement(this.db,'SELECT receipt_id,body,digest FROM ch3_mentor_life_encounters_draft WHERE world_id=?').all(worldId);
   const used=new Set(rows.map(r=>{const value=this.unpack(r) as MentorEncounter;if(!value||value.id!==r.receipt_id)throw Error('corrupt_mentor_life_encounter');return String(r.receipt_id);}));
   const e=planMentorEncounter(pair,a,b,xa,xb,used);if(!e)return;
   const actual=committedFact(e.sourceEventId),supplied=xa.facts.find(f=>f.eventId===e.sourceEventId);
   if(!actual||mentorCanonical(actual)!==mentorCanonical(supplied))throw Error('uncommitted_mentor_life_source');
   const result:unknown=writeWorld(e);
   if(result&&typeof (result as any).then==='function')throw Error('async_mentor_life_world_write');
   const body=mentorCanonical(e);
   preparedStatement(this.db,'INSERT INTO ch3_mentor_life_encounters_draft VALUES(?,?,?,?,?,?,?,?)').run(worldId,e.id,e.sectId,e.a,e.b,e.sourceEventId,body,digest(body));return e;
  });
 }
}
