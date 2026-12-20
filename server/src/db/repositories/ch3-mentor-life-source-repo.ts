import {preparedStatement} from '../prepared-statement.ts';
/** Canonical source/own-task links. Only original host producer transitions may call writers. */
import {getDb} from '../driver.ts';
import {ruleEventRow} from './event-repo.ts';
import {mentorCanonical} from '../../domain/ch3-mentor-profile.ts';
import {createHash} from 'node:crypto';
import type {TaskBinding} from '../../domain/ch3-school-sources.ts';
import type {MentorPublicFact} from '../../domain/ch3-mentor-life.ts';
import {parseMentorReturn,MENTOR_RETURN_REPLY,type MentorReturnRequest} from '../../domain/ch3-mentor-return.ts';
const digest=(v:unknown)=>createHash('sha256').update(mentorCanonical(v)).digest('hex');
/** PGX added one nullable column to world_events. Preserve authenticated pre-migration rows
 * without accepting any changed original field or any non-null disclosure stamp. */
function matchesDigest(value:Record<string,unknown>&{row:Readonly<Record<string,unknown>>},expected:unknown):boolean {
 if(digest(value)===expected)return true;
 if(value.row.pgx_disclosure!==null)return false;
 const {pgx_disclosure:_,...legacyRow}=value.row;
 return digest({...value,row:legacyRow})===expected;
}
export type MentorSource=Omit<MentorPublicFact,'knownBy'>;
export class MentorLifeSourceRepository {
 returnRequest(world:string,npcId:string):MentorReturnRequest|undefined {
  const r=preparedStatement(getDb(),'SELECT body,event_id,digest FROM ch3_mentor_life_returns WHERE world_id=? AND npc_id=?').get(world,npcId);if(!r)return;
  let req:MentorReturnRequest|undefined;try{req=parseMentorReturn(JSON.parse(String(r.body)));}catch{throw Error('corrupt_mentor_return');}const row=ruleEventRow(Number(r.event_id));
  if(!req||req.npcId!==npcId||!row||row.actor!==req.actor||row.audience!=='self'||row.kind!=='sys'||row.text!==MENTOR_RETURN_REPLY||row.tick<req.tick||row.tick>req.until||!matchesDigest({request:req,row:row.raw},r.digest))throw Error('corrupt_mentor_return');return req;
 }
 requestReturn(world:string,req:MentorReturnRequest,eventId:number):void {
  const row=ruleEventRow(eventId);if(!parseMentorReturn(req)||!row||row.actor!==req.actor||row.audience!=='self'||row.kind!=='sys'||row.text!==MENTOR_RETURN_REPLY||row.tick<req.tick||row.tick>req.until)throw Error('invalid_mentor_return_source');
  const old=this.returnRequest(world,req.npcId);if(old&&old.until>=req.tick&&(old.status==='pending'||old.holdUntil!>=req.tick))return;
  preparedStatement(getDb(),'INSERT INTO ch3_mentor_life_returns VALUES(?,?,?,?,?) ON CONFLICT(world_id,npc_id) DO UPDATE SET body=excluded.body,event_id=excluded.event_id,digest=excluded.digest').run(world,req.npcId,mentorCanonical(req),eventId,digest({request:req,row:row.raw}));
 }
 holdReturn(world:string,npcId:string,tick:number):void {
  const req=this.returnRequest(world,npcId);if(!req||req.status!=='pending'||tick>req.until)return;
  const r=preparedStatement(getDb(),'SELECT event_id FROM ch3_mentor_life_returns WHERE world_id=? AND npc_id=?').get(world,npcId)!,row=ruleEventRow(Number(r.event_id))!;
  const next:MentorReturnRequest={...req,status:'holding',holdUntil:Math.min(req.until,tick+2)};
  preparedStatement(getDb(),'UPDATE ch3_mentor_life_returns SET body=?,digest=? WHERE world_id=? AND npc_id=?').run(mentorCanonical(next),digest({request:next,row:row.raw}),world,npcId);
 }
 responded(world:string,npcId:string,eventId:number):boolean {return !!preparedStatement(getDb(),'SELECT 1 FROM ch3_mentor_life_reactions WHERE world_id=? AND npc_id=? AND event_id=?').get(world,npcId,eventId);}
 respond(world:string,npcId:string,eventId:number):void {preparedStatement(getDb(),'INSERT OR IGNORE INTO ch3_mentor_life_reactions VALUES(?,?,?)').run(world,npcId,eventId);}
 has(world:string,key:string):boolean{return !!preparedStatement(getDb(),'SELECT 1 FROM ch3_mentor_life_sources WHERE world_id=? AND source_key=?').get(world,key);}
 public(world:string,key:string,source:MentorSource):void {
  const row=ruleEventRow(source.eventId);
  if(!row||row.actor!==null||(row.audience!=='world'&&row.audience!=='scene')||row.kind!=='sys'||row.loc!==source.location||row.tick!==source.tick||source.audience!=='public')throw Error('invalid_mentor_public_source');
  preparedStatement(getDb(),'INSERT INTO ch3_mentor_life_sources VALUES(?,?,?,?,?)').run(world,key,source.eventId,mentorCanonical(source),digest({source,row:row.raw}));
 }
 recent(world:string,sect:string,tick:number):MentorSource[] {
  const rows=preparedStatement(getDb(),'SELECT event_id,body,event_digest FROM ch3_mentor_life_sources WHERE world_id=? ORDER BY event_id DESC LIMIT 48').all(world);
  return rows.flatMap(r=>{let source:MentorSource;try{source=JSON.parse(String(r.body));}catch{throw Error('corrupt_mentor_public_source');}
   const row=ruleEventRow(Number(r.event_id));if(!row||row.id!==source.eventId||!matchesDigest({source,row:row.raw},r.event_digest)||(row.audience!=='world'&&row.audience!=='scene')||row.actor!==null||row.kind!=='sys'||row.loc!==source.location||row.tick!==source.tick||source.audience!=='public')throw Error('corrupt_mentor_public_source');
   return source.sectId===sect&&source.tick<=tick&&tick-source.tick<=12?[source]:[];
  });
 }
 accept(world:string,b:TaskBinding,eventId:number):void {
  const row=ruleEventRow(eventId);if(!row||row.actor!==b.actor||row.audience!=='self'||row.kind!=='good'||row.raw.memo!==1||row.tick!==b.acceptedTick)throw Error('invalid_mentor_task_acceptance');
  preparedStatement(getDb(),'INSERT INTO ch3_mentor_life_tasks VALUES(?,?,?,?,?,?,?,?)').run(world,b.actor,b.sectId,b.taskSeq,mentorCanonical(b),eventId,digest({binding:b,row:row.raw}),null);
 }
 binding(world:string,actor:string,sect:string,seq:number):TaskBinding|undefined {
  const r=preparedStatement(getDb(),'SELECT body,event_id,event_digest FROM ch3_mentor_life_tasks WHERE world_id=? AND actor=? AND sect_id=? AND seq=?').get(world,actor,sect,seq);if(!r)return;
  const row=ruleEventRow(Number(r.event_id));let b:TaskBinding;try{b=JSON.parse(String(r.body));}catch{throw Error('corrupt_mentor_task_binding');}
  if(!row||row.actor!==actor||row.audience!=='self'||row.tick!==b.acceptedTick||!matchesDigest({binding:b,row:row.raw},r.event_digest)||b.actor!==actor||b.sectId!==sect||b.taskSeq!==seq)throw Error('corrupt_mentor_task_binding');return b;
 }
 deliver(world:string,b:TaskBinding,eventId:number,observerIds:string[]):void {
  const row=ruleEventRow(eventId);if(!row||row.actor!==b.actor||row.audience!=='self'||row.kind!=='good'||row.raw.memo!==1||row.tick<b.acceptedTick)throw Error('invalid_mentor_task_delivery');
  const contact={sectId:b.sectId,key:b.dailyKey,deliveredEventId:eventId,observerIds};
  const body=mentorCanonical({...contact,eventDigest:digest({contact,row:row.raw})});
  const result=preparedStatement(getDb(),'UPDATE ch3_mentor_life_tasks SET delivery=? WHERE world_id=? AND actor=? AND sect_id=? AND seq=? AND delivery IS NULL').run(body,world,b.actor,b.sectId,b.taskSeq);
  if(Number(result.changes)!==1)throw Error('mentor_task_delivery_conflict');
 }
 follow(world:string,actor:string,sect:string,npcId:string):{sectId:string;key:string;deliveredEventId:number;observerIds:string[]}|undefined {
  const rows=preparedStatement(getDb(),'SELECT delivery FROM ch3_mentor_life_tasks WHERE world_id=? AND actor=? AND sect_id=? AND delivery IS NOT NULL ORDER BY seq DESC LIMIT 12').all(world,actor,sect);
  for(const r of rows){const x=JSON.parse(String(r.delivery)),row=ruleEventRow(x.deliveredEventId);
   const {eventDigest,...contact}=x;
   if(!row||row.actor!==actor||row.audience!=='self'||!matchesDigest({contact,row:row.raw},eventDigest)||x.sectId!==sect||!Array.isArray(x.observerIds))throw Error('corrupt_mentor_task_delivery');
   if(x.observerIds.includes(npcId))return {sectId:x.sectId,key:x.key,deliveredEventId:x.deliveredEventId,observerIds:x.observerIds};
  }
 }
}
