import {preparedStatement} from '../prepared-statement.ts';
/** Explicit isolated draft. Never installed by the production driver or Action Gateway. */
import fs from 'node:fs';
import { getDb } from '../driver.ts';
import type { Player } from '../../domain/types.ts';
import type { SectConfig } from '../../domain/data/sects.ts';
import { validateSchool,schoolProvider,schoolCourse,type SchoolConfig } from '../../domain/data/ch3-school.ts';
import { mentorProfileRef } from '../../domain/ch3-mentor-profile.ts';
import { MentorProfileDraftRepository } from './ch3-mentor-profile-draft-repo.ts';
import { parseInner,emptyInner,hasInnerProof,innerSourceRefusal,type InnerRecord } from '../../domain/ch3-inner.ts';
import { parseMentor,parseMentorContract,emptyMentor,type MentorRecord,type MentorContract } from '../../domain/ch3-mentor-contract.ts';
import { parseLesson,type LessonRecord } from '../../domain/ch3-mentor-lessons.ts';
import { parseSchoolSource,type SchoolSource } from '../../domain/ch3-school-types.ts';
const canonical=(v:unknown):string=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const decode=(s:unknown):unknown=>{if(typeof s!=='string')throw Error('corrupt_draft_json');try{return JSON.parse(s);}catch{throw Error('corrupt_draft_json');}};
export function installSchoolDraft():void {getDb().exec(fs.readFileSync(new URL('../ch3-school-draft.sql',import.meta.url),'utf8'));}
export class SchoolDraftRepository {
  /** Savepoints compose with a future host-owned transaction; no async callback is accepted. */
  atomic<T>(fn:()=>T):T {const db=getDb();db.exec('SAVEPOINT ch3_school_draft');try{const r=fn();if(r&&typeof (r as any).then==='function')throw Error('async_draft_transaction');db.exec('RELEASE ch3_school_draft');return r;}catch(e){db.exec('ROLLBACK TO ch3_school_draft');db.exec('RELEASE ch3_school_draft');throw e;}}
  putSource(raw:unknown):SchoolSource {const s=parseSchoolSource(raw);if(!s)throw Error('invalid_source');const db=getDb(),body=canonical(s),old=preparedStatement(db,'SELECT body FROM ch3_school_sources WHERE id=?').get(s.id);if(old){if(old.body!==body)throw Error('source_immutable');return s;}preparedStatement(db,'INSERT INTO ch3_school_sources VALUES(?,?,?,?)').run(s.id,s.actor,s.sectId,body);return s;}
  source(id:string):SchoolSource|undefined {const row=preparedStatement(getDb(),'SELECT player_id,sect_id,body FROM ch3_school_sources WHERE id=?').get(id);if(!row)return;const s=parseSchoolSource(decode(row.body));if(!s||s.id!==id||s.actor!==row.player_id||s.sectId!==row.sect_id)throw Error('corrupt_source');return s;}
  inner(p:Player,c:SectConfig):InnerRecord {const row=preparedStatement(getDb(),'SELECT revision,body FROM ch3_inner_records WHERE player_id=? AND sect_id=?').get(p.id,c.id);if(!row)return emptyInner(p,c);const r=parseInner(decode(row.body),p.id,c.id);if(!r||r.revision!==row.revision)throw Error('corrupt_inner_record');return r;}
  mentor(p:Player,c:SectConfig):MentorRecord {const row=preparedStatement(getDb(),'SELECT revision,body FROM ch3_mentor_records WHERE player_id=? AND sect_id=?').get(p.id,c.id);if(!row)return emptyMentor(p,c);const r=parseMentor(decode(row.body),p.id,c.id);if(!r||r.revision!==row.revision)throw Error('corrupt_mentor_record');if(r.contract){const saved=preparedStatement(getDb(),'SELECT body FROM ch3_mentor_contracts WHERE id=? AND player_id=? AND sect_id=?').get(r.contract.id,p.id,c.id);if(!saved||saved.body!==canonical(r.contract))throw Error('corrupt_contract_binding');}return r;}
  effective(actor:string):MentorContract|undefined {const row=preparedStatement(getDb(),'SELECT id,sect_id,body FROM ch3_mentor_contracts WHERE player_id=? AND active=1').get(actor);if(!row)return;const c=parseMentorContract(decode(row.body),actor,String(row.sect_id));if(!c||c.id!==row.id||c.endedTick!==undefined)throw Error('corrupt_effective_contract');return c;}
  /** Historical completion remains personal evidence after ending or replacing a contract. */
  historicalContract(id:string,actor:string,sect:string):MentorContract|undefined {
    const row=preparedStatement(getDb(),'SELECT id,active,body FROM ch3_mentor_contracts WHERE id=? AND player_id=? AND sect_id=?').get(id,actor,sect);if(!row)return;
    const c=parseMentorContract(decode(row.body),actor,sect);
    if(!c||c.id!==id||Number(row.active)!==(c.endedTick===undefined?1:0))throw Error('corrupt_historical_contract');return c;
  }
  lesson(id:string,actor:string,sect:string):LessonRecord|undefined {const row=preparedStatement(getDb(),'SELECT revision,body FROM ch3_mentor_lessons WHERE id=? AND player_id=? AND sect_id=?').get(id,actor,sect);if(!row)return;const r=parseLesson(decode(row.body),actor,sect);if(!r||r.id!==id||r.revision!==row.revision)throw Error('corrupt_lesson_record');return r;}
  private update(table:'ch3_inner_records'|'ch3_mentor_records',before:InnerRecord|MentorRecord,after:InnerRecord|MentorRecord) {
    const db=getDb(),old=preparedStatement(db,'SELECT revision,body FROM '+table+' WHERE player_id=? AND sect_id=?').get(after.actor,after.sectId);
    if(old&&old.body!==canonical(before)||!old&&before.revision!==0)throw Error('stale_draft_revision');
    if(after.revision===before.revision){if(canonical(before)!==canonical(after))throw Error('unchanged_revision_mutated');return;}
    if(after.revision!==before.revision+1)throw Error('invalid_revision_step');
    if(old)preparedStatement(db,'UPDATE '+table+' SET revision=?,body=? WHERE player_id=? AND sect_id=? AND revision=?').run(after.revision,canonical(after),after.actor,after.sectId,before.revision);
    else preparedStatement(db,'INSERT INTO '+table+' VALUES(?,?,?,?)').run(after.actor,after.sectId,after.revision,canonical(after));
  }
  saveInner(p:Player,c:SectConfig,k:SchoolConfig,before:InnerRecord,after:InnerRecord):void {this.atomic(()=>{
    if(!parseInner(before,p.id,c.id)||!parseInner(after,p.id,c.id))throw Error('invalid_inner_record');const sourceId=after.assessment?.sourceId;
    if(sourceId){const src=this.source(sourceId);if(!src||src.actor!==p.id||src.sectId!==c.id||src.bindingId!==after.assessment!.id||innerSourceRefusal(after.assessment!,p,c,k,src))throw Error('missing_bound_source');}
    if(after.promotion&&!hasInnerProof(p,c,k,after,this.source(after.promotion.sourceId)))throw Error('invalid_inner_proof');
    this.update('ch3_inner_records',before,after);
    if(after.promotion){const old=preparedStatement(getDb(),'SELECT body FROM ch3_inner_promotions WHERE player_id=? AND sect_id=?').get(p.id,c.id);if(old){if(old.body!==canonical(after.promotion))throw Error('promotion_immutable');}else preparedStatement(getDb(),'INSERT INTO ch3_inner_promotions VALUES(?,?,?,?)').run(p.id,c.id,after.promotion.sourceId,canonical(after.promotion));}
  });}
  private requireInner(p:Player,c:SectConfig,k:SchoolConfig) {const r=this.inner(p,c);if(!r.promotion||!hasInnerProof(p,c,k,r,this.source(r.promotion.sourceId)))throw Error('own_inner_proof_required');const row=preparedStatement(getDb(),'SELECT body FROM ch3_inner_promotions WHERE player_id=? AND sect_id=?').get(p.id,c.id);if(!row||row.body!==canonical(r.promotion))throw Error('missing_promotion_row');}
  saveMentor(p:Player,c:SectConfig,k:SchoolConfig,before:MentorRecord,after:MentorRecord):void {this.atomic(()=>{
    validateSchool(c,k);if(!parseMentor(before,p.id,c.id)||!parseMentor(after,p.id,c.id))throw Error('invalid_mentor_record');this.requireInner(p,c,k);
    const active=after.contract;if(active&&active.endedTick===undefined){const m=k.mentors.find(x=>x.key===active.mentorKey);if(!m||active.mentorId!==schoolProvider(c,m).id||active.profileRef!==schoolProvider(c,m).profileRef)throw Error('contract_profile_mismatch');
      if(m.kind==='independent'){const saved=new MentorProfileDraftRepository().get(m.profile.worldId,active.mentorId);if(!saved||mentorProfileRef(saved)!==active.profileRef)throw Error('missing_bound_profile');}}
    this.update('ch3_mentor_records',before,after);
    const b=before.contract,z=after.contract;if(b){const saved=preparedStatement(getDb(),'SELECT body FROM ch3_mentor_contracts WHERE id=? AND player_id=? AND sect_id=?').get(b.id,p.id,c.id);if(!saved||saved.body!==canonical(b)||!z)throw Error('corrupt_contract_binding');}
    if(z){if(b?.id===z.id){if(canonical(b)!==canonical(z)){if(b.endedTick!==undefined||z.endedTick===undefined||canonical({...b,endedTick:z.endedTick})!==canonical(z))throw Error('contract_history_immutable');preparedStatement(getDb(),'UPDATE ch3_mentor_contracts SET active=?,body=? WHERE id=? AND player_id=?').run(0,canonical(z),z.id,p.id);}}
      else preparedStatement(getDb(),'INSERT INTO ch3_mentor_contracts VALUES(?,?,?,?,?,?)').run(z.id,z.actor,z.sectId,z.invitationId,z.endedTick===undefined?1:0,canonical(z));}
  });}
  saveLesson(p:Player,c:SectConfig,k:SchoolConfig,before:LessonRecord|undefined,after:LessonRecord):void {this.atomic(()=>{
    validateSchool(c,k);if(!parseLesson(after,p.id,c.id)||before&&!parseLesson(before,p.id,c.id))throw Error('invalid_lesson_record');this.requireInner(p,c,k);const contract=this.effective(p.id);if(!contract||contract.id!==after.contractId||contract.sectId!==c.id)throw Error('effective_contract_required');
    const mentor=k.mentors.find(x=>x.key===contract.mentorKey);if(!mentor||contract.mentorId!==schoolProvider(c,mentor).id||contract.profileRef!==schoolProvider(c,mentor).profileRef||!schoolCourse(mentor,after.lessonKey))throw Error('lesson_profile_mismatch');
    if(mentor.kind==='independent'){const saved=new MentorProfileDraftRepository().get(mentor.profile.worldId,contract.mentorId);if(!saved||mentorProfileRef(saved)!==contract.profileRef)throw Error('missing_bound_profile');}
    const old=this.lesson(after.id,p.id,c.id);if(canonical(old)!==canonical(before))throw Error('stale_draft_revision');
    if(before&&after.revision===before.revision){if(canonical(before)!==canonical(after))throw Error('unchanged_revision_mutated');return;}
    if(after.revision!==(before?.revision??0)+1)throw Error('invalid_revision_step');const db=getDb();
    if(old)preparedStatement(db,'UPDATE ch3_mentor_lessons SET revision=?,body=? WHERE id=?').run(after.revision,canonical(after),after.id);else preparedStatement(db,'INSERT INTO ch3_mentor_lessons VALUES(?,?,?,?,?,?)').run(after.id,p.id,c.id,contract.id,after.revision,canonical(after));
    for(const [field,kind] of [['studyId','study'],['grantId','mentor_grant'],['learnId','learn'],['practiceId','practice'],['fulfillId','fulfill']] as const){const id=after[field];if(!id)continue;const s=this.source(id);if(!s||s.actor!==p.id||s.sectId!==c.id||s.bindingId!==after.id||(s.kind!==kind&&!(kind==='practice'&&s.kind==='exercise')))throw Error('missing_bound_lesson_source');const row=preparedStatement(db,'SELECT lesson_id FROM ch3_lesson_sources WHERE source_id=?').get(id);if(row){if(row.lesson_id!==after.id)throw Error('source_already_consumed');}else preparedStatement(db,'INSERT INTO ch3_lesson_sources VALUES(?,?)').run(id,after.id);}
  });}
  lessons(actor:string,sect:string):LessonRecord[] {return preparedStatement(getDb(),'SELECT id FROM ch3_mentor_lessons WHERE player_id=? AND sect_id=?').all(actor,sect).map(row=>this.lesson(String(row.id),actor,sect)!);}
  sources(actor:string,sect:string):SchoolSource[] {return preparedStatement(getDb(),'SELECT id FROM ch3_school_sources WHERE player_id=? AND sect_id=?').all(actor,sect).map(row=>this.source(String(row.id))!);}
  deletePlayerDraft(actor:string):void {this.atomic(()=>{const db=getDb();preparedStatement(db,'DELETE FROM ch3_mentor_lessons WHERE player_id=?').run(actor);preparedStatement(db,'DELETE FROM ch3_mentor_contracts WHERE player_id=?').run(actor);preparedStatement(db,'DELETE FROM ch3_mentor_records WHERE player_id=?').run(actor);preparedStatement(db,'DELETE FROM ch3_inner_promotions WHERE player_id=?').run(actor);preparedStatement(db,'DELETE FROM ch3_inner_records WHERE player_id=?').run(actor);preparedStatement(db,'DELETE FROM ch3_school_sources WHERE player_id=?').run(actor);});}
}
