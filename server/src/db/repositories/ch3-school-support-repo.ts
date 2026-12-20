import {preparedStatement} from '../prepared-statement.ts';
import { getDb } from '../driver.ts';
import { SchoolDraftRepository } from './ch3-school-draft-repo.ts';
import { identity,natural,record,exact } from '../../domain/ch3-school-types.ts';
import type { TaskBinding } from '../../domain/ch3-school-sources.ts';
export class SchoolSupportRepository {
 selected(actor:string,sect:string):string|undefined {const row=preparedStatement(getDb(),'SELECT lesson_id FROM ch3_school_course_selection WHERE player_id=? AND sect_id=?').get(actor,sect);return row?String(row.lesson_id):undefined;}
 select(actor:string,sect:string,id:string):void {const repo=new SchoolDraftRepository(),l=repo.lesson(id,actor,sect),c=repo.effective(actor);if(!l||!c||c.sectId!==sect||c.id!==l.contractId)throw Error('selection_contract_required');preparedStatement(getDb(),'INSERT INTO ch3_school_course_selection VALUES(?,?,?) ON CONFLICT(player_id,sect_id) DO UPDATE SET lesson_id=excluded.lesson_id').run(actor,sect,id);}
 bindings(actor:string,sect:string):TaskBinding[]{return preparedStatement(getDb(),'SELECT binding_id,body FROM ch3_school_task_bindings WHERE player_id=? AND sect_id=?').all(actor,sect).map(row=>{let b:unknown;try{b=JSON.parse(String(row.body));}catch{}
  if(!record(b)||!exact(b,['actor','sectId','bindingId','taskSeq','recipeId','recipeRevision','dailyKey','acceptedTick'])||b.actor!==actor||b.sectId!==sect||b.bindingId!==row.binding_id||![b.bindingId,b.recipeId,b.recipeRevision].every(identity)||!natural(b.taskSeq)||b.taskSeq<1||!natural(b.acceptedTick)||!['garden','mine','forge'].includes(String(b.dailyKey)))throw Error('corrupt_school_task_binding');return b as unknown as TaskBinding;});}
 bind(b:TaskBinding):void {preparedStatement(getDb(),'INSERT INTO ch3_school_task_bindings VALUES(?,?,?,?) ON CONFLICT(binding_id) DO UPDATE SET body=excluded.body').run(b.bindingId,b.actor,b.sectId,JSON.stringify(b));}
 link(sourceId:string,eventId:number):void {if(!identity(sourceId)||!natural(eventId)||eventId<1)throw Error('invalid_school_event_link');preparedStatement(getDb(),'INSERT INTO ch3_school_source_events VALUES(?,?) ON CONFLICT(source_id) DO NOTHING').run(sourceId,eventId);}
 linked(sourceId:string):boolean {return !!preparedStatement(getDb(),'SELECT event_id FROM ch3_school_source_events WHERE source_id=?').get(sourceId);}
  sourceEvent(sourceId:string):{id:number;actor:string;audience:string;tick:number}|undefined {
    const row=preparedStatement(getDb(),'SELECT e.id,e.actor,e.audience,e.tick FROM ch3_school_source_events l JOIN world_events e ON e.id=l.event_id WHERE l.source_id=?').get(sourceId);
    return row&&Number.isSafeInteger(row.id)&&Number(row.id)>0&&typeof row.actor==='string'&&typeof row.audience==='string'&&Number.isSafeInteger(row.tick)
      ?{id:Number(row.id),actor:row.actor,audience:row.audience,tick:Number(row.tick)}:undefined;
  }
}
