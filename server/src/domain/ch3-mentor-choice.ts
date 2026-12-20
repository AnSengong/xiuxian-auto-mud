/** Rule-owned option projection; no automatic invitation, matching, reward or persistent write. */
import type { Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { validateSchool, type SchoolConfig } from './data/ch3-school.ts';
import { mentorPublicView } from './ch3-mentor-profile.ts';
import { studyRowOf, SECT_LESSONS, SECT_SPELLS, isSectSpellKey } from './data/sect-lessons.ts';
import { npcRealmName } from './data/npc-realm-baselines.ts';
import { parseMentor, planMentorApply, planMentorConfirm, type MentorRecord, type MentorContext } from './ch3-mentor-contract.ts';
import { deny, success, type Plan } from './ch3-school-types.ts';

export interface MentorOption { verb:'abilities'|'teaching'|'aid'|'apply'|'confirm'|'later'; label:string;
  enabled:boolean; reason?:string; mentorKey:string; mentorId:string; profileRef:string; expectedRevision:number; invitationId?:string }
export function mentorChoiceView(p:Player,c:SectConfig,k:SchoolConfig,raw:unknown,key:string,ctx:MentorContext) {
 validateSchool(c,k);const r=parseMentor(raw,p.id,c.id),m=k.mentors.find(x=>x.key===key);
 if(!r||!m||m.kind!=='independent')throw Error('invalid_mentor_choice');
 const view=mentorPublicView(m.profile),base={mentorKey:key,mentorId:view.npcId,profileRef:m.profileRef,expectedRevision:r.revision};
 const options:MentorOption[]=[{...base,verb:'abilities',label:'了解所修功法与可传能力',enabled:true},
  {...base,verb:'teaching',label:'了解教法',enabled:true},{...base,verb:'aid',label:'了解阶段扶持',enabled:true}];
 const pending=r.invitations.find(i=>i.mentorKey===key&&i.status==='pending'&&ctx.tick<i.expiresTick);
 const projectedCtx={...ctx,expectedProfileRef:m.profileRef};
 if(pending){const result=planMentorConfirm(p,c,k,r,pending.id,r.revision,projectedCtx);options.push({...base,verb:'confirm',label:'确认拜此人为师',invitationId:pending.id,enabled:result.ok,...(!result.ok?{reason:result.reason}:{})});}
 else{const result=planMentorApply(p,c,k,r,key,r.revision,projectedCtx);options.push({...base,verb:'apply',label:'申请拜师',enabled:result.ok,...(!result.ok?{reason:result.reason}:{})});}
 options.push({...base,verb:'later',label:'暂不决定',enabled:true});
 return {mentor:view,initialRealm:npcRealmName(m.profile.realm0),
  abilities:m.profile.teachable.map(key=>({key,name:studyRowOf(key).name,desc:isSectSpellKey(key)?SECT_SPELLS[key].desc:SECT_LESSONS[key].desc,canBeMain:!isSectSpellKey(key)})),
  aidNotice:'这是本师傅的扶持候选，需按实际修行进度与规则条件领取；当前未发放。',options};
}
/** Information and cancellation are zero-change plans, even after an invitation exists. */
export function planMentorDefer(p:Player,c:SectConfig,raw:unknown):Plan<MentorRecord> {
 const r=parseMentor(raw,p.id,c.id);return r?success(r):deny('invalid_mentor_record');
}
