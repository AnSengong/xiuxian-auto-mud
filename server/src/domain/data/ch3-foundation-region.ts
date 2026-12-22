/**
 * CH3-G2-FOUNDATION-REGIONS-01（A+B 混合，D-CH3-G2-GROWTH-G2-01）——筑基档区域、敌人、材料。
 *
 * B：苍岭 / 黑水泽深处 4 个外环节点（筑基 1~3 层档，危险度 3，沿用现有底图）；
 * A：独立区域「断碑遗墟」（zone key `foundation`）7 个节点（危险度 4~5，材料更好；4 层 / 7 层起分段入门）。
 * 数值全是**候选**：筑基基准玩家 = 炼气九层基准 + 筑基一层成长（G2：气血/灵力 +8% 每层、攻伐 +2 每层），
 * 敌人仍按 D-290 的「同层基准玩家、无境界差倍率」推；名字 / 描述 / 掉落都是候选，改定只改这张表。
 * 筑基二至九层的**玩家**效果尚未实现（G2-LAYERS 另批）：层数门槛的节点现在只是数据，进不去也不影响现有玩家。
 */
import type { ExitDir, ItemDef, LocationDef } from '../types.ts';
import type { MapPlacement, MapZone } from './map-groups.ts';
import { DANGER_MUL, TIER_BUDGET, layerBaseline, type EnemyTier, type GeneratedEnemy } from './enemy-tiers.ts';
import type { EnemyStyle } from './enemy-battle.ts';
import type { Element } from '../battle/types.ts';
import { CH3_FOUNDATION } from './ch3-foundation.ts';

export const FOUNDATION_ZONE = 'foundation' as const;

/* ---------------- 地点 ---------------- */
interface Place extends LocationDef { zone: MapZone; danger: number; minFoundationLayer?: number }
const P = (key: string, name: string, tag: string, zone: MapZone, danger: number, desc: string, exits: LocationDef['exits'], minFoundationLayer?: number): Place =>
  ({ key, name, tag, zone, danger, desc, exits, npcs: [], ...(minFoundationLayer ? { minFoundationLayer } : {}) });

const PLACES: readonly Place[] = [
  /* ---- B：外环深处（筑基 1~3 层 · 危险度 3；炼气修士可以进，只提示危险） ---- */
  P('fd_den', '兽穴深窟', '山', 'cangling', 3, '穴口的热风一直吹进深处，地上的骨头越来越大。岩壁上有新蹭出来的亮痕，高过人头。',
    { s: 'cl_shouxue' }),
  P('fd_aerie', '鹰巢高崖', '山', 'cangling', 3, '鹰愁涧对岸的崖壁，巢连着巢。崖顶有一道被风磨平的石阶，往东通向一片看不清的残墟。',
    { w: 'cl_yingchou', e: 'fd_gate' }),
  P('fd_mire', '磷火雾沼', '野', 'heishui', 3, '雾林再往东，脚下的土变成了会呼吸的软泥。磷火不再引路，成片地浮在沼面上。',
    { w: 'hs_wulin' }),
  P('fd_hold', '沉船底舱', '野', 'heishui', 3, '船腹被撕开一道口，底舱灌满了黑水。水面下有铜器在发光，也有什么东西在守着。',
    { n: 'hs_chenchuan' }),

  /* ---- A：断碑遗墟（独立区域） ---- */
  P('fd_gate', '遗墟外围', '山', FOUNDATION_ZONE, 4, '石阶尽头是一圈半塌的残阵，阵眼里还有灵压。炼气的修为在这里站不稳；往南的驿站就在身后。残阵旁立着一块告示木牌，往来闯墟的人都把差事挂在上面。',
    { s: 'ch3_trade_post', w: 'fd_aerie', n: 'fd_stele', e: 'fd_sword' }, 1),
  P('fd_stele', '碑林', '山', FOUNDATION_ZONE, 4, '成片的断碑插在碎石里，碑面上的字被什么人一刀一刀削去。有的碑还在轻轻震。',
    { s: 'fd_gate', n: 'fd_court' }, 4),
  P('fd_sword', '断剑冢', '山', FOUNDATION_ZONE, 4, '土堆里全是折断的剑，剑身上的纹各不相同。风一吹，满冢的断刃一齐发出低鸣。',
    { w: 'fd_gate' }, 4),
  P('fd_court', '洞府外院', '山', FOUNDATION_ZONE, 4, '一座崖壁里凿出来的洞府，门前的庭院还留着灵田的轮廓。石门紧闭，门前有东西在巡。',
    { s: 'fd_stele', n: 'fd_cliff' }, 4),
  P('fd_cliff', '雷劫崖', '山', FOUNDATION_ZONE, 5, '崖面焦黑，到处是被雷劈开的纹路。空气里有金属的味道，头发会一根根立起来。',
    { s: 'fd_court', e: 'fd_vein', n: 'fd_hall' }, 7),
  P('fd_vein', '灵脉裂口', '山', FOUNDATION_ZONE, 5, '大地裂开一道口子，灵气像水一样往外涌。裂口边缘的石头是温的，脉里有东西在游。',
    { w: 'fd_cliff' }, 7),
  P('fd_hall', '遗墟主殿', '山', FOUNDATION_ZONE, 5, '遗墟最深处的大殿，梁柱还立着。殿门敞开，殿里的黑暗比外面更稠，有一点晶光在深处亮着。',
    { s: 'fd_cliff' }, 7)
];

export const CH3_FOUNDATION_LOCATIONS: Readonly<Record<string, LocationDef>> = Object.fromEntries(
  PLACES.map((p) => [p.key, { key: p.key, name: p.name, tag: p.tag, npcs: [], desc: p.desc, exits: { ...p.exits } } as LocationDef]));
/** 接到旧地点的出口（旧地点各加**一个**新出口，名字 / 描述 / NPC 一字不动） */
export const CH3_FOUNDATION_LINKS: readonly { from: string; dir: ExitDir; to: string }[] = [
  { from: 'cl_shouxue', dir: 'n', to: 'fd_den' },
  { from: 'cl_yingchou', dir: 'e', to: 'fd_aerie' },
  { from: 'hs_wulin', dir: 'e', to: 'fd_mire' },
  { from: 'hs_chenchuan', dir: 's', to: 'fd_hold' },
  { from: 'ch3_trade_post', dir: 'n', to: 'fd_gate' }
];
/** 只增不改：新增 11 个地点，旧地点各多一个出口；占用的出口 / 缺失的旧地点 / 不互惠都直接报错 */
export function withFoundationRoutes(base: Record<string, LocationDef>): Record<string, LocationDef> {
  const result = { ...base };
  for (const [id, loc] of Object.entries(CH3_FOUNDATION_LOCATIONS)) {
    if (Object.hasOwn(result, id)) throw new Error('ch3_foundation_duplicate_location:' + id);
    result[id] = { ...loc, exits: { ...loc.exits }, npcs: [...loc.npcs] };
  }
  for (const link of CH3_FOUNDATION_LINKS) {
    const from = result[link.from];
    if (!from || from.exits[link.dir] !== undefined) throw new Error('ch3_foundation_occupied_exit:' + link.from + ':' + link.dir);
    result[link.from] = { ...from, exits: { ...from.exits, [link.dir]: link.to } };
  }
  const reverse: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
  for (const [id, loc] of Object.entries(CH3_FOUNDATION_LOCATIONS)) {
    for (const [dir, to] of Object.entries(loc.exits)) {
      if (!to || result[to]?.exits[reverse[dir as ExitDir]] !== id) throw new Error('ch3_foundation_nonreciprocal_route:' + id);
    }
  }
  return result;
}
export const CH3_FOUNDATION_PLACEMENTS: readonly MapPlacement[] = PLACES.map((p) => ({ locationId: p.key, zone: p.zone }));
export const CH3_FOUNDATION_DANGER: Readonly<Record<string, number>> = Object.fromEntries(PLACES.map((p) => [p.key, p.danger]));
/** 进入某地点所需的筑基层数（门禁读它；缺省 = 无层数门槛） */
export const CH3_FOUNDATION_MIN_LAYER: Readonly<Record<string, number>> =
  Object.fromEntries(PLACES.filter((p) => p.minFoundationLayer).map((p) => [p.key, p.minFoundationLayer!]));
/** 危险度提示里的"建议境界"：筑基档地点按筑基层数提示（旧表只有炼气层）。B 区 1 层，A 区取各自的层数门槛。 */
export const CH3_FOUNDATION_ADVICE_LAYER: Readonly<Record<string, number>> = Object.fromEntries(PLACES.map((p) => [p.key, p.minFoundationLayer ?? 1]));
export const CH3_FOUNDATION_GATE_TEXT = '残阵的灵压把你推了回来——这里要筑基的修为才站得住；更深处还得再修几层。';

/* ---------------- 材料 ---------------- */
const M = (key: string, price: number, desc: string): ItemDef => ({ key, type: 'mat', price, desc });
export const CH3_FOUNDATION_MATERIALS: Record<string, ItemDef> = {
  '沼魂苔': M('沼魂苔', 36, '磷火雾沼里才长的苔，沤了一层魂火，摸上去微凉。灵性材料，坊市收。'),
  '旧船铜': M('旧船铜', 45, '沉船底舱捞出来的铜件，被黑水泡了几十年，敲起来仍有清音。'),
  '遗墟灵铁': M('遗墟灵铁', 58, '遗墟里残剑断刃的铁，杂质少，灵气重。炼器的人愿意出价。'),
  '碑灵砂': M('碑灵砂', 65, '断碑上震落的细砂，抓在手里会微微发热。灵性材料，坊市收。'),
  '雷纹角': M('雷纹角', 85, '雷纹兽头上的角，纹路是雷劈出来的。丹房拿去入药。'),
  '灵脉蛟髓': M('灵脉蛟髓', 100, '灵脉蛟的骨髓，凝成半透明的块。极好的丹材。'),
  '脉心晶': M('脉心晶', 0, '一颗拳头大的晶，里面有一条细细的脉在流动。没有人收它，也没有标价——结丹前才会有人问起。')
};
export const CH3_FOUNDATION_MATERIAL_USE: Readonly<Record<string, 'forge' | 'alchemy' | 'spirit' | 'clue'>> = {
  '沼魂苔': 'spirit', '旧船铜': 'forge', '遗墟灵铁': 'forge', '碑灵砂': 'spirit',
  '雷纹角': 'alchemy', '灵脉蛟髓': 'alchemy', '脉心晶': 'clue'
};

/* ---------------- 敌人 ---------------- */
/** 筑基第 layer 层的基准玩家（G2：气血 +8% 每层、攻伐 +2 每层；一层 = 炼气九层基准 + 筑基一层成长） */
export function foundationBaseline(layer: number): { hp: number; atk: number; dpr: number } {
  const k = Math.max(1, Math.min(9, Math.floor(layer)));
  const nine = layerBaseline(9);
  const hp = Math.round((nine.hp + CH3_FOUNDATION.hpGrowth) * 1.08 ** (k - 1));
  const atk = nine.atk + CH3_FOUNDATION.atkGrowth + 2 * (k - 1);
  return { hp, atk, dpr: atk + 0.5 };
}

/**
 * 击杀修为（未乘境界系数）：筑基档敌人统一 10×档位倍数。实际 = 此值 ×(1+境界×0.1)=×1.9，约 18~21 修为/10 体力，
 * 与打坐（约 18）同量级——使 B 曲线（按打坐反推）对打坐 / 狩猎两种玩法都大致成立；见 CH3-G2-PACING。
 */
export const FOUNDATION_KILL_CULT = 10;
export interface FoundationEnemyDef {
  key: string; name: string; tier: Exclude<EnemyTier, 'boss'>;
  /** 数值参照的筑基层数 1~9（普通怪 ≈ 推荐玩家层；危险度 4/5 的精英 / 守点按 --sweep 实测下移 2~4 层，使推荐层玩家约 30~55% 胜、其余抽身，见 region.json） */
  layer: number; danger: number;
  styles: readonly EnemyStyle[]; element: Element;
  grindMove?: 'venom' | 'mist'; fleeMalus?: number; defBonus?: number; resBonus?: number;
  drop: string | null; locs: string[]; guard?: boolean;
  /** 推荐的玩家筑基层数（缺省 = layer；危险度 4/5 的精英 layer 是数值参照层、会偏低，故单独写） */
  rankLayer?: number;
}
type Row = Omit<FoundationEnemyDef, 'tier' | 'danger'>;
const zone = (danger: number, rows: { normal: Row[]; elite: Row; guard?: Row }): FoundationEnemyDef[] => [
  ...rows.normal.map((r) => ({ ...r, tier: 'normal' as const, danger })),
  { ...rows.elite, tier: 'elite' as const, danger },
  ...(rows.guard ? [{ ...rows.guard, tier: 'elite' as const, danger, guard: true }] : [])
];

export const CH3_FOUNDATION_ENEMY_DEFS: readonly FoundationEnemyDef[] = [
  /* B · 危险度 3 */
  ...zone(3, {
    normal: [
      { key: 'fd_cave_bear', name: '穴居岩熊王', layer: 1, styles: ['brute'], element: 'earth', drop: '熊胆', locs: ['fd_den'] },
      { key: 'fd_cliff_hawk', name: '崖鹰', layer: 1, styles: ['swift'], element: 'fire', fleeMalus: 0.1, drop: '鹰羽', locs: ['fd_aerie'] },
      { key: 'fd_mire_toad', name: '沼蟾', layer: 1, styles: ['grind'], grindMove: 'venom', element: 'wood', drop: '沼魂苔', locs: ['fd_mire'] },
      { key: 'fd_ghost_fire', name: '磷火鬼', layer: 2, styles: ['grind'], grindMove: 'mist', element: 'fire', resBonus: 1, drop: '磷火珠', locs: ['fd_mire'] },
      { key: 'fd_wreck_crab', name: '铜甲蟹', layer: 2, styles: ['brute'], element: 'water', defBonus: 1, drop: '旧船铜', locs: ['fd_hold'] }
    ],
    elite: { key: 'fd_python_elder', name: '老蟒', layer: 2, styles: ['grind', 'regen'], grindMove: 'venom', element: 'wood', drop: '下品妖丹', locs: ['fd_den'] },
    guard: { key: 'fd_turtle_king', name: '老鳖王', layer: 3, rankLayer: 3, styles: ['brute'], element: 'water', defBonus: 1, drop: '老鳖甲', locs: ['fd_hold'] }
  }),
  { key: 'fd_twin_hawk', name: '双翼鹰首领', tier: 'elite', layer: 2, danger: 3, styles: ['swift', 'brute'], element: 'metal', fleeMalus: 0.15, drop: '鹰羽', locs: ['fd_aerie'] },
  { key: 'fd_bog_witch', name: '沼鬼巫', tier: 'elite', layer: 3, danger: 3, styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 2, drop: '沼魂苔', locs: ['fd_mire'] },

  /* A · 遗墟外围（层 1+，危险度 4） */
  ...zone(4, {
    normal: [
      { key: 'fd_ruin_wolf', name: '遗墟骨狼', layer: 3, styles: ['swift'], element: 'metal', fleeMalus: 0.1, drop: '遗墟灵铁', locs: ['fd_gate'] },
      { key: 'fd_stone_bat', name: '碑蝠', layer: 3, styles: ['swift'], element: 'earth', fleeMalus: 0.1, drop: '碑灵砂', locs: ['fd_gate'] }
    ],
    elite: { key: 'fd_gate_ghoul', name: '守门尸将', layer: 2, rankLayer: 4, styles: ['brute'], element: 'earth', defBonus: 1, drop: '遗墟灵铁', locs: ['fd_gate'] }
  }),
  /* A · 师承险地（层 4+，危险度 4） */
  ...zone(4, {
    normal: [
      { key: 'fd_stele_spirit', name: '碑灵', layer: 4, styles: ['grind'], grindMove: 'mist', element: 'metal', resBonus: 2, drop: '碑灵砂', locs: ['fd_stele'] },
      { key: 'fd_sword_puppet', name: '剑傀', layer: 4, styles: ['swift'], element: 'metal', fleeMalus: 0.1, drop: '遗墟灵铁', locs: ['fd_stele'] },
      { key: 'fd_blade_wraith', name: '断剑魂', layer: 5, styles: ['grind'], grindMove: 'mist', element: 'metal', resBonus: 1, drop: '遗墟灵铁', locs: ['fd_sword'] },
      { key: 'fd_rust_golem', name: '锈甲傀', layer: 5, styles: ['brute'], element: 'metal', defBonus: 2, drop: '遗墟灵铁', locs: ['fd_sword'] },
      { key: 'fd_court_ghost', name: '府中旧影', layer: 6, styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 2, drop: '碑灵砂', locs: ['fd_court'] }
    ],
    elite: { key: 'fd_sword_lord', name: '剑冢之主', layer: 4, rankLayer: 5, styles: ['swift', 'brute'], element: 'metal', fleeMalus: 0.1, drop: '遗墟灵铁', locs: ['fd_sword'] },
    guard: { key: 'fd_court_guard', name: '守府石将', layer: 4, rankLayer: 6, styles: ['brute'], element: 'earth', defBonus: 1, drop: '碑灵砂', locs: ['fd_court'] }
  }),
  /* A · 结丹前路（层 7+，危险度 5） */
  ...zone(5, {
    normal: [
      { key: 'fd_thunder_beast', name: '雷纹兽', layer: 7, styles: ['swift'], element: 'metal', fleeMalus: 0.1, drop: '雷纹角', locs: ['fd_cliff'] },
      { key: 'fd_storm_hawk', name: '雷隼', layer: 8, styles: ['swift'], element: 'fire', fleeMalus: 0.15, drop: '雷纹角', locs: ['fd_cliff'] },
      { key: 'fd_vein_snake', name: '脉蛇', layer: 8, styles: ['grind'], grindMove: 'venom', element: 'wood', drop: '灵脉蛟髓', locs: ['fd_vein'] },
      { key: 'fd_vein_wisp', name: '脉火', layer: 9, styles: ['grind'], grindMove: 'mist', element: 'fire', resBonus: 2, drop: '灵脉蛟髓', locs: ['fd_vein'] },
      { key: 'fd_hall_shade', name: '殿中残影', layer: 9, styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 3, drop: '灵脉蛟髓', locs: ['fd_hall'] }
    ],
    elite: { key: 'fd_thunder_king', name: '雷纹兽王', layer: 3, rankLayer: 7, styles: ['brute'], element: 'metal', defBonus: 1, drop: '雷纹角', locs: ['fd_cliff'] },
    guard: { key: 'fd_hall_guard', name: '遗墟守卫', layer: 5, rankLayer: 9, styles: ['brute'], element: 'earth', defBonus: 1, drop: '脉心晶', locs: ['fd_hall'] }
  }),
  { key: 'fd_vein_dragon', name: '灵脉蛟', tier: 'elite', layer: 4, rankLayer: 8, danger: 5, styles: ['brute', 'regen'], element: 'water', defBonus: 1, drop: '灵脉蛟髓', locs: ['fd_vein'] }
];

/** 动态生成（委托 / 告示 / 奇遇）用的强度阶：筑基 k 层 = 9 + k（与玩家 rank 同一把尺） */
export function foundationRankOf(d: Pick<FoundationEnemyDef, 'layer' | 'rankLayer'>): number { return 9 + (d.rankLayer ?? d.layer); }

export function generateFoundationEnemy(d: FoundationEnemyDef): GeneratedEnemy {
  const base = foundationBaseline(d.layer);
  const t = TIER_BUDGET[d.tier];
  const mul = DANGER_MUL[Math.max(1, Math.min(5, d.danger))]!;
  const hp = Math.max(1, Math.round(base.dpr * t.rounds * mul));
  const atkMul = 1 + (mul - 1) / 2;
  const atk = Math.max(1, Math.round((base.hp / t.killRounds) * atkMul) + 1);
  const template = {
    def: d.defBonus ?? 0,
    res: 3 + Math.floor(d.layer / 3) + (d.resBonus ?? 0),
    element: d.element,
    styles: d.styles,
    ...(d.grindMove ? { grindMove: d.grindMove } : {}),
    ...(d.grindMove === 'mist' ? { magic: Math.round(atk * 0.8) } : {}),
    ...(d.fleeMalus !== undefined ? { fleeMalus: d.fleeMalus } : {})
  };
  return {
    beast: {
      key: d.key, name: d.name, hp, atk, drop: d.drop, cult: Math.round(FOUNDATION_KILL_CULT * t.cultMul),
      locs: [...d.locs], tier: d.tier, ...(d.guard ? { guard: true } : {})
    },
    template
  };
}
export const CH3_FOUNDATION_ENEMIES = CH3_FOUNDATION_ENEMY_DEFS.map(generateFoundationEnemy);

/** 配置自检：坏配置加载即报 */
export function validateFoundationRegion(existingKeys: readonly string[], knownItems: Readonly<Record<string, unknown>>): string[] {
  const errs: string[] = [];
  const seen = new Set(existingKeys);
  const placeKeys = new Set(PLACES.map((p) => p.key));
  for (const d of CH3_FOUNDATION_ENEMY_DEFS) {
    if (seen.has(d.key)) errs.push(d.key + ': key 重复');
    seen.add(d.key);
    if (!(Number.isInteger(d.layer) && d.layer >= 1 && d.layer <= 9)) errs.push(d.key + ': 筑基层数须为 1~9');
    if (!(Number.isInteger(d.danger) && d.danger >= 1 && d.danger <= 5)) errs.push(d.key + ': 危险度须为 1~5');
    if (d.guard && d.tier !== 'elite') errs.push(d.key + ': 只有精英能守点');
    if (d.styles.includes('grind') && !d.grindMove) errs.push(d.key + ': 缠斗须指定毒或妖雾');
    if (d.drop && !Object.hasOwn(knownItems, d.drop)) errs.push(d.key + ': 掉落物品未登记 ' + d.drop);
    for (const loc of d.locs) if (!placeKeys.has(loc)) errs.push(d.key + ': 出没地点未定义 ' + loc);
  }
  return errs;
}
