/**
 * 小镇随机风貌与时局（纯规则模块，零 IO、确定性）。
 *
 * 纪律：
 * 1. 每 3 个世界日构成一个周期（cycle = floor((day - 1) / 3)），同一小镇同周期全服共享一份镇志；
 * 2. 时局种子由 (worldSeed, townId, cycle) 结合当前世界变量（繁荣度/商路安全/粮压/黑风寨势力）加权确定性抽取；
 * 3. 规则层决定温和数值修正（奇遇修为/灵石倍率微调、检定 +1、托管游历权重微调），大模型只拟当期风貌标题、街景速写与 2 条坊间流言。
 */
import type { WorldVarMap } from './types.ts';
import { hashSeed } from './store.ts';
import { isCleanWorldFlavorText, stripTextWrappers } from './world-style-guards.ts';

export const TOWN_GAZETTE_CYCLE_DAYS = 3;

export type TownId = 'qingshi' | 'hewan' | 'yunji' | 'neighbor';
export type TownSeedKind =
  | 'herb_bloom'
  | 'merchant_fair'
  | 'night_mist'
  | 'wanderers_gather'
  | 'spirit_tide'
  | 'lean_season';

export interface TownDef {
  readonly id: TownId;
  readonly name: string;
  readonly flavor: string;
  readonly locations: readonly string[];
}

export const TOWNS: Readonly<Record<TownId, TownDef>> = Object.freeze({
  qingshi: {
    id: 'qingshi',
    name: '青石镇',
    flavor: '青石老街、枯井无字碑、酒肆药铺与铁匠炉火',
    locations: ['zhenzhong', 'jiushi', 'yaopu', 'tiepu', 'beimen']
  },
  hewan: {
    id: 'hewan',
    name: '河湾村',
    flavor: '青蒲渡口、渔网矮墙、石磨与水岸烟火',
    locations: ['hewan', 'qinghedu', 'dongyi']
  },
  yunji: {
    id: 'yunji',
    name: '云集坊市',
    flavor: '散修摊位、收购行、符纸灵谷与商队车马',
    locations: ['yj_kou', 'yj_jie', 'yj_shouhuo', 'yj_shangdao', 'yj_huozhan']
  },
  neighbor: {
    id: 'neighbor',
    name: '柳溪镇',
    flavor: '旧渡口、荒村田埂、老矿棚与清冷铺面',
    locations: ['lz_zhen', 'lz_huangcun', 'lz_tiangeng', 'lz_kuangkeng', 'lz_jiudu']
  }
});

const LOC_TO_TOWN: Readonly<Record<string, TownId>> = Object.freeze(
  Object.fromEntries(
    Object.values(TOWNS).flatMap(t => t.locations.map(loc => [loc, t.id] as const))
  )
);

export function townIdForLocation(loc: string): TownId | null {
  return Object.hasOwn(LOC_TO_TOWN, loc) ? LOC_TO_TOWN[loc]! : null;
}

export function townDefOf(townId: TownId): TownDef {
  return TOWNS[townId];
}

export function gazetteCycleOfDay(day: number, cycleDays = TOWN_GAZETTE_CYCLE_DAYS): number {
  const safeDay = Number.isFinite(day) ? Math.max(1, Math.trunc(day)) : 1;
  const safeSpan = Number.isFinite(cycleDays) ? Math.max(1, Math.trunc(cycleDays)) : TOWN_GAZETTE_CYCLE_DAYS;
  return Math.floor((safeDay - 1) / safeSpan);
}

export interface TownGazetteMods {
  cultBonusPct?: number;      // 0..15
  stonesBonusPct?: number;    // 0..15
  exploreCheckMod?: number;   // 0..1
  talkWeightMod?: number;     // -6..+10
  cultivateWeightMod?: number;// 0..+10
  exploreWeightMod?: number;  // 0..+10
}

export interface TownGazetteRecord {
  townId: TownId;
  townName: string;
  cycle: number;
  seedKind: TownSeedKind;
  seedLabel: string;
  title: string;
  sketch: string;
  rumors: [string, string];
  mods: TownGazetteMods;
  modsSummary: string;
  source: 'rule' | 'ai';
  createdDay: number;
  createdTick: number;
}

interface SeedSpec {
  readonly kind: TownSeedKind;
  readonly label: string;
  readonly mods: TownGazetteMods;
  readonly summary: string;
  readonly buildRule: (town: TownDef) => { title: string; sketch: string; rumors: [string, string] };
}

export const TOWN_SEED_SPECS: Readonly<Record<TownSeedKind, SeedSpec>> = Object.freeze({
  herb_bloom: {
    kind: 'herb_bloom',
    label: '草木丰茂',
    mods: { exploreCheckMod: 1, exploreWeightMod: 8 },
    summary: '采药探查更易得手（当地检定 +1）',
    buildRule: (town) => ({
      title: `${town.name}草木抽新`,
      sketch: `连日细雨润过山脚，${town.name}周遭湿气清润，巷口药气比往日更浓，不少采药客天未亮便背篓出门。`,
      rumors: [
        `听药铺伙计念叨，近来${town.name}外坡上的野药长势比往年好上不少。`,
        `有早起赶路的脚夫说，林边清晨常闻见一股淡苦的灵草气息。`
      ]
    })
  },
  merchant_fair: {
    kind: 'merchant_fair',
    label: '行商云集',
    mods: { stonesBonusPct: 15, talkWeightMod: 6 },
    summary: '商旅往来兴旺（奇遇灵石收益略增）',
    buildRule: (town) => ({
      title: `${town.name}商旅骤多`,
      sketch: `外地来的驮队与走方货郎陆续在${town.name}落脚，街面铺子早早卸下门板，茶棚里满是讨价还价与各地口音。`,
      rumors: [
        `茶棚里有人议论，这批过路行商带着山外少见的灵材消息，手头颇宽裕。`,
        `听说邻地几家铺面都派了管事来${town.name}打听行情，想趁机收一批货。`
      ]
    })
  },
  night_mist: {
    kind: 'night_mist',
    label: '夜雾生寒',
    mods: { exploreCheckMod: 1, exploreWeightMod: 6 },
    summary: '夜雾迷离异动多（当地探索检定 +1）',
    buildRule: (town) => ({
      title: `${town.name}薄雾锁街`,
      sketch: `入夜后山间寒雾顺着街巷漫进${town.name}，灯笼光晕被水汽揉得发朦，更夫打梆子时脚步比平时急了些。`,
      rumors: [
        `守夜的老人说，近两夜雾里常有不明足音掠过镇口，天明却寻不见踪迹。`,
        `有人在雾散前瞧见陌生修士在${town.name}外沿驻足张望，似乎在寻什么旧痕。`
      ]
    })
  },
  wanderers_gather: {
    kind: 'wanderers_gather',
    label: '江湖客聚',
    mods: { talkWeightMod: 10 },
    summary: '过客云集流言密（搭话打听机会增）',
    buildRule: (town) => ({
      title: `${town.name}客栈满座`,
      sketch: `${town.name}这几日来了不少背剑挎囊的江湖散修，酒肆和茶摊从早到晚坐得满满当当，眉宇间各怀心思。`,
      rumors: [
        `酒桌上听过路散修压低声说，附近山野近来似有前人遗迹松动的风声。`,
        `有几名互不相识的游方客先后在${town.name}打听同一个人，却都不肯细说缘由。`
      ]
    })
  },
  spirit_tide: {
    kind: 'spirit_tide',
    label: '灵气微潮',
    mods: { cultBonusPct: 12, cultivateWeightMod: 10 },
    summary: '地气清和灵机涌（奇遇修为收益略增）',
    buildRule: (town) => ({
      title: `${town.name}清气微浮`,
      sketch: `清晨的风拂过${town.name}屋脊时透着难得的清凉，井水甘冽，连街角老树叶尖都隐约凝着一层细亮晨光。`,
      rumors: [
        `有懂行的过路修士感叹，${town.name}这几日地脉气息格外平顺，最宜静坐吐纳。`,
        `早起挑水的街坊说，枯井与老石阶附近拂晓时分总觉得神清气爽。`
      ]
    })
  },
  lean_season: {
    kind: 'lean_season',
    label: '市井清淡',
    mods: { talkWeightMod: -4, exploreWeightMod: 8 },
    summary: '商道吃紧市面冷清（流言多涉生计与险途）',
    buildRule: (town) => ({
      title: `${town.name}街市转淡`,
      sketch: `${town.name}街面比往常冷清不少，几家铺子日头未落便虚掩门扉，街坊聚在檐下议论粮价与外头不大太平的官道。`,
      rumors: [
        `粮铺掌柜叹气说，外头商路不顺，进货难了，大伙儿都在盘算怎么省着过日子。`,
        `往来脚夫劝熟人近来少独自走偏道，听说山林边又有人盯上了过路行囊。`
      ]
    })
  }
});

export const TOWN_SEED_KINDS: readonly TownSeedKind[] = Object.keys(TOWN_SEED_SPECS) as TownSeedKind[];

/** 结合世界变量计算 6 种时局种子的权重（纯函数）。 */
export function townSeedWeightsOf(vars: Partial<WorldVarMap> | undefined): Record<TownSeedKind, number> {
  const prosperity = typeof vars?.zhen_prosperity === 'number' ? vars.zhen_prosperity : 50;
  const safety = typeof vars?.route_safety === 'number' ? vars.route_safety : 55;
  const foodPressure = typeof vars?.zhen_food_pressure === 'number' ? vars.zhen_food_pressure : 45;
  const blackwind = typeof vars?.bandit_power === 'number' ? vars.bandit_power : 45;

  return {
    herb_bloom: 18 + (safety >= 50 ? 6 : 0),
    merchant_fair: Math.max(4, 14 + (prosperity >= 55 ? 16 : prosperity <= 35 ? -8 : 0) + (safety >= 55 ? 10 : -6)),
    night_mist: 14 + (safety <= 45 ? 12 : 0) + (blackwind >= 58 ? 10 : 0),
    wanderers_gather: 16 + (prosperity >= 45 ? 6 : 0) + (blackwind >= 55 ? 8 : 0),
    spirit_tide: 14,
    lean_season: Math.max(4, 8 + (foodPressure >= 65 ? 24 : 0) + (prosperity <= 38 ? 18 : 0) + (safety <= 40 ? 10 : 0))
  };
}

/** 按 (worldSeed, townId, cycle) 与世界变量权重确定性抽定当期时局种子。 */
export function pickTownSeed(
  worldSeed: number,
  townId: TownId,
  cycle: number,
  vars?: Partial<WorldVarMap>
): TownSeedKind {
  const weights = townSeedWeightsOf(vars);
  const total = TOWN_SEED_KINDS.reduce((sum, k) => sum + weights[k], 0);
  const h = hashSeed(worldSeed, 'town-gazette', townId, cycle);
  let target = (h % Math.max(1, total));
  for (const k of TOWN_SEED_KINDS) {
    target -= weights[k];
    if (target < 0) return k;
  }
  return 'wanderers_gather';
}

export function sanitizeTownMods(raw: unknown): TownGazetteMods {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  const clamp = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.trunc(v))) : undefined;
  const out: TownGazetteMods = {};
  const cult = clamp(o.cultBonusPct, 0, 15); if (cult) out.cultBonusPct = cult;
  const stones = clamp(o.stonesBonusPct, 0, 15); if (stones) out.stonesBonusPct = stones;
  const exp = clamp(o.exploreCheckMod, 0, 1); if (exp) out.exploreCheckMod = exp;
  const talkW = clamp(o.talkWeightMod, -6, 10); if (talkW) out.talkWeightMod = talkW;
  const cultW = clamp(o.cultivateWeightMod, 0, 10); if (cultW) out.cultivateWeightMod = cultW;
  const expW = clamp(o.exploreWeightMod, 0, 10); if (expW) out.exploreWeightMod = expW;
  return out;
}

export function buildRuleGazette(
  worldSeed: number,
  townId: TownId,
  cycle: number,
  day: number,
  tick: number,
  vars?: Partial<WorldVarMap>
): TownGazetteRecord {
  const town = townDefOf(townId);
  const seedKind = pickTownSeed(worldSeed, townId, cycle, vars);
  const spec = TOWN_SEED_SPECS[seedKind];
  const copy = spec.buildRule(town);
  return {
    townId,
    townName: town.name,
    cycle,
    seedKind,
    seedLabel: spec.label,
    title: copy.title,
    sketch: copy.sketch,
    rumors: copy.rumors,
    mods: sanitizeTownMods(spec.mods),
    modsSummary: spec.summary,
    source: 'rule',
    createdDay: Math.max(1, Math.trunc(day)),
    createdTick: Math.max(0, Math.trunc(tick))
  };
}

export interface ValidatedGazetteCopy {
  title: string;
  sketch: string;
  rumors: [string, string];
}

/** 严格校验大模型产出的小镇风貌志 JSON（3 键：title / sketch / rumors[2]，接入共享题材风格闸门）。 */
export function validateGazetteCopy(raw: unknown): ValidatedGazetteCopy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).sort().join(',') !== 'rumors,sketch,title') return null;
  const title = typeof o.title === 'string' ? stripTextWrappers(o.title) : '';
  const sketch = typeof o.sketch === 'string' ? stripTextWrappers(o.sketch) : '';
  const rumorsRaw = o.rumors;
  if (title.length < 4 || title.length > 22) return null;
  if (sketch.length < 20 || sketch.length > 120) return null;
  if (!Array.isArray(rumorsRaw) || rumorsRaw.length !== 2) return null;
  const r0 = typeof rumorsRaw[0] === 'string' ? stripTextWrappers(rumorsRaw[0]) : '';
  const r1 = typeof rumorsRaw[1] === 'string' ? stripTextWrappers(rumorsRaw[1]) : '';
  if (r0.length < 8 || r0.length > 56 || r1.length < 8 || r1.length > 56 || r0 === r1) return null;
  for (const s of [title, sketch, r0, r1]) {
    if (!isCleanWorldFlavorText(s, { claimScope: 'townGazette' })) return null;
  }
  return { title, sketch, rumors: [r0, r1] };
}
