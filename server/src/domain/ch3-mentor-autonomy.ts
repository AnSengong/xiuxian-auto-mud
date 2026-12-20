/** Explicit tier2 mentor capability, independent from guidance and the original five. */
import type {WorldState} from './types.ts';
import {SECTS,type SectConfig} from './data/sects.ts';
import {parseMentorLifeProfile, type MentorLifeProfile} from './ch3-mentor-life.ts';
import {personalityOf} from './npc-identity.ts';
import {createHash} from 'node:crypto';
import {mentorCanonical} from './ch3-mentor-profile.ts';
import {npcHasActiveSocialSession} from './social.ts';
import {headingHome} from './npc-schedule.ts';
import type {ReviewedProfile} from './living-world/contracts.ts';
import {mentorViewRead} from './ch3-mentor-view-read.ts';
export function activeMentorLife(w:WorldState,id:string):{profile:MentorLifeProfile;sect:SectConfig}|undefined {
 return mentorViewRead(w,'profile:'+id,()=>readActiveMentorLife(w,id));
}
function readActiveMentorLife(w:WorldState,id:string):{profile:MentorLifeProfile;sect:SectConfig}|undefined {
 if(w.mentorLife?.enabled!==true||!Object.hasOwn(w.mentorLife.profiles,id))return;
 const p=parseMentorLifeProfile(w.mentorLife.profiles[id]),c=p&&SECTS[p.sectId],binding=c?.mentors?.members.find(b=>b.npcId===id);
 if(!p||!c||!binding||binding.route!==p.route||c.departments[binding.department]!==p.home||!w.npc[id]||!w.npcDefs?.[id])return;
 const persona=personalityOf(w,id);if(!persona||'personality:v1:'+createHash('sha256').update(mentorCanonical(persona)).digest('hex')!==p.personalityRef)return;
 return {profile:p,sect:c};
}
export function mentorAutonomyProfile(p:MentorLifeProfile,c:SectConfig):ReviewedProfile {
 return {npcId:p.npcId,profileVersion:'lw-profile-v1',enabled:true,plannerProfileId:'mentor_life_v1',
  allowedTriggerKinds:['world_daily_fact'],watchedNpcIds:[...new Set([...(c.mentors?.members.map(b=>b.npcId)??[]),c.roles.officer,c.roles.gardener,c.roles.forger])].sort(),
  allowedActionIds:['move_to'],allowedLocationIds:[...p.allowedLocations],dailyPlanningLimit:4,autonomyCapability:'tier2_mentor_reviewed'};
}
/** Snapshot binding must match the configured, boot-authenticated mentor, never arbitrary tier2. */
export function authenticMentorAutonomy(w:WorldState,profile:ReviewedProfile):boolean {
 const x=activeMentorLife(w,profile.npcId);return !!x&&mentorCanonical(profile)===mentorCanonical(mentorAutonomyProfile(x.profile,x.sect))&&!npcHasActiveSocialSession(w,profile.npcId);
}
/** Reserve scheduled actors from random routine; original night return remains available. */
export function mentorLifeActors(w:WorldState):Set<string> {
 return new Set(Object.keys(w.mentorLife?.profiles??{}).filter(id=>activeMentorLife(w,id)&&!headingHome(w,id)));
}
