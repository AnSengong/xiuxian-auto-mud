import { QINGYUN_INCIDENT_DUTIES } from './world-incident-lines.ts';
import { QINGYUN_MENTOR_ROSTER } from './ch3-mentor-roster.ts';
import { ORDINARY_RANDOM_NPC_DEPARTMENTS } from './ch2-random-npc.ts';
import { CHAPTER2_PUBLIC_STORY, type StoryProfile } from './chapter2-public-story.ts';
import { DEFAULT_SECT_DUTIES, type SectDutyShift } from './sect-duty-schedule.ts';
import { DEFAULT_SECT_RUMORS, type SectRumorProfile } from './sect-rumor.ts';
import { DEFAULT_SECT_PROACTIVE, type SectProactiveBinding } from './sect-proactive.ts';
import { SECT_LOCATIONS, SECT_NPCS } from './sect-entries.ts';
import type { LocationDef, NpcDef, NpcPast } from '../types.ts';
import type { SocialProfile } from './social.ts';
import { CANGLING_SWORD, CANGLING_SECT_ID } from './sects/cangling.ts';
import { DANXIA_SECT, DANXIA_SECT_ID } from './sects/danxia.ts';
import type { MapZone } from './map-groups.ts';
import { QINGYUN_PUBLIC_CAST, chapter2SectCastNpcs, type Chapter2SectCastBinding } from './ch2-cast-bindings.ts';
import { QINGYUN_PEERS, QINGYUN_PEER_NPCS, validSectPeer, type SectPeerConfig } from './sect-peers.ts';
import { QINGYUN_LIFE } from './npc-life-bindings.ts';
import { QINGYUN_DAILY_LIFE } from './npc-daily-life.ts';
import type { SectArenaConfig } from './sect-arena.ts';
import { DEFAULT_SECT_ERRANDS, type SectErrandIssuer } from './sect-errands.ts';
import { mergeSectDefinitions } from './sect-validation.ts';
export const DEFAULT_SECT_ID = 'qingyun';
/** ★ C2-28 / D-298：内门片（quarters 内门居所 · archive 藏经阁里间 · discipline 执法堂 · hall 主峰大殿）与后山（backhill 禁地边缘 · cliff 思过崖 · forbidden 禁地深处）也按职责登记，门禁 / 危险度按职责查（location-danger） */
export type SectDepartment = 'office' | 'garden' | 'mine' | 'training' | 'forge' | 'pills' | 'teaching' | 'library'
  | 'quarters' | 'archive' | 'discipline' | 'hall' | 'backhill' | 'cliff' | 'forbidden'
  /* ★ C2-21 / D-305：外门片补齐（chores 杂役院 · canteen 外门膳堂 · arena 外门小比场） */
  | 'chores' | 'canteen' | 'arena';
export type SectRole = 'officer' | 'gardener' | 'miner' | 'forger' | 'pillVendor' | 'lecturer' | 'librarian';
/** 本宗人物的三份手写内容：本职档案 / 路人称呼 / 旧事。SOCIAL_PROFILES、STRANGER_LABELS、FIXED_CAST_PASTS 按宗并入，各表不必逐宗加行。 */
export interface SectPersonContent { profile: SocialProfile; strangerLabel: string; past: Omit<NpcPast, 'suite'> }
export interface SectConfig {
  /** Explicit rule-only daily profiles; absent configuration grants no new behavior. */
  dailyLife?: import('../npc-daily-life-schema.ts').SectDailyLifeConfig;
  life?: import('../npc-life-schema.ts').SectLifeConfig;
  worldIncident?: import('./world-incident-lines.ts').IncidentDuties;
  people?: Readonly<Record<string, SectPersonContent>>;
  /** CH3-G4: optional independent mentor roster. Registration/creation is host-owned, never on import. */
  mentors?: import('./ch3-mentor-roster.ts').MentorRoster;
  /** Resolved from durable profiles by the host, in the same sect configuration. */
  school?: import('./ch3-school.ts').SchoolConfig;
  story?: StoryProfile;
  duties?: readonly SectDutyShift[];
  rumors?: SectRumorProfile;
  proactive?: readonly SectProactiveBinding[];
  /** C2-97b explicit ordinary random population scope; no generation rate or permission grant. */
  randomNpcs?: { birth: readonly string[]; activity: readonly string[] };
  publicCast?: readonly Chapter2SectCastBinding[];
  peers?: readonly SectPeerConfig[];
  /** ★ C2-64 外门小比：对手名单（每 7 世界日一届，届内每人限一次）；没配 = 本宗不办小比 */
  arena?: SectArenaConfig;
  /** ★ C2-63 愿望线：三条线与本宗同门的绑定（做主/看一眼/往前走）；没配 = 本宗不办愿望线 */
  wishline?: { guard: string; see: string; path: string };
  /** ★ AIQ-13 宗门差事：同门与职事低概率托事（寻人回话 / 会合）；没配 = 本宗没有差事 */
  errands?: readonly SectErrandIssuer[];
  /** ALC-02-C 宗门丹房：本宗丹房（`departments.pills` 里的 `roles.pillVendor`）传授并开炉的个人炼丹丹方（id 见 data/alchemy.ts）；没配 = 本宗丹房不炼丹 */
  alchemy?: { recipes: readonly string[] };
  id: string; name: string;
  mapZone?: MapZone;
  departments: Record<SectDepartment, string>; roles: Record<SectRole, string>;
  /** `text` = 玩家看得见的入宗条件说法（配置给；缺省不显示，青云没配，措辞不变） */
  admission: { questLine: string; minStage: number; minRealm: number; text?: string };
  /** EXP-SECT-01：新增宗门的标记。标了的宗，新入宗与新办理受 LGE_SECT_EXPANSION 开关管（默认关）；青云与没标的宗不受影响。 */
  expansion?: true;
  locations: Record<string, LocationDef>; npcs: Record<string, NpcDef>;
  entry?: { from: string; dir: 'n' | 's' | 'e' | 'w' };
  rules?: { thresholds?: readonly number[]; donationPointsPerMid?: number; donationContributionPerMid?: number; stipendBases?: readonly [number, number, number] };
  /** C2-28：本宗剧情放行（某条线到某级即可进该职责地点，任一满足即可）与本宗门禁措辞；规则本身在 location-danger 的 SECT_PLACE_GATES */
  gatePass?: Partial<Record<SectDepartment, readonly { line: string; stage: number }[]>>;
  gateText?: Partial<Record<SectDepartment, string>>;
}
export const SECTS: Record<string, SectConfig> = {
  [DEFAULT_SECT_ID]: { id: DEFAULT_SECT_ID, name: '青云宗', mentors:QINGYUN_MENTOR_ROSTER,
    life: QINGYUN_LIFE,
    dailyLife: QINGYUN_DAILY_LIFE,
    story: CHAPTER2_PUBLIC_STORY,
    duties: DEFAULT_SECT_DUTIES,
    worldIncident: QINGYUN_INCIDENT_DUTIES,
    proactive: DEFAULT_SECT_PROACTIVE,
    /* ★ 风声预设（data/sect-rumor.DEFAULT_SECT_RUMORS；收益消费在 sect-world-effects） */
    rumors: DEFAULT_SECT_RUMORS,
    publicCast: QINGYUN_PUBLIC_CAST,
    randomNpcs: { birth: ORDINARY_RANDOM_NPC_DEPARTMENTS, activity: ORDINARY_RANDOM_NPC_DEPARTMENTS },
    departments: { office: 'sect_office', garden: 'sect_garden', mine: 'sect_mine', training: 'sect_training', forge: 'sect_forge', pills: 'sect_pills', teaching: 'sect_teaching', library: 'sect_library',
      quarters: 'sect_quarters', archive: 'sect_archive', discipline: 'sect_discipline', hall: 'sect_hall', backhill: 'sect_backhill', cliff: 'sect_cliff', forbidden: 'sect_forbidden',
      chores: 'sect_chores', canteen: 'sect_canteen', arena: 'sect_arena' },
    roles: { officer: 'sunboyong', gardener: 'liushen', miner: 'shida', forger: 'lutie', pillVendor: 'qianbanliang', lecturer: 'fangshouyi', librarian: 'yanlao' },
    peers: QINGYUN_PEERS,
    /* ★ C2-64 外门小比：叶知秋（外门小比的对手）与陆远舟（话题挂小比、愿望线涉小比资格）；
       换人 / 加人 / 第二宗只改这一行（D-275），规则代码不动 */
    arena: { foes: [{ npcId: 'yezhiqiu', level: 3 }, { npcId: 'luyuanzhou', level: 3 }] },
    /* ★ C2-63 愿望线：三条线各绑一位外门同门（换人 / 第二宗只改这一行） */
    wishline: { guard: 'guxiaoman', see: 'shenqinghe', path: 'luyuanzhou' },
    /* ★ AIQ-13 宗门差事：三位同门 + 四位职事（换人 / 第二宗只改这一行，D-275） */
    errands: DEFAULT_SECT_ERRANDS,
    /* ALC-02-C 宗门丹房：丹方与材料来源见 data/alchemy.ts；换丹方 / 第二宗只改这一行（D-275） */
    alchemy: { recipes: ['yangyuan'] },
    admission: { questLine: 'qiuxian', minStage: 11, minRealm: 1 }, locations: SECT_LOCATIONS, npcs: { ...SECT_NPCS, ...QINGYUN_PEER_NPCS },
    entry: { from: 'qingyun_dian', dir: 'n' } },
  /* ★ EXP-SECT-02：苍灵剑宗（expansion 标记，LGE_SECT_EXPANSION 默认关）；只增配置与内容 */
  [CANGLING_SECT_ID]: CANGLING_SWORD,
  /* ★ EXP-SECT-03：丹霞谷（同上；只配必填项，不占 tier2） */
  [DANXIA_SECT_ID]: DANXIA_SECT
};
// Author configuration assigns runtime IDs and department locations.
const castDefinitions = Object.values(SECTS).map(c => {
  const added = chapter2SectCastNpcs(c, c.publicCast ?? []);
  for (const id of Object.keys(added)) {
    if (Object.hasOwn(c.npcs, id)) throw new Error('sect_registration:duplicate_cast:' + id);
  }
  return { config: c, npcs: { ...c.npcs, ...added } };
});
for (const prepared of castDefinitions) prepared.config.npcs = prepared.npcs;
/** Initial skeletons defer new tier2 until old dynamic population has been restored. */
export function deferredChapter2CastId(id: string): boolean {
  return Object.values(SECTS).some(s => s.publicCast?.some(b => b.npcId === id) && s.npcs[id]?.tier === 2);
}
export function sectConfig(id: string): SectConfig | undefined { return Object.hasOwn(SECTS, id) ? SECTS[id] : undefined; }
export function configuredSectPeer(npcId:string): {sect:SectConfig;peer:SectPeerConfig}|undefined {
  for(const sect of Object.values(SECTS)) { const peer=sect.peers?.find(p=>p.npcId===npcId); if(peer && validSectPeer(sect,peer)) return {sect,peer}; }
  return undefined;
}
export function sectAtLocation(loc: string): SectConfig | undefined { return Object.values(SECTS).find(c => Object.values(c.departments).includes(loc)); }
/** 这个地点是哪个宗门的哪一处职责地点（门禁 / 危险度按职责查，不认地点 ID） */
export function sectPlaceOf(loc: string): { sect: SectConfig; department: SectDepartment } | undefined {
  for (const sect of Object.values(SECTS)) {
    const hit = (Object.keys(sect.departments) as SectDepartment[]).find(d => sect.departments[d] === loc);
    if (hit) return { sect, department: hit };
  }
  return undefined;
}
export const sectLocationDefinitions = (base: Record<string, LocationDef> = {}) => mergeSectDefinitions(SECTS, 'locations', base);
export const sectNpcDefinitions = (base: Record<string, NpcDef> = {}) => mergeSectDefinitions(SECTS, 'npcs', base);
