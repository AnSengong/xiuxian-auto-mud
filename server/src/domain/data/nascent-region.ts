import { ZONE_NAMES } from './zone-names.ts';
/** EXP-MAP-01: explicit content packet. Importing never changes the live world or old random pools. */
import type { ExitDir, ItemDef, LocationDef } from '../types.ts';
import type { ExploreEntry } from './explore-tables.ts';
import type { BoardDef } from './commission-board.ts';
import type { MapPlacement } from './map-groups.ts';
import type { GeneratedEnemy } from './enemy-tiers.ts';
import { DANGER_MUL, TIER_BUDGET } from './enemy-tiers.ts';
import { goldenBaseline } from './ch3-golden.ts';
import { expandedGrowthOf } from './expanded-growth.ts';
import { NASCENT_DUTIES, NASCENT_NPCS, NASCENT_SHOPS, NASCENT_NPC_DETAILS } from './nascent-npcs.ts';

export const NASCENT_ZONE = { key: 'nascent', title: ZONE_NAMES.nascent } as const;
const place = (key: string, name: string, tag: string, desc: string, exits: LocationDef['exits']): LocationDef =>
  ({ key, name, tag, desc, exits, npcs: Object.values(NASCENT_NPCS).filter(n => n.loc === key).map(n => n.key) });
export const NASCENT_LOCATIONS: Readonly<Record<string, LocationDef>> = {
  ns_crossing: place('ns_crossing', '照夜渡口', '镇', '天门后的古道落在一处渡口。灯架下挂着告示，南边是药庐，东边货棚的人声隔水传来。', { w: 'gd_ridge_gate', e: 'ns_market', n: 'ns_watch', s: 'ns_clinic' }),
  ns_market: place('ns_market', '照夜货棚', '镇', '货棚靠着水岸，收购灵材的柜台与远行补给的摊子各占一边。往东离开灯火，便是芦滩。', { w: 'ns_crossing', e: 'ns_reed' }),
  ns_clinic: place('ns_clinic', '渡口药庐', '镇', '屋里有药香和干燥的草席。受伤的人可以在这里歇息，柜上放着恢复气血与法力的药。', { n: 'ns_crossing' }),
  ns_reed: place('ns_reed', '潮纹芦滩', '野', '潮水退去后，芦根下露出银灰色细砂。湿地里有碎甲的爬行声，取砂要先看清脚边。', { w: 'ns_market', n: 'ns_crag' }),
  ns_watch: place('ns_watch', '照夜守望坡', '山', '坡上旧灯座生满发亮的苔。风从远处崖壁吹来，有东西循着光在石间盘旋。', { s: 'ns_crossing', e: 'ns_crag' }),
  ns_crag: place('ns_crag', '空鸣崖', '山', '晶砂夹在崖壁裂隙中，风一吹便发出空空的回声。石灵伏在裂隙外，回程可沿芦滩或守望坡下山。', { s: 'ns_reed', w: 'ns_watch' })
};
/** Formal reciprocal entrance; admission stays in nascent-access.ts. */
export const NASCENT_ENTRY = { from: 'gd_ridge_gate', dir: 'e' as ExitDir, to: 'ns_crossing' } as const;
export const NASCENT_MIN_LAYER: Readonly<Record<string, number>> = {
  ns_crossing: 1, ns_market: 1, ns_clinic: 1, ns_reed: 1, ns_watch: 4, ns_crag: 7
};
export const NASCENT_DANGER: Readonly<Record<string, number>> = {
  ns_crossing: 0, ns_market: 0, ns_clinic: 0, ns_reed: 3, ns_watch: 4, ns_crag: 5
};
export const NASCENT_PLACEMENTS: readonly MapPlacement[] =
  Object.keys(NASCENT_LOCATIONS).map(locationId => ({ locationId, zone: 'nascent' }));

export const NASCENT_ITEMS: Readonly<Record<string, ItemDef>> = {
  '潮纹砂': { key: '潮纹砂', type: 'mat', price: 90, desc: '照夜渡芦滩的灵砂，可交付当地告示或售给货栈换取补给。' },
  '照夜苔': { key: '照夜苔', type: 'mat', price: 120, desc: '守望坡上的微光苔，可交付当地告示或出售。' },
  '空鸣晶': { key: '空鸣晶', type: 'mat', price: 180, desc: '空鸣崖裂隙中的晶砂，可交付当地告示或出售。' },
  '潮息散': { key: '潮息散', type: 'use', price: 140, heal: 450, mp: 150, desc: '渡口药庐配的恢复药：气血恢复450、法力恢复150。也可在战斗中服用。' }
};
export const NASCENT_EXPLORE: Readonly<Record<string, ExploreEntry[]>> = {
  ns_reed: [{ name: '潮纹砂', weight: 1, text: '你拨开芦根，收起一捧潮纹砂。' }],
  ns_watch: [{ name: '照夜苔', weight: 1, text: '你在旧灯座背面揭下一片照夜苔。' }],
  ns_crag: [{ name: '空鸣晶', weight: 1, deep: true, text: '你沿着风声细搜石缝，找到一簇空鸣晶。' }]
};
export const NASCENT_CLUES: Readonly<Record<string, string[]>> = {
  ns_reed: ['砂粒里的潮纹和石蟹甲上的纹路相同。货棚收这种砂。'],
  ns_watch: ['灯座上新苔覆着旧苔，采下的苔可以带回渡口交付告示。'],
  ns_crag: ['晶砂藏在裂隙深处，细搜才找得到；两条下山路都通向渡口。']
};
export const NASCENT_BOARD: BoardDef = {
  id: 'nascent', title: '照夜渡告示', locationId: NASCENT_DUTIES.intel.locationId,
  issuerNpcId: NASCENT_DUTIES.intel.npcId, slots: ['hunt', 'deliver', 'hunt_elite'], zones: ['nascent'], currency: 'mid',
  intro: '闻桥将来往商旅的采集与除害差事钉在灯架下，办完回这里交付。'
};

interface NascentEnemyRow {
  key: string; name: string; layer: number; locationId: string; drop: string; tier: 'normal' | 'elite'; guard?: boolean;
}
export const NASCENT_ENEMY_DEFS: readonly NascentEnemyRow[] = [
  { key: 'ns_tide_crab', name: '潮纹石蟹', layer: 1, locationId: 'ns_reed', drop: '潮纹砂', tier: 'normal' },
  { key: 'ns_reed_eel', name: '芦影鳗', layer: 2, locationId: 'ns_reed', drop: '潮纹砂', tier: 'normal' },
  { key: 'ns_tide_warden', name: '滩心蟹将', layer: 3, locationId: 'ns_reed', drop: '潮纹砂', tier: 'elite', guard: true },
  { key: 'ns_lamp_moth', name: '噬灯蛾', layer: 4, locationId: 'ns_watch', drop: '照夜苔', tier: 'normal' },
  { key: 'ns_moss_spirit', name: '夜苔灵', layer: 5, locationId: 'ns_watch', drop: '照夜苔', tier: 'normal' },
  { key: 'ns_hollow_lizard', name: '空鸣蜥', layer: 7, locationId: 'ns_crag', drop: '空鸣晶', tier: 'normal' },
  { key: 'ns_crag_warden', name: '鸣崖石灵', layer: 9, locationId: 'ns_crag', drop: '空鸣晶', tier: 'elite', guard: true }
];
/** Candidate enemy budget follows existing tier formulas and the committed REALM-04 growth. */
export function generateNascentEnemy(d: NascentEnemyRow): GeneratedEnemy {
  if (!Number.isInteger(d.layer) || d.layer < 1 || d.layer > 9) throw Error('invalid_nascent_enemy_layer');
  const danger = NASCENT_DANGER[d.locationId];
  if (!Object.hasOwn(NASCENT_LOCATIONS, d.locationId) || !['野', '山'].includes(NASCENT_LOCATIONS[d.locationId]!.tag)
    || !Number.isInteger(danger) || danger! < 1 || danger! > 5) throw Error('invalid_nascent_enemy_location');
  if (d.tier !== 'normal' && d.tier !== 'elite') throw Error('invalid_nascent_enemy_tier');
  if (d.guard && d.tier !== 'elite') throw Error('invalid_nascent_enemy_guard');
  if (!Object.hasOwn(NASCENT_ITEMS, d.drop)) throw Error('invalid_nascent_enemy_drop');
  const g = expandedGrowthOf('nascent'), base = goldenBaseline(9, 'mid');
  let hpBase = Math.round(base.hp * g.entryMul), atkBase = base.atk + g.entryAtk;
  for (let n = 1; n < d.layer; n++) { hpBase = Math.round(hpBase * g.layerMul); atkBase += g.layerAtk; }
  const t = TIER_BUDGET[d.tier], mul = DANGER_MUL[danger!]!;
  const hp = Math.round((atkBase + .5) * t.rounds * mul), atk = Math.round(hpBase / t.killRounds * (1 + (mul - 1) / 2)) + 1;
  return { beast: { key: d.key, name: d.name, hp, atk, drop: d.drop, cult: Math.round(90 * t.cultMul), locs: [d.locationId], tier: d.tier, ...(d.guard ? { guard: true } : {}) },
    template: { def: 3, res: 9 + Math.floor(d.layer / 3), element: 'earth', styles: ['brute'] } };
}
export const NASCENT_ENEMIES: readonly GeneratedEnemy[] = NASCENT_ENEMY_DEFS.map(generateNascentEnemy);
export const NASCENT_ENEMY_RANKS: Readonly<Record<string, number>> = Object.fromEntries(NASCENT_ENEMY_DEFS.map(d => [d.key, 36 + d.layer]));

/** Pure assembly: never mutates a base table and fails closed on occupied IDs/exits. */
export function withNascentRoutes(base: Readonly<Record<string, LocationDef>>): Record<string, LocationDef> {
  const out = Object.fromEntries(Object.entries(base).map(([id, p]) => [id, { ...p, exits: { ...p.exits }, npcs: [...p.npcs] }]));
  for (const [id, p] of Object.entries(NASCENT_LOCATIONS)) {
    if (Object.hasOwn(out, id)) throw Error('nascent_duplicate_location:' + id);
    out[id] = { ...p, exits: { ...p.exits }, npcs: [...p.npcs] };
  }
  const e = NASCENT_ENTRY, from = out[e.from];
  if (!from || from.exits[e.dir] !== undefined) throw Error('nascent_occupied_entry:' + e.from);
  from.exits[e.dir] = e.to;
  const reverse: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
  for (const p of Object.values(NASCENT_LOCATIONS)) for (const [dir, to] of Object.entries(out[p.key]!.exits)) {
    if (!to || out[to]?.exits[reverse[dir as ExitDir]] !== p.key) throw Error('nascent_nonreciprocal_exit:' + p.key);
  }
  return out;
}

/** Both wild and secret-enemy keys must be supplied; secret enemies are never appended here. */
export function validateNascentContent(base: { locations: Readonly<Record<string, LocationDef>>; npcKeys: readonly string[]; enemyKeys: readonly string[]; items: Readonly<Record<string, ItemDef>> }): string[] {
  const errors: string[] = [], seen = new Set(base.enemyKeys);
  try { withNascentRoutes(base.locations); } catch (e) { errors.push(String(e)); }
  for (const n of Object.values(NASCENT_NPCS)) {
    if (base.npcKeys.includes(n.key)) errors.push('duplicate_npc:' + n.key);
    if (!NASCENT_LOCATIONS[n.loc]?.npcs.includes(n.key) || n.home !== n.loc || n.tier !== 1 || !n.anchored || n.lines.length < 3) errors.push('invalid_duty:' + n.key);
    if (!Object.hasOwn(NASCENT_NPC_DETAILS, n.key)) errors.push('missing_npc_content:' + n.key);
  }
  for (const p of Object.values(NASCENT_LOCATIONS)) {
    const layer = NASCENT_MIN_LAYER[p.key];
    if (!Number.isInteger(layer) || layer! < 1 || layer! > 9 || !NASCENT_PLACEMENTS.some(x => x.locationId === p.key)) errors.push('invalid_place_metadata:' + p.key);
  }
  const items = { ...base.items, ...NASCENT_ITEMS };
  for (const name of Object.keys(NASCENT_ITEMS)) if (Object.hasOwn(base.items, name)) errors.push('duplicate_item:' + name);
  for (const d of NASCENT_ENEMY_DEFS) {
    if (seen.has(d.key)) errors.push('duplicate_enemy:' + d.key); seen.add(d.key);
    if (!NASCENT_LOCATIONS[d.locationId] || !items[d.drop]) errors.push('invalid_enemy_source:' + d.key);
  }
  for (const [loc, entries] of Object.entries(NASCENT_EXPLORE)) {
    if (!['野', '山'].includes(NASCENT_LOCATIONS[loc]?.tag ?? '')) errors.push('invalid_explore_location:' + loc);
    for (const e of entries) if (!items[e.name] || !Number.isFinite(e.weight) || e.weight <= 0) errors.push('invalid_explore_item:' + e.name);
  }
  for (const [npc, shop] of Object.entries(NASCENT_SHOPS)) for (const name of shop.goods) {
    if (!NASCENT_NPCS[npc] || !(items[name]?.price! > 0)) errors.push('invalid_shop:' + name);
  }
  for (const [name, item] of Object.entries(NASCENT_ITEMS)) {
    if (item.type === 'mat' && (!NASCENT_ENEMY_DEFS.some(d => d.drop === name) || !(item.price! > 0))) errors.push('material_without_source_consumer:' + name);
    if (item.type === 'use' && (!Object.values(NASCENT_SHOPS).some(s => (s.goods as readonly string[]).includes(name)) || !(item.heal || item.mp))) errors.push('medicine_without_source_effect:' + name);
  }
  return errors;
}
