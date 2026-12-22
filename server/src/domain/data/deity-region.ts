/** EXP-MAP-03 pure content packet; importing never registers content or changes existing pools. */
import { ZONE_NAMES } from './zone-names.ts';
import type { ExitDir, ItemDef, LocationDef } from '../types.ts';
import type { ExploreEntry } from './explore-tables.ts';
import type { BoardDef } from './commission-board.ts';
import type { MapPlacement } from './map-groups.ts';
import type { GeneratedEnemy } from './enemy-tiers.ts';
import { DANGER_MUL, TIER_BUDGET } from './enemy-tiers.ts';
import { goldenBaseline } from './ch3-golden.ts';
import { expandedGrowthOf } from './expanded-growth.ts';
import { DEITY_DUTIES, DEITY_NPCS, DEITY_SHOPS, DEITY_NPC_DETAILS } from './deity-npcs.ts';

export const DEITY_ZONE = { key: 'deity', title: ZONE_NAMES.deity } as const;
const place = (key: string, name: string, tag: string, desc: string, exits: LocationDef['exits']): LocationDef =>
  ({ key, name, tag, desc, exits, npcs: Object.values(DEITY_NPCS).filter(n => n.loc === key).map(n => n.key) });
export const DEITY_LOCATIONS: Readonly<Record<string, LocationDef>> = {
  dy_crossing: place('dy_crossing', '云阙关', '镇', '崖后古道绕到一道避风的关口。尹照的告示案在灯下，东边货栈还亮着灯，南侧药庐透出药香。', { w: 'ns_crag', e: 'dy_market', n: 'dy_watch', s: 'dy_clinic' }),
  dy_market: place('dy_market', '云阙货栈', '镇', '风挡后排着验货柜与补给箱。东去的缓坡通向浅滩，西边是来时的关口。', { w: 'dy_crossing', e: 'dy_marsh' }),
  dy_clinic: place('dy_clinic', '关口药庐', '镇', '屋内药瓶避开窗缝摆放，矮榻边留着温水。返程的伤者在这里歇脚，门外就是关口。', { n: 'dy_crossing' }),
  dy_marsh: place('dy_marsh', '回光浅滩', '野', '水面映着云隙中的光，退水的石槽里积着细砂。北侧有一道向上的石径，沙鸥与甲兽在近处争食。', { w: 'dy_market', n: 'dy_peak' }),
  dy_watch: place('dy_watch', '定风台', '山', '旧石台周围生着贴地的硬叶，风过时叶缘发出细鸣。东边山道没入云中，南边石阶回到关口。', { s: 'dy_crossing', e: 'dy_peak' }),
  dy_peak: place('dy_peak', '寂雷峰', '山', '雷痕封在黯色晶石中，石缝外伏着守点的巨灵。下山可走南边缓坡回浅滩，也可向西经过风台。', { s: 'dy_marsh', w: 'dy_watch' })
};
/** Reciprocal fixed entrance. Player realm and emergency-switch checks remain in the action gate. */
export const DEITY_ENTRY = { from: 'ns_crag', dir: 'e' as ExitDir, to: 'dy_crossing' } as const;
export const DEITY_MIN_LAYER: Readonly<Record<string, number>> = {
  dy_crossing: 1, dy_market: 1, dy_clinic: 1, dy_marsh: 1, dy_watch: 4, dy_peak: 7
};
export const DEITY_DANGER: Readonly<Record<string, number>> = {
  dy_crossing: 0, dy_market: 0, dy_clinic: 0, dy_marsh: 3, dy_watch: 4, dy_peak: 5
};
export const DEITY_PLACEMENTS: readonly MapPlacement[] =
  Object.keys(DEITY_LOCATIONS).map(locationId => ({ locationId, zone: 'deity' }));

export const DEITY_ITEMS: Readonly<Record<string, ItemDef>> = {
  '回光砂': { key: '回光砂', type: 'mat', price: 150, desc: '云阙关外浅滩里的灵砂，可交付当地告示或售给货栈换取补给。' },
  '定风叶': { key: '定风叶', type: 'mat', price: 210, desc: '风台石隙中贴地生长的硬叶，可交付当地告示或出售。' },
  '寂雷晶': { key: '寂雷晶', type: 'mat', price: 300, desc: '深山雷痕中凝成的黯色晶石，可交付当地告示或出售。' },
  '归元露': { key: '归元露', type: 'use', price: 240, heal: 900, mp: 300, desc: '关口药庐配的恢复药：气血恢复900、法力恢复300。也可在战斗中服用。' }
};
export const DEITY_EXPLORE: Readonly<Record<string, ExploreEntry[]>> = {
  dy_marsh: [{ name: '回光砂', weight: 1, text: '你拨开退水的碎石，从石槽里收起一捧回光砂。' }],
  dy_watch: [{ name: '定风叶', weight: 1, text: '你压住迎风的叶缘，从石隙里采下定风叶。' }],
  dy_peak: [{ name: '寂雷晶', weight: 1, deep: true, text: '你沿着雷痕细搜石缝，找到一块寂雷晶。' }]
};
export const DEITY_CLUES: Readonly<Record<string, string[]>> = {
  dy_marsh: ['回光砂嵌在退水的石槽里；北边石径有运晶者留下的浅痕。货栈收这种砂。'],
  dy_watch: ['硬叶沿石台背风处生长，采下后能带回关口交付告示。'],
  dy_peak: ['雷痕深处藏着晶石，要细搜才看得清；南面的缓坡直落浅滩，不必重走风台。']
};
export const DEITY_BOARD: BoardDef = {
  id: 'deity', title: '云阙关告示', locationId: DEITY_DUTIES.intel.locationId,
  issuerNpcId: DEITY_DUTIES.intel.npcId, slots: ['hunt', 'deliver', 'hunt_elite'], zones: ['deity'], currency: 'mid',
  intro: '尹照将采集与除害的差事列在关口，揭榜办妥后回来交付。'
};

interface DeityEnemyRow {
  key: string; name: string; layer: number; locationId: string; drop: string; tier: 'normal' | 'elite'; guard?: boolean;
}
export const DEITY_ENEMY_DEFS: readonly DeityEnemyRow[] = [
  { key: 'dy_glint_crab', name: '回光甲兽', layer: 1, locationId: 'dy_marsh', drop: '回光砂', tier: 'normal' },
  { key: 'dy_sand_gull', name: '碎砂鸥', layer: 2, locationId: 'dy_marsh', drop: '回光砂', tier: 'normal' },
  { key: 'dy_marsh_warden', name: '滩心晶甲', layer: 3, locationId: 'dy_marsh', drop: '回光砂', tier: 'elite' },
  { key: 'dy_wind_mantis', name: '剪风螳', layer: 4, locationId: 'dy_watch', drop: '定风叶', tier: 'normal' },
  { key: 'dy_leaf_spirit', name: '伏叶灵', layer: 5, locationId: 'dy_watch', drop: '定风叶', tier: 'normal' },
  { key: 'dy_thunder_lizard', name: '雷纹蜥', layer: 7, locationId: 'dy_peak', drop: '寂雷晶', tier: 'normal' },
  { key: 'dy_peak_warden', name: '寂雷石灵', layer: 9, locationId: 'dy_peak', drop: '寂雷晶', tier: 'elite', guard: true }
];

/** Apply every committed entry/layer in order; the baseline includes all nine nascent layers. */
export function generateDeityEnemy(d: DeityEnemyRow): GeneratedEnemy {
  if (!Number.isInteger(d.layer) || d.layer < 1 || d.layer > 9) throw Error('invalid_deity_enemy_layer');
  const danger = DEITY_DANGER[d.locationId];
  if (!Object.hasOwn(DEITY_LOCATIONS, d.locationId) || !['野', '山'].includes(DEITY_LOCATIONS[d.locationId]!.tag)
    || !Number.isInteger(danger) || danger! < 1 || danger! > 5) throw Error('invalid_deity_enemy_location');
  if (d.tier !== 'normal' && d.tier !== 'elite') throw Error('invalid_deity_enemy_tier');
  if (d.guard && d.tier !== 'elite') throw Error('invalid_deity_enemy_guard');
  if (!Object.hasOwn(DEITY_ITEMS, d.drop) || DEITY_ITEMS[d.drop]!.type !== 'mat') throw Error('invalid_deity_enemy_drop');
  const base = goldenBaseline(9, 'mid');
  let hpBase = base.hp, atkBase = base.atk;
  for (const realm of ['nascent', 'spirit'] as const) {
    const g = expandedGrowthOf(realm), target = realm === 'nascent' ? 9 : d.layer;
    hpBase = Math.round(hpBase * g.entryMul); atkBase += g.entryAtk;
    for (let layer = 1; layer < target; layer++) { hpBase = Math.round(hpBase * g.layerMul); atkBase += g.layerAtk; }
  }
  const budget = TIER_BUDGET[d.tier], mul = DANGER_MUL[danger!]!;
  const hp = Math.round((atkBase + .5) * budget.rounds * mul);
  const atk = Math.round(hpBase / budget.killRounds * (1 + (mul - 1) / 2)) + 1;
  return { beast: { key: d.key, name: d.name, hp, atk, drop: d.drop, cult: Math.round(120 * budget.cultMul), locs: [d.locationId], tier: d.tier, ...(d.guard ? { guard: true } : {}) },
    template: { def: 4, res: 12 + Math.floor(d.layer / 3), element: 'earth', styles: ['brute'] } };
}
export const DEITY_ENEMIES: readonly GeneratedEnemy[] = DEITY_ENEMY_DEFS.map(generateDeityEnemy);
export const DEITY_ENEMY_RANKS: Readonly<Record<string, number>> = Object.fromEntries(DEITY_ENEMY_DEFS.map(d => [d.key, 45 + d.layer]));

/** Copy first: reject duplicate IDs or an occupied entrance without mutating the caller's tables. */
export function withDeityRoutes(base: Readonly<Record<string, LocationDef>>): Record<string, LocationDef> {
  const out = Object.fromEntries(Object.entries(base).map(([id, p]) => [id, { ...p, exits: { ...p.exits }, npcs: [...p.npcs] }]));
  for (const [id, p] of Object.entries(DEITY_LOCATIONS)) {
    if (Object.hasOwn(out, id)) throw Error('deity_duplicate_location:' + id);
    out[id] = { ...p, exits: { ...p.exits }, npcs: [...p.npcs] };
  }
  const entry = DEITY_ENTRY, from = out[entry.from];
  if (!from || from.exits[entry.dir] !== undefined) throw Error('deity_occupied_entry:' + entry.from);
  from.exits[entry.dir] = entry.to;
  const reverse: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
  for (const p of Object.values(DEITY_LOCATIONS)) for (const [dir, to] of Object.entries(out[p.key]!.exits)) {
    if (!Object.hasOwn(reverse, dir) || !to || out[to]?.exits[reverse[dir as ExitDir]] !== p.key) throw Error('deity_nonreciprocal_exit:' + p.key);
  }
  return out;
}

/** Validate before registration. Supply both wild and secret-enemy keys to detect global collisions. */
export function validateDeityContent(base: { locations: Readonly<Record<string, LocationDef>>; npcKeys: readonly string[]; enemyKeys: readonly string[]; items: Readonly<Record<string, ItemDef>> }): string[] {
  const errors: string[] = [], seenEnemies = new Set(base.enemyKeys), seenNpcs = new Set(base.npcKeys);
  try { withDeityRoutes(base.locations); } catch (error) { errors.push(String(error)); }
  for (const [id, npc] of Object.entries(DEITY_NPCS)) {
    if (id !== npc.key || seenNpcs.has(npc.key)) errors.push('duplicate_or_invalid_npc:' + id);
    seenNpcs.add(npc.key);
    if (!DEITY_LOCATIONS[npc.loc]?.npcs.includes(npc.key) || npc.home !== npc.loc || npc.tier !== 1 || !npc.anchored || npc.lines.length < 3) errors.push('invalid_duty_npc:' + id);
    if (!Object.hasOwn(DEITY_NPC_DETAILS, id)) errors.push('missing_npc_content:' + id);
  }
  const assigned = new Set<string>();
  for (const [role, duty] of Object.entries(DEITY_DUTIES)) {
    const npc = DEITY_NPCS[duty.npcId];
    if (!npc || npc.loc !== duty.locationId || assigned.has(duty.npcId)) errors.push('invalid_duty_binding:' + role);
    assigned.add(duty.npcId);
  }
  for (const id of Object.keys(DEITY_NPCS)) if (!assigned.has(id)) errors.push('npc_without_duty:' + id);
  for (const [id, p] of Object.entries(DEITY_LOCATIONS)) {
    const layer = DEITY_MIN_LAYER[id], danger = DEITY_DANGER[id];
    const placements = DEITY_PLACEMENTS.filter(x => x.locationId === id);
    if (id !== p.key || !Number.isInteger(layer) || layer! < 1 || layer! > 9 || !Number.isInteger(danger) || danger! < 0 || danger! > 5
      || placements.length !== 1 || placements[0]!.zone !== DEITY_ZONE.key) errors.push('invalid_place_metadata:' + id);
    if (new Set(p.npcs).size !== p.npcs.length || p.npcs.some(n => DEITY_NPCS[n]?.loc !== id)) errors.push('invalid_place_npcs:' + id);
  }
  for (const p of DEITY_PLACEMENTS) if (!Object.hasOwn(DEITY_LOCATIONS, p.locationId)) errors.push('unknown_placement:' + p.locationId);
  const items = { ...base.items, ...DEITY_ITEMS };
  for (const [name, item] of Object.entries(DEITY_ITEMS)) if (Object.hasOwn(base.items, name) || item.key !== name) errors.push('duplicate_or_invalid_item:' + name);
  for (const d of DEITY_ENEMY_DEFS) {
    if (seenEnemies.has(d.key)) errors.push('duplicate_enemy:' + d.key);
    seenEnemies.add(d.key);
    try { generateDeityEnemy(d); } catch (error) { errors.push(String(error) + ':' + d.key); }
  }
  for (const [loc, entries] of Object.entries(DEITY_EXPLORE)) {
    if (!['野', '山'].includes(DEITY_LOCATIONS[loc]?.tag ?? '') || !DEITY_CLUES[loc]?.length) errors.push('invalid_explore_location:' + loc);
    for (const entry of entries) if (items[entry.name]?.type !== 'mat' || !Number.isFinite(entry.weight) || entry.weight <= 0) errors.push('invalid_explore_item:' + entry.name);
  }
  for (const [npc, shop] of Object.entries(DEITY_SHOPS)) {
    if (!DEITY_NPCS[npc]) errors.push('invalid_shop_npc:' + npc);
    for (const name of shop.goods) if (!(items[name]?.price! > 0)) errors.push('invalid_shop_item:' + name);
  }
  const brokerShop = DEITY_SHOPS[DEITY_DUTIES.broker.npcId];
  if (!brokerShop || DEITY_DUTIES.broker.service !== 'sell') errors.push('missing_material_broker');
  for (const [name, item] of Object.entries(DEITY_ITEMS)) {
    if (item.type === 'mat' && (!DEITY_ENEMY_DEFS.some(d => d.drop === name)
      || !Object.values(DEITY_EXPLORE).some(entries => entries.some(entry => entry.name === name)) || !(item.price! > 0))) errors.push('material_without_source_consumer:' + name);
    if (item.type === 'use' && (!Object.values(DEITY_SHOPS).some(shop => (shop.goods as readonly string[]).includes(name)) || !(item.heal || item.mp))) errors.push('medicine_without_source_effect:' + name);
  }
  if (DEITY_BOARD.issuerNpcId !== DEITY_DUTIES.intel.npcId || DEITY_BOARD.locationId !== DEITY_DUTIES.intel.locationId
    || !DEITY_BOARD.zones?.includes(DEITY_ZONE.key) || !DEITY_BOARD.slots.includes('deliver')) errors.push('invalid_board_binding');
  return errors;
}
