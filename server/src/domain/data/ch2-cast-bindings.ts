import { npcRealmBaselineFields } from './npc-realm-baselines.ts';
/** C2-40b/c author bindings. No numeric biography, Knowledge or AI capability. */
import type { NpcDef } from '../types.ts';
import type { SectDepartment } from './sects.ts';
import { CHAPTER2_REMAINING_CAST } from './ch2-npcs.ts';
import { CHAPTER2_CAST_DETAILS } from './ch2-cast-details.ts';

export interface Chapter2SectCastBinding { growthProfile?: import('./sect-peer-growth.ts').PeerGrowthProfile; castKey: string; npcId: string; department: SectDepartment }
export interface Chapter2RegionCastBinding { castKey: string; npcId: string; ownerId: string; locationId: string;
  schedule?:{hours:readonly number[];restLocationId?:string;wakeLabel?:'敲门'|'叫醒'} }
export const QINGYUN_PUBLIC_CAST: readonly Chapter2SectCastBinding[] = [
  { castKey: 'luyuanzhou', npcId: 'luyuanzhou', department: 'arena', growthProfile: 'bottleneck_review' },
  { castKey: 'yezhiqiu', npcId: 'yezhiqiu', department: 'arena', growthProfile: 'sparring_review' },
  { castKey: 'hanzhao', npcId: 'hanzhao', department: 'office' },
  { castKey: 'duheng', npcId: 'duheng', department: 'quarters' },
  { castKey: 'wenshuyao', npcId: 'wenshuyao', department: 'hall' },
  { castKey: 'guisao', npcId: 'guisao', department: 'canteen' },
  { castKey: 'qinsu', npcId: 'qinsu', department: 'discipline' },
  { castKey: 'linmu', npcId: 'linmu', department: 'backhill' }
];
export const CHAPTER2_REGION_CAST: readonly Chapter2RegionCastBinding[] = [
  { castKey: 'huzhanggui', npcId: 'huzhanggui', ownerId: 'yunji', locationId: 'yj_jie',schedule:{hours:[3,4,5,6,7,8,9,10,11],wakeLabel:'敲门'} },
  { castKey: 'laoge', npcId: 'laoge', ownerId: 'cangling', locationId: 'cl_kou',schedule:{hours:[3,4,5,6,7,8,9,10,11],wakeLabel:'叫醒'} }
];
/** Called by author configurations; all location IDs come from that configuration. */
export function chapter2CastNpc(castKey: string, npcId: string, loc: string, faction?: string): NpcDef {
  const b = CHAPTER2_REMAINING_CAST.find(x => x.key === castKey);
  if (!b || !/^[a-z][a-z0-9_]*$/.test(npcId) || !loc) throw new Error('Invalid chapter2 cast binding');
  return { ...npcRealmBaselineFields(castKey), key: npcId, name: b.name, tier: b.sourceTier, loc, home: loc,
    occupation0: b.role, ...(faction ? { faction0: faction } : {}),
    desc: CHAPTER2_CAST_DETAILS[castKey]!.desc, lines: ['“' + b.catchphrase + '”'] };
}
export function chapter2SectCastNpcs(config: { name: string; departments: Record<SectDepartment, string> },
  bindings: readonly Chapter2SectCastBinding[]): Record<string, NpcDef> {
  const out: Record<string, NpcDef> = {};
  const used = new Set<string>();
  for (const b of bindings) {
    const blueprint = CHAPTER2_REMAINING_CAST.find(x => x.key === b.castKey && x.scope === 'sect');
    if (!blueprint || used.has(b.castKey) || Object.hasOwn(out, b.npcId)) throw new Error('Duplicate/invalid sect cast');
    out[b.npcId] = chapter2CastNpc(b.castKey, b.npcId, config.departments[b.department], config.name);
    used.add(b.castKey);
  }
  return out;
}
export const chapter2RegionCastNpcs = () => Object.fromEntries(CHAPTER2_REGION_CAST.map(b =>
  [b.npcId, chapter2CastNpc(b.castKey, b.npcId, b.locationId)]));
