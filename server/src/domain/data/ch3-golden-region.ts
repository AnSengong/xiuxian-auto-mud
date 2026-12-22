/**
 * CH3-GOLDEN-CORE-01 · GC-REGION（F 设计稿 §2.5–2.6）——烬灯原（含哑钟峡、伏蛟脊）与借雷坡：地点、材料 / 物品、敌人。
 *
 * 结构照 `ch3-foundation-region.ts`：只增不改（旧地点只多一个出口）、敌人走生成公式（金丹基准 `goldenBaseline`）。
 * 入口接在遗墟主殿（北），另有苍岭山口西侧的高原古道作近路（保持全图赶路跳数不超上限）；借雷坡接雷劫崖（西），筑基九层即可去。金丹层数门槛只认结构化 cultivation，
 * 且金丹开关关闭时没有金丹玩家，这些地点对现有玩家等同不存在（门禁一律拒绝）。数值与名字都是候选。
 */
import type { ExitDir, ItemDef, LocationDef } from '../types.ts';
import type { MapPlacement, MapZone } from './map-groups.ts';
import { DANGER_MUL, TIER_BUDGET, type EnemyTier, type GeneratedEnemy } from './enemy-tiers.ts';
import type { EnemyStyle } from './enemy-battle.ts';
import type { Element } from '../battle/types.ts';
import { CH3_GOLDEN, goldenBaseline } from './ch3-golden.ts';
import { generateFoundationEnemy, foundationRankOf, type FoundationEnemyDef } from './ch3-foundation-region.ts';

export const GOLDEN_ZONE = 'golden' as const;

/* ---------------- 地点 ---------------- */
interface Place extends LocationDef { zone: MapZone; danger: number; minGoldenLayer?: number; minFoundationLayer?: number }
const P = (key: string, name: string, tag: string, danger: number, desc: string, exits: LocationDef['exits'], gate: { g?: number; f?: number }): Place =>
  ({ key, name, tag, zone: GOLDEN_ZONE, danger, desc, exits, npcs: [], ...(gate.g ? { minGoldenLayer: gate.g } : {}), ...(gate.f ? { minFoundationLayer: gate.f } : {}) });

const PLACES: readonly Place[] = [
  /* 初期（烬灯原 · 金丹一层起） */
  P('gd_lamp_plain', '烬灯原', '山', 4, '一片高原，遍地是熄灭的长明灯——前人渡劫前在这里点灯，渡完回来取；没回来的，灯就一直留在原上。风从南边遗墟吹来，灯座间全是灰。',
    { s: 'fd_hall', e: 'cl_kou', n: 'gd_lamp_row', w: 'gd_ash_vale' }, { g: 1 }),
  P('gd_lamp_row', '熄灯阵', '山', 4, '灯座排成一道道环，像一座没人收拾的大阵。有几盏灯芯上还留着一点余温，凑近了会听见极轻的噼啪声。',
    { s: 'gd_lamp_plain', n: 'gd_bell_gorge' }, { g: 1 }),
  P('gd_ash_vale', '灯灰谷', '山', 4, '灯灰被风年复一年吹进低洼处，积成一道谷。踩进去没过脚踝，灰里偶尔翻出一截没烧完的灯芯。',
    { e: 'gd_lamp_plain' }, { g: 1 }),
  /* 中期（哑钟峡 · 金丹四层起） */
  P('gd_bell_gorge', '哑钟峡口', '山', 4, '峡口的石壁上嵌着无数细小的铜屑，风过时没有声音。越往里走，耳朵越像被什么堵住了。',
    { s: 'gd_lamp_row', n: 'gd_bell_tower', e: 'gd_dragon_ridge' }, { g: 4 }),
  P('gd_bell_tower', '无舌钟楼', '山', 4, '峡底一座石楼，楼里挂着一口没有舌的古钟。平时敲不响，只有落雷时才会响，响一次，满峡的鸟都惊起来。',
    { s: 'gd_bell_gorge' }, { g: 4 }),
  /* 后期（伏蛟脊 · 金丹七层起） */
  P('gd_dragon_ridge', '伏蛟脊', '山', 5, '一道长岭，形状像趴着的蛟，鳞一样的岩片在日光下发着冷光。遗墟里那条灵脉蛟的来处，据说就在岭下。',
    { w: 'gd_bell_gorge', n: 'gd_ridge_vein', e: 'gd_ridge_gate' }, { g: 7 }),
  P('gd_ridge_vein', '地脉主干', '山', 5, '岭下的地缝里能听见水声，不是水，是灵脉在流。地面温热，石缝里渗出乳白的浆。',
    { s: 'gd_dragon_ridge' }, { g: 7 }),
  P('gd_ridge_gate', '脊尾天门', '山', 5, '长岭尽头立着两根断柱，中间什么都没有，却让人不敢直着走过去。柱下堆着碎石，碎石里有一点白。',
    { w: 'gd_dragon_ridge' }, { g: 7 }),
  /* 宗外渡劫地（筑基九层可去） */
  P('gd_thunder_slope', '借雷坡', '山', 5, '传说有人在这里借过天雷炼器，坡上的石头全带焦纹。这里不能用宗门的阵盘，但雷击过的木头，只有这里才有。',
    { e: 'fd_cliff' }, { f: 9 })
];

export const CH3_GOLDEN_LOCATIONS: Readonly<Record<string, LocationDef>> = Object.fromEntries(
  PLACES.map((p) => [p.key, { key: p.key, name: p.name, tag: p.tag, npcs: [], desc: p.desc, exits: { ...p.exits } } as LocationDef]));
/** 旧地点各多一个出口：遗墟主殿北 → 烬灯原；雷劫崖西 → 借雷坡；苍岭山口西 → 烬灯原（近路） */
export const CH3_GOLDEN_LINKS: readonly { from: string; dir: ExitDir; to: string }[] = [
  { from: 'fd_hall', dir: 'n', to: 'gd_lamp_plain' },
  { from: 'fd_cliff', dir: 'w', to: 'gd_thunder_slope' },
  /* 近路：苍岭山口西侧的高原古道通烬灯原（保持全图赶路跳数不超 TRAVEL_MAX_HOPS；金丹层数门禁仍在烬灯原各处） */
  { from: 'cl_kou', dir: 'w', to: 'gd_lamp_plain' }
];
export function withGoldenRoutes(base: Record<string, LocationDef>): Record<string, LocationDef> {
  const result = { ...base };
  for (const [id, loc] of Object.entries(CH3_GOLDEN_LOCATIONS)) {
    if (Object.hasOwn(result, id)) throw new Error('ch3_golden_duplicate_location:' + id);
    result[id] = { ...loc, exits: { ...loc.exits }, npcs: [...loc.npcs] };
  }
  for (const link of CH3_GOLDEN_LINKS) {
    const from = result[link.from];
    if (!from || from.exits[link.dir] !== undefined) throw new Error('ch3_golden_occupied_exit:' + link.from + ':' + link.dir);
    result[link.from] = { ...from, exits: { ...from.exits, [link.dir]: link.to } };
  }
  const reverse: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
  for (const [id, loc] of Object.entries(CH3_GOLDEN_LOCATIONS)) {
    for (const [dir, to] of Object.entries(loc.exits)) {
      if (!to || result[to]?.exits[reverse[dir as ExitDir]] !== id) throw new Error('ch3_golden_nonreciprocal_route:' + id);
    }
  }
  return result;
}
export const CH3_GOLDEN_PLACEMENTS: readonly MapPlacement[] = PLACES.map((p) => ({ locationId: p.key, zone: p.zone }));
export const CH3_GOLDEN_DANGER: Readonly<Record<string, number>> = Object.fromEntries(PLACES.map((p) => [p.key, p.danger]));
/** 进入所需金丹层数（缺省 = 无金丹门槛） */
export const CH3_GOLDEN_MIN_LAYER: Readonly<Record<string, number>> = Object.fromEntries(PLACES.filter((p) => p.minGoldenLayer).map((p) => [p.key, p.minGoldenLayer!]));
/** 进入所需筑基层数（借雷坡：筑基九层或已是金丹） */
export const CH3_GOLDEN_MIN_FOUNDATION_LAYER: Readonly<Record<string, number>> = Object.fromEntries(PLACES.filter((p) => p.minFoundationLayer).map((p) => [p.key, p.minFoundationLayer!]));
export const CH3_GOLDEN_GATE_TEXT = '灯原上的灵压比遗墟更重，压得你抬不起脚——这里要金丹的修为才站得住；更深处还得再修几层。';
/** 总开关关闭时，烬灯原与借雷坡对所有人等同不存在（借雷坡不能因为只要筑基九层就提前放行） */
export const CH3_GOLDEN_CLOSED_TEXT = '坡口被雷火封着，眼下过不去。';
export const CH3_GOLDEN_SLOPE_GATE_TEXT = '雷痕还在空气里嗡嗡作响，你的修为撑不住这里的余威——筑基九层圆满之后再来。';
/** 危险度提示的"建议境界"：金丹档按金丹层，借雷坡按筑基九层 */
export const CH3_GOLDEN_ADVICE: Readonly<Record<string, { realmId: 'golden' | 'foundation'; layer: number }>> = Object.fromEntries(
  PLACES.map((p) => [p.key, p.minFoundationLayer ? { realmId: 'foundation' as const, layer: p.minFoundationLayer } : { realmId: 'golden' as const, layer: p.minGoldenLayer ?? 1 }]));

/* ---------------- 材料与物品 ---------------- */
const M = (key: string, price: number, desc: string): ItemDef => ({ key, type: 'mat', price, desc });
export const CH3_GOLDEN_MATERIALS: Record<string, ItemDef> = {
  '灯芯灰': M('灯芯灰', 90, '长明灯烧尽后的灰，捏在手里还有一点余温。烬灯原的初级丹材。'),
  '长明蜡': M('长明蜡', 110, '渡劫者留下的灯蜡，点不燃，也不会化。炼器的人拿它封灵。'),
  '哑钟铜': M('哑钟铜', 150, '哑钟峡石壁里刮下来的铜，敲一敲没有声音。'),
  '雷音石': M('雷音石', 170, '被落雷劈过无数次的石头，贴近耳朵能听见很远的闷响。'),
  '蛟脊骨': M('蛟脊骨', 220, '伏蛟脊岩片下的骨，像蛟的脊椎，一节一节凝着灵脉的光。'),
  '地脉乳': M('地脉乳', 260, '地脉主干渗出的乳白浆，凝在石缝里，是难得的丹引。'),
  '天门石屑': M('天门石屑', 0, '脊尾天门柱下的碎石，白得发亮。没有人收它，也没有标价——结丹之后才会有人问起。'),
  '雷击木': M('雷击木', 120, '被天雷劈过却没死透的木头，焦黑，断面里有一线银光。炼器能挡雷。')
};
export const CH3_GOLDEN_MATERIAL_USE: Readonly<Record<string, 'forge' | 'alchemy' | 'spirit' | 'clue'>> = {
  '灯芯灰': 'alchemy', '长明蜡': 'forge', '哑钟铜': 'forge', '雷音石': 'spirit', '蛟脊骨': 'alchemy', '地脉乳': 'alchemy', '天门石屑': 'clue', '雷击木': 'forge'
};
/** 结丹与渡劫用的专用物品：不可买卖（价格 0），不可直接服用（type mat，use 动作会拒绝）；来源见 CH3_GOLDEN.pill / tribulationPillExchange */
const K = (key: string, desc: string): ItemDef => ({ key, type: 'mat', price: 0, desc });
export const CH3_GOLDEN_ITEMS: Record<string, ItemDef> = {
  [CH3_GOLDEN.pill.itemIds.low]: K(CH3_GOLDEN.pill.itemIds.low, '凝结金丹用的丹药，下品。只能请陈药师炼制，或用宗门贡献兑换。结丹时才会用到，不是拿来直接服用的。'),
  [CH3_GOLDEN.pill.itemIds.mid]: K(CH3_GOLDEN.pill.itemIds.mid, '凝结金丹用的丹药，中品。丹品越高，越容易凝出高品金丹。结丹时才会用到。'),
  [CH3_GOLDEN.pill.itemIds.high]: K(CH3_GOLDEN.pill.itemIds.high, '凝结金丹用的丹药，上品。十分难得。结丹时才会用到。'),
  '回元丹': K('回元丹', '渡劫时服用，回复少量气血。同一种丹一次雷劫只能服一次，要带不同的丹。'),
  '养元丹': K('养元丹', '渡劫时服用，回复气血。同一种丹一次雷劫只能服一次。'),
  '固脉丹': K('固脉丹', '渡劫时服用，回复较多气血。同一种丹一次雷劫只能服一次。'),
  '护心丹': K('护心丹', '渡劫时服用，大幅回复气血。同一种丹一次雷劫只能服一次。'),
  '还阳丹': K('还阳丹', '渡劫时服用，回复极多气血，最难得的渡劫丹。同一种丹一次雷劫只能服一次。'),
  [CH3_GOLDEN.tribulationItems.talisman]: K(CH3_GOLDEN.tribulationItems.talisman, '渡劫时可抵去一道天雷的三成力道，一次性。'),
  [CH3_GOLDEN.tribulationItems.treasure]: K(CH3_GOLDEN.tribulationItems.treasure, '雷击木炼成的护符，渡劫全程每道天雷都会弱一些，一次性。'),
  [CH3_GOLDEN.tribulationItems.array]: K(CH3_GOLDEN.tribulationItems.array, '渡劫阵盘，只能在宗门渡劫台上布设，渡劫全程减伤，一次性。')
};

/* ---------------- 敌人 ---------------- */
export interface GoldenEnemyDef {
  key: string; name: string; tier: Exclude<EnemyTier, 'boss'>;
  /** 数值参照的金丹层数 1~9 */
  layer: number; danger: number;
  styles: readonly EnemyStyle[]; element: Element;
  grindMove?: 'venom' | 'mist'; fleeMalus?: number; defBonus?: number; resBonus?: number;
  drop: string | null; locs: string[]; guard?: boolean;
  /** 推荐的玩家金丹层数（缺省 = layer；精英的 layer 是数值参照层，偏低，故单独写） */
  rankLayer?: number;
}
type Row = Omit<GoldenEnemyDef, 'tier' | 'danger'>;
const zone = (danger: number, rows: { normal: Row[]; elite: Row[]; guard: Row }): GoldenEnemyDef[] => [
  ...rows.normal.map((r) => ({ ...r, tier: 'normal' as const, danger })),
  ...rows.elite.map((r) => ({ ...r, tier: 'elite' as const, danger })),
  { ...rows.guard, tier: 'elite' as const, danger, guard: true }
];
export const CH3_GOLDEN_ENEMY_DEFS: readonly GoldenEnemyDef[] = [
  /* 初期 · 烬灯原（金丹 1~3 层，危险度 4） */
  ...zone(4, {
    normal: [
      { key: 'gd_ash_moth', name: '灰烬蛾', layer: 1, styles: ['swift'], element: 'fire', fleeMalus: 0.1, drop: '灯芯灰', locs: ['gd_lamp_plain'] },
      { key: 'gd_wick_ghost', name: '灯芯鬼', layer: 2, styles: ['grind'], grindMove: 'mist', element: 'fire', resBonus: 2, drop: '灯芯灰', locs: ['gd_lamp_row'] },
      { key: 'gd_wax_golem', name: '烛蜡傀', layer: 2, styles: ['brute'], element: 'earth', defBonus: 2, drop: '长明蜡', locs: ['gd_lamp_row'] },
      { key: 'gd_ash_wolf', name: '灰烬狼', layer: 3, styles: ['swift'], element: 'metal', fleeMalus: 0.1, drop: '灯芯灰', locs: ['gd_ash_vale'] },
      { key: 'gd_lamp_fox', name: '守灯狐', layer: 3, styles: ['grind'], grindMove: 'venom', element: 'wood', drop: '长明蜡', locs: ['gd_lamp_plain'] }
    ],
    elite: [{ key: 'gd_lamp_keeper', name: '熄灯守', layer: 2, rankLayer: 3, styles: ['brute'], element: 'earth', defBonus: 1, drop: '长明蜡', locs: ['gd_lamp_row'] }],
    guard: { key: 'gd_ash_warden', name: '灰谷镇守', layer: 3, rankLayer: 3, styles: ['brute'], element: 'earth', defBonus: 1, drop: '灯芯灰', locs: ['gd_ash_vale'] }
  }),
  /* 中期 · 哑钟峡（金丹 4~6 层，危险度 4） */
  ...zone(4, {
    normal: [
      { key: 'gd_bell_bat', name: '哑钟蝠', layer: 4, styles: ['swift'], element: 'earth', fleeMalus: 0.1, drop: '哑钟铜', locs: ['gd_bell_gorge'] },
      { key: 'gd_echo_wraith', name: '回声魂', layer: 4, styles: ['grind'], grindMove: 'mist', element: 'metal', resBonus: 2, drop: '雷音石', locs: ['gd_bell_gorge'] },
      { key: 'gd_bronze_ape', name: '铜钟猿', layer: 5, styles: ['brute'], element: 'metal', defBonus: 2, drop: '哑钟铜', locs: ['gd_bell_tower'] },
      { key: 'gd_thunder_toad', name: '雷音蟾', layer: 5, styles: ['grind'], grindMove: 'venom', element: 'wood', drop: '雷音石', locs: ['gd_bell_gorge'] },
      { key: 'gd_toll_shade', name: '鸣钟影', layer: 6, styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 3, drop: '雷音石', locs: ['gd_bell_tower'] }
    ],
    elite: [{ key: 'gd_bell_lord', name: '无舌钟灵', layer: 4, rankLayer: 5, styles: ['swift', 'brute'], element: 'metal', fleeMalus: 0.1, drop: '哑钟铜', locs: ['gd_bell_tower'] }],
    guard: { key: 'gd_tower_guard', name: '钟楼石将', layer: 4, rankLayer: 6, styles: ['brute'], element: 'earth', defBonus: 1, drop: '哑钟铜', locs: ['gd_bell_tower'] }
  }),
  /* 后期 · 伏蛟脊（金丹 7~9 层，危险度 5） */
  ...zone(5, {
    normal: [
      { key: 'gd_ridge_serpent', name: '伏脊蛟蛇', layer: 7, styles: ['grind'], grindMove: 'venom', element: 'water', drop: '蛟脊骨', locs: ['gd_dragon_ridge'] },
      { key: 'gd_bone_hound', name: '蛟骨犬', layer: 7, styles: ['swift'], element: 'wood', fleeMalus: 0.15, drop: '蛟脊骨', locs: ['gd_dragon_ridge'] },
      { key: 'gd_vein_wyrm', name: '地脉蠕龙', layer: 8, styles: ['brute'], element: 'earth', defBonus: 2, drop: '地脉乳', locs: ['gd_ridge_vein'] },
      { key: 'gd_milk_wisp', name: '乳灵火', layer: 8, styles: ['grind'], grindMove: 'mist', element: 'fire', resBonus: 3, drop: '地脉乳', locs: ['gd_ridge_vein'] },
      { key: 'gd_gate_shade', name: '天门残影', layer: 9, styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 3, drop: '蛟脊骨', locs: ['gd_ridge_gate'] }
    ],
    elite: [
      { key: 'gd_ridge_lord', name: '伏蛟王', layer: 4, rankLayer: 8, styles: ['brute', 'regen'], element: 'water', defBonus: 1, drop: '蛟脊骨', locs: ['gd_dragon_ridge'] },
      { key: 'gd_vein_king', name: '脉心巨蠕', layer: 5, rankLayer: 9, styles: ['brute'], element: 'earth', defBonus: 1, drop: '地脉乳', locs: ['gd_ridge_vein'] }
    ],
    guard: { key: 'gd_gate_guard', name: '天门守', layer: 5, rankLayer: 9, styles: ['brute'], element: 'earth', defBonus: 1, drop: '天门石屑', locs: ['gd_ridge_gate'] }
  })
];
/** 借雷坡：给筑基九层的玩家，按筑基生成公式（金丹档怪不会出在这里） */
export const CH3_GOLDEN_SLOPE_DEFS: readonly FoundationEnemyDef[] = [
  { key: 'gd_scorch_hound', name: '焦纹犬', tier: 'normal', layer: 7, danger: 5, styles: ['swift'], element: 'fire', fleeMalus: 0.1, drop: '雷击木', locs: ['gd_thunder_slope'] },
  { key: 'gd_thunder_sprite', name: '借雷灵', tier: 'normal', layer: 8, danger: 5, styles: ['grind'], grindMove: 'mist', element: 'metal', resBonus: 2, drop: '雷击木', locs: ['gd_thunder_slope'] },
  { key: 'gd_slope_warden', name: '坡上雷守', tier: 'elite', layer: 3, rankLayer: 9, danger: 5, styles: ['brute'], element: 'metal', defBonus: 1, drop: '雷击木', locs: ['gd_thunder_slope'] }
];

/** 强度阶：金丹 k 层 = 27 + k；借雷坡的筑基档怪沿用筑基阶 */
export const goldenEnemyRankOf = (d: Pick<GoldenEnemyDef, 'layer' | 'rankLayer'>): number => CH3_GOLDEN.rankBase + (d.rankLayer ?? d.layer);
export const CH3_GOLDEN_ENEMY_RANKS: Readonly<Record<string, number>> = Object.freeze({
  ...Object.fromEntries(CH3_GOLDEN_ENEMY_DEFS.map((d) => [d.key, goldenEnemyRankOf(d)])),
  ...Object.fromEntries(CH3_GOLDEN_SLOPE_DEFS.map((d) => [d.key, foundationRankOf(d)]))
});

export function generateGoldenEnemy(d: GoldenEnemyDef): GeneratedEnemy {
  const base = goldenBaseline(d.layer, 'mid');
  const dpr = base.atk + 0.5;
  const t = TIER_BUDGET[d.tier];
  const mul = DANGER_MUL[Math.max(1, Math.min(5, d.danger))]!;
  const hp = Math.max(1, Math.round(dpr * t.rounds * mul));
  const atkMul = 1 + (mul - 1) / 2;
  const atk = Math.max(1, Math.round((base.hp / t.killRounds) * atkMul) + 1);
  const template = {
    def: d.defBonus ?? 0,
    res: 6 + Math.floor(d.layer / 3) + (d.resBonus ?? 0),
    element: d.element,
    styles: d.styles,
    ...(d.grindMove ? { grindMove: d.grindMove } : {}),
    ...(d.grindMove === 'mist' ? { magic: Math.round(atk * 0.8) } : {}),
    ...(d.fleeMalus !== undefined ? { fleeMalus: d.fleeMalus } : {})
  };
  return {
    beast: { key: d.key, name: d.name, hp, atk, drop: d.drop, cult: Math.round(CH3_GOLDEN.killCult * t.cultMul), locs: [...d.locs], tier: d.tier, ...(d.guard ? { guard: true } : {}) },
    template
  };
}
export const CH3_GOLDEN_ENEMIES: readonly GeneratedEnemy[] = [
  ...CH3_GOLDEN_ENEMY_DEFS.map(generateGoldenEnemy),
  ...CH3_GOLDEN_SLOPE_DEFS.map(generateFoundationEnemy)
];

/** 配置自检：坏配置加载即报 */
export function validateGoldenRegion(existingKeys: readonly string[], knownItems: Readonly<Record<string, unknown>>): string[] {
  const errs: string[] = [];
  const seen = new Set(existingKeys);
  const placeKeys = new Set(PLACES.map((p) => p.key));
  for (const d of [...CH3_GOLDEN_ENEMY_DEFS, ...CH3_GOLDEN_SLOPE_DEFS]) {
    if (seen.has(d.key)) errs.push(d.key + ': key 重复');
    seen.add(d.key);
    if (!(Number.isInteger(d.layer) && d.layer >= 1 && d.layer <= 9)) errs.push(d.key + ': 层数须为 1~9');
    if (!(Number.isInteger(d.danger) && d.danger >= 1 && d.danger <= 5)) errs.push(d.key + ': 危险度须为 1~5');
    if (d.guard && d.tier !== 'elite') errs.push(d.key + ': 只有精英能守点');
    if (d.styles.includes('grind') && !d.grindMove) errs.push(d.key + ': 缠斗须指定毒或妖雾');
    if (d.drop && !Object.hasOwn(knownItems, d.drop)) errs.push(d.key + ': 掉落物品未登记 ' + d.drop);
    for (const loc of d.locs) if (!placeKeys.has(loc)) errs.push(d.key + ': 出没地点未定义 ' + loc);
  }
  return errs;
}
