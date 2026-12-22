/** Frozen v1 content. No NPC registration, population birth, AI permission or reward side effect. */
import type { SectConfig, SectDepartment } from './sects.ts';
import type { StudyKey } from './sect-lessons.ts';

export type MentorRoute = 'edge' | 'flame' | 'ward';
export type TeachingStyle = 'demonstrate' | 'question' | 'review';
export interface MentorBinding {
  slot: string; npcId: string; name: string; department: SectDepartment; route: MentorRoute;
  biography: string;
}
export interface MentorRoster { version: 1; revision: number; members: readonly MentorBinding[] }
export interface MentorTemplate {
  version: 1; label: string; affinity: 'metal' | 'fire' | 'earth'; primary: StudyKey;
  required: readonly StudyKey[]; optional: readonly StudyKey[];
  medicine: readonly string[]; treasures: readonly string[];
}
/** Keep version-1 recipes immutable: saved profiles are verified with their original recipe. */
export const MENTOR_TEMPLATES_V1: Readonly<Record<MentorRoute, MentorTemplate>> = {
  edge: { version: 1, label: '凝锋修习', affinity: 'metal', primary: 'sect_edge',
    required: ['sect_light_step'], optional: ['sect_vitality', 'sect_breathing'],
    medicine: ['疗伤丹'], treasures: ['铜铃'] },
  flame: { version: 1, label: '吐纳御火', affinity: 'fire', primary: 'sect_breathing',
    required: ['spell_firebolt'], optional: ['sect_light_step', 'sect_vitality'],
    medicine: ['聚气散'], treasures: ['青玉珠'] },
  ward: { version: 1, label: '培元护体', affinity: 'earth', primary: 'sect_vitality',
    required: ['spell_aegis'], optional: ['sect_breathing', 'sect_light_step'],
    medicine: ['疗伤丹', '聚气散'], treasures: ['青玉珠'] }
};
export const MENTOR_STYLES: readonly TeachingStyle[] = ['demonstrate', 'question', 'review'];
for (const t of Object.values(MENTOR_TEMPLATES_V1)) {
  for (const a of [t.required,t.optional,t.medicine,t.treasures]) Object.freeze(a);
  Object.freeze(t);
}
Object.freeze(MENTOR_TEMPLATES_V1); Object.freeze(MENTOR_STYLES);
/** Author candidate only; attach this to a copied SectConfig until G4-I registers live NPCs. */
export function withQingyunMentorCandidate(c: SectConfig): SectConfig {
  const members: MentorBinding[] = [
    { slot: 'edge', npcId: 'qingyun_master_edge', name: '罗清衡', department: 'training', route: 'edge',
      biography: '在山门值守多年，收剑后仍习惯先检查握柄与脚步。教人凝锋，先让人把一招使稳。' },
    { slot: 'flame', npcId: 'qingyun_master_flame', name: '温赤照', department: 'teaching', route: 'flame',
      biography: '曾替传功堂整理吐纳笔记，后来专研灵力如何收放。讲火诀时，总要先问气息是否接续得上。' },
    { slot: 'ward', npcId: 'qingyun_master_ward', name: '顾砚舒', department: 'library', route: 'ward',
      biography: '常把护体练习的得失记在页边，习惯让弟子复述每次受击后的判断。以培元为根，护体为用。' }
  ];
  return { ...c, mentors: { version: 1, revision: 1, members } };
}

/** Metadata registration only: profiles and NPC state are created by the enabled Runtime. */
export const QINGYUN_MENTOR_ROSTER:MentorRoster=withQingyunMentorCandidate({} as SectConfig).mentors!;

/** Generic author configuration for any sect. IDs are scoped; no NPC birth or model calls. */
export function makeSectMentorRoster(sectId:string,members:readonly Omit<MentorBinding,'npcId'>[],revision=1):MentorRoster {
 if(!/^[a-z][a-z0-9_-]{0,47}$/.test(sectId)||!Number.isSafeInteger(revision)||revision<1||members.length<1||members.length>16||new Set(members.map(m=>m.slot)).size!==members.length)throw Error('invalid_mentor_roster');
 return {version:1,revision,members:members.map(m=>{if(!/^[a-z][a-z0-9_-]{0,31}$/.test(m.slot)||!Object.hasOwn(MENTOR_TEMPLATES_V1,m.route)||!m.name.trim()||!m.biography.trim())throw Error('invalid_mentor_binding');return {...m,npcId:sectId+'_master_'+m.slot};})};
}
/** Batch author generator. Stable seed, default three paths; profiles are persisted by Runtime once. */
export function generateSectMentorRoster(sectId:string,seed:number,count=3):MentorRoster {
 if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff||!Number.isInteger(count)||count<1||count>16)throw Error('invalid_mentor_generation');
 const surnames=['沈','陆','顾','温','罗','孟','许','周','柳','林','苏','江','宁','韩','唐','秦'];
 const given=['照川','砚秋','清衡','知远','听澜','守微','问松','映舟','怀真','承岳','向晚','闻溪','书白','望舒','明岚','归尘'];
 const routes=['edge','flame','ward'] as const,departments=['training','teaching','library'] as const;
 let hash=seed>>>0;for(const ch of sectId)hash=Math.imul(hash^ch.charCodeAt(0),16777619)>>>0;
 return makeSectMentorRoster(sectId,Array.from({length:count},(_,i)=>{const r=i%3,route=routes[r]!;return {slot:i<3?route:route+'_'+i,name:surnames[(hash+i)%16]!+given[((hash>>>8)+i)%16]!,route,department:departments[r]!,biography:route==='edge'?'常在练武场示范稳步与凝锋，要求弟子在实战中验证所学。':route==='flame'?'以吐纳与御火为修行根本，讲授时会让弟子分清灵力的收放。':'以培元与护体立身，重视弟子对每次受击与应对的复盘。'};}));
}
