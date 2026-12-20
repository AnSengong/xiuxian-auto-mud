import {preparedStatement} from '../prepared-statement.ts';
import fs from 'node:fs';
import { getDb } from '../driver.ts';
import { parseMentorAid,type MentorAidReceipt,type MentorAidPlan } from '../../domain/ch3-mentor-aid.ts';
import { mentorCanonical,mentorProfileRef } from '../../domain/ch3-mentor-profile.ts';
import {studyRowOf,isStudyKey} from '../../domain/data/sect-lessons.ts';
import { SchoolDraftRepository } from './ch3-school-draft-repo.ts';
import { MentorProfileDraftRepository } from './ch3-mentor-profile-draft-repo.ts';
export function installMentorAidDraft():void {getDb().exec(fs.readFileSync(new URL('../ch3-mentor-aid-draft.sql',import.meta.url),'utf8'));}
export class MentorAidRepository {
 list(actor:string,sect:string):MentorAidReceipt[]{return preparedStatement(getDb(),'SELECT id,entitlement_group,source_id,body FROM ch3_mentor_aid_receipts WHERE player_id=? AND sect_id=?').all(actor,sect).map(row=>{
  let r:MentorAidReceipt|null=null;try{r=parseMentorAid(JSON.parse(String(row.body)));}catch{}
  if(!r||r.actor!==actor||r.sectId!==sect||r.id!==row.id||r.group!==row.entitlement_group||r.sourceId!==row.source_id)throw Error('corrupt_mentor_aid');return r;});}
 commit(plan:MentorAidPlan,worldId:string):void {const school=new SchoolDraftRepository();school.atomic(()=>{
  const r=parseMentorAid(plan.receipt),q=r&&school.effective(r.actor),profile=r&&new MentorProfileDraftRepository().get(worldId,r.mentorId);
  if(!r||!q||q.id!==r.contractId||q.sectId!==r.sectId||q.profileRef!==r.profileRef||!profile||mentorProfileRef(profile)!==r.profileRef||plan.source.id!==r.sourceId||plan.source.bindingId!==r.lessonId||q.mentorId!==r.mentorId||plan.source.actor!==r.actor||plan.source.sectId!==r.sectId||plan.source.tick!==r.tick)throw Error('invalid_aid_binding');
  const lesson=school.lesson(r.lessonId,r.actor,r.sectId),d=plan.source.detail,expectedItem=r.kind==='book'&&isStudyKey(r.lessonKey)?studyRowOf(r.lessonKey).book:r.kind==='medicine'?profile.aidOptions.medicine[0]:profile.aidOptions.treasures[0];
  if(!lesson||lesson.contractId!==r.contractId||lesson.lessonKey!==r.lessonKey||!profile.teachable.includes(r.lessonKey as any)||r.item!==expectedItem||plan.source.kind!==(r.kind==='book'?'mentor_grant':'mentor_aid')||d.providerId!==r.mentorId||d.profileRef!==r.profileRef||d.receiptId!==r.id||d.entitlementGroup!==r.group||d.lessonKey!==r.lessonKey||d.quantity!==r.quantity||(r.kind==='book'?d.book:d.item)!==r.item)throw Error('invalid_aid_receipt_source');
  school.putSource(plan.source);
  preparedStatement(getDb(),'INSERT INTO ch3_mentor_aid_receipts VALUES(?,?,?,?,?,?)').run(r.id,r.actor,r.sectId,r.group,r.sourceId,mentorCanonical(r));
 });}
}
