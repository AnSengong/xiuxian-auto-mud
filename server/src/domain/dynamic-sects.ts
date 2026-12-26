/**
 * 阶段四：核心宗门动态风波 + 江湖随机中小宗门/洞府（纯规则模块，零 IO、确定性）。
 *
 * 纪律：
 * 1. 核心宗门风波每 4 个世界日一周期，按 (worldSeed, sectId, cycle) 结合世界变量确定性抽签，全服共享；
 * 2. 江湖随机中小宗门挂接在既有边地锚点（不改主线地图拓扑），上限 MAX_DYNAMIC_SECTS = 4（默认生成 3 座）；
 * 3. 规则层决定流派、倾向、准入境界、可交易合法物品池、检定属性与立场上下限（-20..+20），大模型只拟名号、祖训、风貌与秘传名。
 */
import type { CheckAttr } from './check.ts';
import type { WorldVarMap } from './types.ts';
import { hashSeed, pickSeeded } from './store.ts';
import { ITEMS, LOCATIONS, NPCS } from './world-data.ts';
import { SECTS, sectAtLocation } from './data/sects.ts';
import { activeWorldStyle, isCleanWorldFlavorText, stripTextWrappers } from './world-style-guards.ts';

/* ================= 一、核心宗门动态风波 ================= */

export const SECT_AFFAIR_CYCLE_DAYS = 4;

export type SectAffairKind =
  | 'pill_shortage'
  | 'trial_anomaly'
  | 'scripture_fragment'
  | 'patrol_alert'
  | 'elder_lecture';

export interface SectAffairMods {
  cultBonusPct?: number;   // 0..15
  stonesBonusPct?: number; // 0..15
  checkMod?: number;       // 0..1
}

export interface SectAffairRecord {
  sectId: string;
  sectName: string;
  cycle: number;
  affairKind: SectAffairKind;
  affairLabel: string;
  title: string;
  notice: string;
  rumors: [string, string];
  mods: SectAffairMods;
  modsSummary: string;
  source: 'rule' | 'ai';
  createdDay: number;
  createdTick: number;
}

const QINGYUN_OUTER_LOCS = new Set(['shanxia', 'qingyun_men', 'qingyun_yantai', 'qingyun_shilian', 'qingyun_dian']);

export function coreSectIdForLocation(loc: string): string | null {
  const direct = sectAtLocation(loc);
  if (direct) return direct.id;
  if (QINGYUN_OUTER_LOCS.has(loc)) return 'qingyun';
  return null;
}

export function coreSectNameOf(sectId: string): string {
  return SECTS[sectId]?.name ?? '青云宗';
}

export function sectAffairCycleOfDay(day: number, cycleDays = SECT_AFFAIR_CYCLE_DAYS): number {
  const safeDay = Number.isFinite(day) ? Math.max(1, Math.trunc(day)) : 1;
  const safeSpan = Number.isFinite(cycleDays) ? Math.max(1, Math.trunc(cycleDays)) : SECT_AFFAIR_CYCLE_DAYS;
  return Math.floor((safeDay - 1) / safeSpan);
}

interface AffairSpec {
  readonly kind: SectAffairKind;
  readonly label: string;
  readonly mods: SectAffairMods;
  readonly summary: string;
  readonly buildRule: (sectName: string) => { title: string; notice: string; rumors: [string, string] };
}

export const SECT_AFFAIR_SPECS: Readonly<Record<SectAffairKind, AffairSpec>> = Object.freeze({
  pill_shortage: {
    kind: 'pill_shortage',
    label: '丹房缺药',
    mods: { stonesBonusPct: 12 },
    summary: '丹房急收灵草（当地奇遇灵石收益略增）',
    buildRule: (name) => ({
      title: `${name}丹房广收新药`,
      notice: `${name}丹房近日连开数炉，常用灵草存量渐紧，执事已在山门贴出采药通告，往来弟子皆在打听山间药苗去处。`,
      rumors: [
        `听说丹房长老这几日眉头紧锁，凡能送来品相端正灵草的人都颇受青眼。`,
        `有外门弟子私下议论，这次急着开炉多半是为了给几名临近破境的师兄备丹。`
      ]
    })
  },
  trial_anomaly: {
    kind: 'trial_anomaly',
    label: '试炼异动',
    mods: { checkMod: 1 },
    summary: '试炼古阵灵机微动（当地奇遇检定 +1）',
    buildRule: (name) => ({
      title: `${name}试炼阵纹轻颤`,
      notice: `${name}演武与试炼石台近来时有清越阵鸣，山中灵气隐隐向台心汇聚，不少年轻弟子趁势在台畔体悟气息。`,
      rumors: [
        `守台执事说这等阵纹共鸣颇为罕见，寻常弟子多看几眼也能有所领悟。`,
        `有人猜测是后山古阵岁久松动，引动了前辈当年留下的几缕余意。`
      ]
    })
  },
  scripture_fragment: {
    kind: 'scripture_fragment',
    label: '藏经现卷',
    mods: { cultBonusPct: 12 },
    summary: '旧帙新注流布（当地奇遇修为收益略增）',
    buildRule: (name) => ({
      title: `${name}重理旧藏心得`,
      notice: `${name}藏经阁晒书清点时翻出一批先辈批注残卷，执事已择其浅显处抄录公开，山门内一时书声与论道声不绝。`,
      rumors: [
        `听说那几页旧注把炼气吐纳的岔气关窍写得极明白，外门弟子争着抄录。`,
        `也有老弟子说残卷后半截似已佚失，不知流落在了山外哪处旧地。`
      ]
    })
  },
  patrol_alert: {
    kind: 'patrol_alert',
    label: '山门吃紧',
    mods: { checkMod: 1 },
    summary: '巡山戒备加严（当地察觉与检定 +1）',
    buildRule: (name) => ({
      title: `${name}加派山道巡守`,
      notice: `因山外风声不宁，${name}执法堂近日加紧了山门与林径巡查，出入弟子与访客皆须多报几句行踪。`,
      rumors: [
        `巡山弟子低声提起，前两夜似有陌生修士在山脚密林边徘徊窥探。`,
        `执事堂叮嘱外门弟子独自下山历练时少走偏僻小径，遇事速回山禀报。`
      ]
    })
  },
  elder_lecture: {
    kind: 'elder_lecture',
    label: '长老论道',
    mods: { cultBonusPct: 15 },
    summary: '出关讲道指点（当地奇遇修为收益增）',
    buildRule: (name) => ({
      title: `${name}长老出关开坛`,
      notice: `${name}一位久闭洞府的前辈近日出关小憩，特在殿前开坛讲授吐纳行气与破境心法，门中弟子闻讯齐聚听讲。`,
      rumors: [
        `听过讲道的同门感慨，前辈寥寥几句点拨便抵得上自己闷头苦修月余。`,
        `听说这位前辈此番出关意在体察世情，或许还会顺手点化几个合眼缘的后生。`
      ]
    })
  }
});

export const SECT_AFFAIR_KINDS: readonly SectAffairKind[] = Object.keys(SECT_AFFAIR_SPECS) as SectAffairKind[];

export function pickSectAffairKind(
  worldSeed: number,
  sectId: string,
  cycle: number,
  vars?: Partial<WorldVarMap>
): SectAffairKind {
  const anomaly = typeof vars?.qingyun_anomaly === 'number' ? vars.qingyun_anomaly : 30;
  const bandit = typeof vars?.bandit_power === 'number' ? vars.bandit_power : 45;
  const safety = typeof vars?.route_safety === 'number' ? vars.route_safety : 55;
  const weights: Record<SectAffairKind, number> = {
    pill_shortage: 18,
    trial_anomaly: 16 + (anomaly >= 50 ? 16 : 0),
    scripture_fragment: 16,
    patrol_alert: 14 + (bandit >= 55 ? 16 : 0) + (safety <= 45 ? 10 : 0),
    elder_lecture: 16
  };
  const total = SECT_AFFAIR_KINDS.reduce((s, k) => s + weights[k], 0);
  let target = hashSeed(worldSeed, 'sect-affair', sectId, cycle) % Math.max(1, total);
  for (const k of SECT_AFFAIR_KINDS) {
    target -= weights[k];
    if (target < 0) return k;
  }
  return 'elder_lecture';
}

export function sanitizeSectAffairMods(raw: unknown): SectAffairMods {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  const clamp = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.trunc(v))) : undefined;
  const out: SectAffairMods = {};
  const cult = clamp(o.cultBonusPct, 0, 15); if (cult) out.cultBonusPct = cult;
  const stones = clamp(o.stonesBonusPct, 0, 15); if (stones) out.stonesBonusPct = stones;
  const chk = clamp(o.checkMod, 0, 1); if (chk) out.checkMod = chk;
  return out;
}

export function buildRuleSectAffair(
  worldSeed: number,
  sectId: string,
  cycle: number,
  day: number,
  tick: number,
  vars?: Partial<WorldVarMap>
): SectAffairRecord {
  const sectName = coreSectNameOf(sectId);
  const affairKind = pickSectAffairKind(worldSeed, sectId, cycle, vars);
  const spec = SECT_AFFAIR_SPECS[affairKind];
  const copy = spec.buildRule(sectName);
  return {
    sectId,
    sectName,
    cycle,
    affairKind,
    affairLabel: spec.label,
    title: copy.title,
    notice: copy.notice,
    rumors: copy.rumors,
    mods: sanitizeSectAffairMods(spec.mods),
    modsSummary: spec.summary,
    source: 'rule',
    createdDay: Math.max(1, Math.trunc(day)),
    createdTick: Math.max(0, Math.trunc(tick))
  };
}

/* ================= 二、江湖随机中小宗门与洞府势力 ================= */

export const MAX_DYNAMIC_SECTS = 4;
export const DEFAULT_DYNAMIC_SECT_COUNT = 3;
export const DYNAMIC_SECT_STANDING_MIN = -20;
export const DYNAMIC_SECT_STANDING_MAX = 20;

export type DynamicSectStyle = 'sword' | 'alchemy' | 'talisman' | 'array' | 'body';
export type DynamicSectAlignment = 'righteous' | 'secluded' | 'unorthodox';

export const SECT_STYLE_LABELS: Readonly<Record<DynamicSectStyle, string>> = Object.freeze({
  sword: '剑修一脉',
  alchemy: '丹药一脉',
  talisman: '符箓一脉',
  array: '阵法一脉',
  body: '体修一脉'
});

export const SECT_ALIGNMENT_LABELS: Readonly<Record<DynamicSectAlignment, string>> = Object.freeze({
  righteous: '清修名门',
  secluded: '隐世散脉',
  unorthodox: '诡道偏门'
});

export const SECT_STYLE_CHECK_ATTR: Readonly<Record<DynamicSectStyle, Exclude<CheckAttr, 'soul_strength'>>> = Object.freeze({
  sword: 'resolve',
  alchemy: 'insight',
  talisman: 'sense',
  array: 'insight',
  body: 'constitution'
});

export const DYNAMIC_SECT_ANCHORS: readonly { loc: string; terrain: string; minRealm: number }[] = Object.freeze([
  { loc: 'wangyunpo', terrain: '望云坡云雾深处', minRealm: 0 },
  { loc: 'pomeao', terrain: '山间古刹后崖', minRealm: 0 },
  { loc: 'cl_kou', terrain: '苍岭山口松崖旁', minRealm: 1 },
  { loc: 'hs_waiyan', terrain: '黑水泽雾中孤洲', minRealm: 1 }
]);

export interface DynamicSectRecord {
  sectId: string;
  slotIndex: number;
  anchorLoc: string;
  anchorLocName: string;
  schoolStyle: DynamicSectStyle;
  styleLabel: string;
  alignment: DynamicSectAlignment;
  alignmentLabel: string;
  minRealm: number;
  name: string;
  creed: string;
  intro: string;
  leaderName: string;
  leaderTitle: string;
  signatureArt: string;
  specialtyItems: string[];
  source: 'rule' | 'ai';
  createdTick: number;
}

export interface DynamicSectStandingView {
  standing: number;
  band: string;
  visits: number;
  lastVisitDay: number;
  canVisitToday: boolean;
}

export function dynamicSectStandingBand(score: number): string {
  if (score >= 12) return '座上宾客';
  if (score >= 5) return '颇有交情';
  if (score <= -12) return '山门死敌';
  if (score <= -5) return '心存戒忌';
  return '萍水初识';
}

const STYLE_LIST: readonly DynamicSectStyle[] = ['sword', 'alchemy', 'talisman', 'array', 'body'];
const ALIGN_LIST: readonly DynamicSectAlignment[] = ['righteous', 'secluded', 'unorthodox'];
const NAME_PREFIX: Readonly<Record<DynamicSectStyle, readonly string[]>> = {
  sword: ['孤松', '寒锋', '听雪', '栖霞', '归雁'],
  alchemy: ['百草', '青炉', '竹烟', '回春', '玉露'],
  talisman: ['朱墨', '灵篆', '清风', '伏云', '照夜'],
  array: ['星棋', '玄石', '观澜', '九曲', '藏雾'],
  body: ['铁骨', '搬山', '镇岳', '古磐', '赤岩']
};
const NAME_SUFFIX: Readonly<Record<DynamicSectAlignment, readonly string[]>> = {
  righteous: ['剑庐', '道观', '书院', '别院'],
  secluded: ['小筑', '洞府', '隐谷', '草堂'],
  unorthodox: ['秘阁', '幽坛', '诡寨', '暗堂']
};
const LEADER_SURNAMES = ['沈', '陆', '裴', '谢', '顾', '温', '姜', '纪', '韩', '苏', '许', '贺'] as const;
const LEADER_GIVEN = ['清尘', '子安', '玄度', '长明', '归舟', '闻溪', '景行', '怀远', '知微', '云深'] as const;
const LEADER_TITLES: Readonly<Record<DynamicSectAlignment, readonly string[]>> = {
  righteous: ['观主', '掌院', '剑首'],
  secluded: ['洞主', '居士', '散人'],
  unorthodox: ['坛主', '阁主', '鬼手']
};
const SIGNATURE_ARTS: Readonly<Record<DynamicSectStyle, readonly string[]>> = {
  sword: ['青松折枝剑', '寒露听风式', '孤鸿掠影剑'],
  alchemy: ['温火采芝诀', '三清凝露术', '百草归元法'],
  talisman: ['净水安神符', '轻身踏云篆', '聚灵朱砂诀'],
  array: ['四象隐雾阵', '石林困灵阵', '观星定脉术'],
  body: ['磐石吐纳功', '虎步锻骨诀', '铁衣行气术']
};
const STYLE_ITEMS: Readonly<Record<DynamicSectStyle, readonly string[]>> = {
  sword: ['粗铁剑', '干粮', '疗伤丹'],
  alchemy: ['灵芝草', '疗伤丹', '聚气散'],
  talisman: ['护身符', '聚气散', '干粮'],
  array: ['基础灵草', '聚气散', '护身符'],
  body: ['疗伤丹', '兽皮', '干粮']
};

const STATIC_SECT_NAMES = new Set(Object.values(SECTS).map(s => s.name));
const STATIC_NPC_NAMES = new Set<string>(
  Object.values(NPCS).flatMap(n => {
    const raw = n.name.trim();
    const parts = raw.split(/[·・]/).map(s => s.trim()).filter(Boolean);
    return parts.length > 1 ? [raw, parts[parts.length - 1]!] : [raw];
  })
);

/** 确定性构造一座江湖随机中小宗门/洞府（规则骨架 + 规则兜底文案）。 */
export function buildRuleDynamicSect(worldSeed: number, slotIndex: number, tick: number): DynamicSectRecord {
  const anchor = DYNAMIC_SECT_ANCHORS[slotIndex % DYNAMIC_SECT_ANCHORS.length]!;
  const seed = hashSeed(worldSeed, 'dynamic-sect', slotIndex, anchor.loc);
  const schoolStyle = pickSeeded(STYLE_LIST, seed, 'style');
  const alignment = pickSeeded(ALIGN_LIST, seed, 'align');
  let name = pickSeeded(NAME_PREFIX[schoolStyle], seed, 'pre') + pickSeeded(NAME_SUFFIX[alignment], seed, 'suf');
  if (STATIC_SECT_NAMES.has(name)) name = '青野' + name;
  let leaderName = pickSeeded(LEADER_SURNAMES, seed, 'ls') + pickSeeded(LEADER_GIVEN, seed, 'lg');
  if (STATIC_NPC_NAMES.has(leaderName)) leaderName = '慕' + pickSeeded(LEADER_GIVEN, seed, 'lg2');
  const leaderTitle = pickSeeded(LEADER_TITLES[alignment], seed, 'lt');
  const signatureArt = pickSeeded(SIGNATURE_ARTS[schoolStyle], seed, 'art');
  const specialtyItems = STYLE_ITEMS[schoolStyle].filter(x => x in ITEMS);
  const sectId = `dyn_sect_${slotIndex}_${(seed >>> 0).toString(16).slice(0, 8)}`;
  const creed = alignment === 'righteous'
    ? '守心正气，宁拙勿巧，不负手中道途。'
    : alignment === 'secluded'
      ? '避世清修，随缘论道，不争山外虚名。'
      : '弱肉强食，机锋自取，唯以手段证道。';
  const intro = `隐于${anchor.terrain}的一处${SECT_STYLE_LABELS[schoolStyle]}${SECT_ALIGNMENT_LABELS[alignment]}，由${leaderTitle}${leaderName}主持门户，以「${signatureArt}」闻名周边散修。`;
  return {
    sectId,
    slotIndex,
    anchorLoc: anchor.loc,
    anchorLocName: LOCATIONS[anchor.loc]?.name ?? anchor.loc,
    schoolStyle,
    styleLabel: SECT_STYLE_LABELS[schoolStyle],
    alignment,
    alignmentLabel: SECT_ALIGNMENT_LABELS[alignment],
    minRealm: anchor.minRealm,
    name,
    creed,
    intro,
    leaderName,
    leaderTitle,
    signatureArt,
    specialtyItems: specialtyItems.length ? specialtyItems : ['干粮'],
    source: 'rule',
    createdTick: Math.max(0, Math.trunc(tick))
  };
}

/* ================= 三、防幻觉校验器（复用共享题材风格闸门） ================= */

function isClean(s: string): boolean {
  return isCleanWorldFlavorText(s, { claimScope: 'sect' });
}

export interface ValidatedSectAffairCopy {
  title: string;
  notice: string;
  rumors: [string, string];
}

export function validateSectAffairCopy(raw: unknown): ValidatedSectAffairCopy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).sort().join(',') !== 'notice,rumors,title') return null;
  const title = typeof o.title === 'string' ? stripTextWrappers(o.title) : '';
  const notice = typeof o.notice === 'string' ? stripTextWrappers(o.notice) : '';
  const rumorsRaw = o.rumors;
  if (title.length < 4 || title.length > 22) return null;
  if (notice.length < 20 || notice.length > 120) return null;
  if (!Array.isArray(rumorsRaw) || rumorsRaw.length !== 2) return null;
  const r0 = typeof rumorsRaw[0] === 'string' ? stripTextWrappers(rumorsRaw[0]) : '';
  const r1 = typeof rumorsRaw[1] === 'string' ? stripTextWrappers(rumorsRaw[1]) : '';
  if (r0.length < 8 || r0.length > 56 || r1.length < 8 || r1.length > 56 || r0 === r1) return null;
  for (const s of [title, notice, r0, r1]) if (!isClean(s)) return null;
  return { title, notice, rumors: [r0, r1] };
}

export interface ValidatedDynamicSectCopy {
  name: string;
  creed: string;
  intro: string;
  leaderName: string;
  signatureArt: string;
}

export function validateDynamicSectCopy(
  raw: unknown,
  takenSectNames?: ReadonlySet<string>,
  takenNpcNames?: ReadonlySet<string>
): ValidatedDynamicSectCopy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).sort().join(',') !== 'creed,intro,leaderName,name,signatureArt') return null;
  const name = typeof o.name === 'string' ? stripTextWrappers(o.name) : '';
  const creed = typeof o.creed === 'string' ? stripTextWrappers(o.creed) : '';
  const intro = typeof o.intro === 'string' ? stripTextWrappers(o.intro) : '';
  const leaderName = typeof o.leaderName === 'string' ? stripTextWrappers(o.leaderName) : '';
  const signatureArt = typeof o.signatureArt === 'string' ? stripTextWrappers(o.signatureArt) : '';
  const { nameRules } = activeWorldStyle().guards;

  if (!nameRules.sectNameRe.test(name)) return null;
  if (STATIC_SECT_NAMES.has(name) || takenSectNames?.has(name)) return null;
  if (!nameRules.npcNameRe.test(leaderName) || STATIC_NPC_NAMES.has(leaderName) || takenNpcNames?.has(leaderName)) return null;
  if (!nameRules.artNameRe.test(signatureArt)) return null;
  if (creed.length < 6 || creed.length > 44) return null;
  if (intro.length < 20 || intro.length > 120) return null;

  for (const s of [name, creed, intro, leaderName, signatureArt]) if (!isClean(s)) return null;
  return { name, creed, intro, leaderName, signatureArt };
}
