import { NASCENT_DUTIES } from './nascent-npcs.ts';
import { generateNascentEnemy } from './nascent-region.ts';
/** Fixed rules and costs, independent of prose or model output. */
export const CHAPTER4_CHALLENGE = {
  kind: 'chapter4_guard', name: '藏货处守卫', locationId: 'ns_reed',
  intel: NASCENT_DUTIES.intel, clinic: NASCENT_DUTIES.clinic,
  supply: '潮息散', supplyCount: 1, maxRounds: 40,
  foe: { ...generateNascentEnemy({key:'ns_ch4_cache_guard',name:'藏货处守卫',layer:1,locationId:'ns_reed',drop:'潮纹砂',tier:'normal'}).beast, drop:null, cult:0 },
  entry: '芦滩货匣仍被人看守。你可独自夺回封材；先在药庐备一份潮息散封住货匣潮气，疗伤另备。此路能追回货物，未必查明买主。',
  victory: '你击退了藏货处守卫，封材原匣夺回；南路买主趁乱脱身，这次交手未能查明其来历。',
  defeat: '守卫逼退了你，封材尚未追回。护货补给已耗去，伤势仍在；可到渡口药庐找苏荫买药疗伤，或先歇息，再带补给回来。',
} as const;
export interface Chapter4CombatRecord {
  sequence: number; stage: 'ready'|'active'|'defeated'|'won'; attempts: number;
  battleId: string|null; leadFirst: boolean; startedDay: number; entryLow: number;
}
