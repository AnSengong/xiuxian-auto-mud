/** Explicit author registration. This grants no NPC AI capability or production access. */
import { DEFAULT_SECT_ID, SECTS, type SectConfig } from './sects.ts';
import { isStudyKey, type StudyKey } from './sect-lessons.ts';
import type { BattleRules } from '../battle/types.ts';
import { parseMentorProfile,mentorProfileRef,type MentorProfile } from '../ch3-mentor-profile.ts';
import {mentorViewReadPair} from '../ch3-mentor-view-read.ts';
export type PracticeMode='shield'|'edge'|'fire'|'cultivation'|'vitality'|'step';
export interface SchoolCourse {lesson:StudyKey;practice:PracticeMode;}
export type SchoolMentor={kind?:'role';key:string;role:'lecturer'|'librarian';lesson:StudyKey;practice:'shield'|'edge'}|
 {kind:'independent';key:string;profile:MentorProfile;profileRef:string;lesson:StudyKey;courses:readonly SchoolCourse[]};
export interface SchoolConfig {
  version:1; sectId:string;
  mentors:readonly SchoolMentor[];
  promiseKeys:readonly ('garden'|'mine'|'forge')[];
  inviteTicks:number;
}
export const DEFAULT_SCHOOL_CURRICULUM = Object.freeze([
  Object.freeze({key:'lecturer',role:'lecturer' as const,lesson:'spell_aegis' as const,practice:'shield' as const}),
  Object.freeze({key:'librarian',role:'librarian' as const,lesson:'sect_edge' as const,practice:'edge' as const})
]);
export function makeSchoolConfig(c:SectConfig):SchoolConfig {
  if(c.school){validateSchool(c,c.school);const copy=structuredClone(c.school);mentorViewReadPair(c,copy,()=>undefined);return copy;}
  if(c.mentors)throw Error('durable_mentor_profiles_required');
  return {version:1,sectId:c.id,mentors:DEFAULT_SCHOOL_CURRICULUM.map(x=>({...x})),promiseKeys:['garden','mine','forge'],inviteTicks:12};
}
export const CH3_SCHOOLS:Readonly<Record<string,SchoolConfig>>={ [DEFAULT_SECT_ID]:makeSchoolConfig({...SECTS[DEFAULT_SECT_ID]!,mentors:undefined,school:undefined}) };
export function validateSchool(c:SectConfig,k:SchoolConfig):void {
 return mentorViewReadPair(c,k,()=>readValidateSchool(c,k));
}
function readValidateSchool(c:SectConfig,k:SchoolConfig):void {
  if(k.version!==1||k.sectId!==c.id||k.inviteTicks!==12||!k.mentors.length||k.mentors.length>16||new Set(k.mentors.map(m=>m.key)).size!==k.mentors.length||
    k.mentors.some(m=>!/^[a-z][a-z0-9_-]{0,47}$/.test(m.key)||!isStudyKey(m.lesson)||
      (m.kind==='independent'?!validIndependent(c,m):!['lecturer','librarian'].includes(m.role)||!c.roles[m.role]||!c.npcs[c.roles[m.role]]||!['shield','edge'].includes(m.practice)))||
    (c.mentors&&k.mentors.some(m=>m.kind!=='independent'))||
    new Set(k.mentors.filter(m=>m.kind==='independent').map(m=>m.profile.worldId+':'+m.profile.worldSeed)).size>1||
    !k.promiseKeys.length||k.promiseKeys.some(x=>!['garden','mine','forge'].includes(x)))throw Error('invalid_school_configuration');
}
const modes:Record<StudyKey,PracticeMode>={sect_edge:'edge',spell_aegis:'shield',spell_firebolt:'fire',sect_breathing:'cultivation',sect_vitality:'cultivation',sect_light_step:'step'};
function validIndependent(c:SectConfig,m:Extract<SchoolMentor,{kind:'independent'}>):boolean {
 const p=parseMentorProfile(m.profile),b=c.mentors?.members.find(b=>b.slot===m.key);
 return !!p&&p.sectId===c.id&&p.binding.slot===m.key&&b?.npcId===p.binding.npcId&&Object.hasOwn(c.locations,p.home)&&m.profileRef===mentorProfileRef(p)&&
  m.lesson===p.primary&&Array.isArray(m.courses)&&m.courses.length===p.teachable.length&&
  new Set(m.courses.map(x=>x.lesson)).size===m.courses.length&&m.courses.every((x:SchoolCourse)=>p.teachable.includes(x.lesson)&&x.practice===modes[x.lesson]);
}
export function schoolProvider(c:SectConfig,m:SchoolMentor):{id:string;loc:string;profileRef?:string} {
 return m.kind==='independent'?{id:m.profile.binding.npcId,loc:m.profile.home,profileRef:m.profileRef}:
  {id:c.roles[m.role],loc:c.departments[m.role==='lecturer'?'teaching':'library']};
}
export function schoolCourse(m:SchoolMentor,key:unknown=m.lesson):SchoolCourse|undefined {
 return m.kind==='independent'?m.courses.find(x=>x.lesson===key):key===m.lesson?{lesson:m.lesson,practice:m.practice}:undefined;
}
/** Resolve one sect configuration from saved profiles. No global registration or creation occurs. */
export function withIndependentSchool(c:SectConfig,profiles:readonly MentorProfile[]):SectConfig {
 if(!c.mentors||profiles.length!==c.mentors.members.length||new Set(profiles.map(p=>p.worldId+':'+p.worldSeed)).size!==1)throw Error('invalid_school_profiles');
 const mentors:SchoolMentor[]=profiles.map(raw=>{const p=parseMentorProfile(raw);if(!p)throw Error('invalid_school_profile');
  return {kind:'independent',key:p.binding.slot,profile:p,profileRef:mentorProfileRef(p),lesson:p.primary,courses:p.teachable.map(lesson=>({lesson,practice:modes[lesson]}))};});
 const school:SchoolConfig={version:1,sectId:c.id,mentors,promiseKeys:['garden','mine','forge'],inviteTicks:12};
 validateSchool(c,school);return {...c,school};
}
export const INNER_SKILL_KIND='ch3_inner_skill';
export const INNER_SKILL_OPPONENT=Object.freeze({hp:180,atk:18,def:4,res:5,maxRounds:10});
export function innerSkillRules():BattleRules {return {lethal:false,allowFlee:true,maxRounds:10,bannedSources:['pill','talisman']};}
