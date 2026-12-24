/**
 * 人物命格与成长词条（纯规则模块，零 IO）。
 *
 * 纪律：
 * 1. 每名角色同时生效上限：1 个先天命格特质（innate）+ 4 个后天历练词条（breakthrough/bond/ordeal）；
 * 2. 数值修正完全由规则层按白名单与硬上下限生成，大模型只能拟定词条名、来历批注与前尘伏笔；
 * 3. 同一属性来自所有词条的检定总加值硬钳制在 -3..+3，托管日常权重总偏移硬钳制在 -20..+25。
 */
import type { CheckAttr } from './check.ts';
import type { Player } from './types.ts';
import { bodyDef, originDef, rootDef } from './world-data.ts';
import { hashSeed } from './store.ts';
import { activeWorldStyle, isCleanWorldFlavorText, stripTextWrappers } from './world-style-guards.ts';

export const MAX_INNATE_TRAITS = 1;
export const MAX_ACQUIRED_TRAITS = 4;
export const TRAIT_CHECK_SINGLE_MIN = -1;
export const TRAIT_CHECK_SINGLE_MAX = 2;
export const TRAIT_CHECK_TOTAL_MIN = -3;
export const TRAIT_CHECK_TOTAL_MAX = 3;
export const TRAIT_HOST_BIAS_SINGLE_MIN = -10;
export const TRAIT_HOST_BIAS_SINGLE_MAX = 15;
export const TRAIT_HOST_BIAS_TOTAL_MIN = -20;
export const TRAIT_HOST_BIAS_TOTAL_MAX = 25;

export type TraitKind = 'innate' | 'breakthrough' | 'bond' | 'ordeal';
export type TraitHostTag = 'route' | 'detour' | 'explore' | 'search' | 'talk' | 'cultivate';
export type TraitCheckAttr = Exclude<CheckAttr, 'soul_strength'>;

export const TRAIT_CHECK_ATTRS: readonly TraitCheckAttr[] = ['insight', 'resolve', 'sense', 'luck', 'constitution'] as const;
export const TRAIT_HOST_TAGS: readonly TraitHostTag[] = ['route', 'detour', 'explore', 'search', 'talk', 'cultivate'] as const;

export const TRAIT_KIND_LABELS: Readonly<Record<TraitKind, string>> = Object.freeze({
  innate: '先天命格',
  breakthrough: '破境烙印',
  bond: '人情羁绊',
  ordeal: '历劫所得'
});

export const TRAIT_ATTR_LABELS: Readonly<Record<TraitCheckAttr, string>> = Object.freeze({
  insight: '悟性',
  resolve: '道心',
  sense: '神识',
  luck: '气运',
  constitution: '体魄'
});

export interface TraitMods {
  checkMods?: Partial<Record<TraitCheckAttr, number>>;
  hostBias?: Partial<Record<TraitHostTag, number>>;
}

export interface PlayerTraitRecord {
  traitId: string;
  kind: TraitKind;
  kindLabel: string;
  name: string;
  summary: string;
  foreshadow: string;
  mods: TraitMods;
  modsSummary: string;
  source: 'rule' | 'ai';
  factEventId: number;
  createdTick: number;
  createdDay: number;
  active: boolean;
}

export interface TraitDraft {
  kind: TraitKind;
  name: string;
  summary: string;
  foreshadow: string;
  mods: TraitMods;
  themeHint: string;
}

function clampInt(v: unknown, min: number, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const n = Math.trunc(v);
  return Math.max(min, Math.min(max, n));
}

export function sanitizeTraitMods(raw: unknown): TraitMods {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  const out: TraitMods = {};
  if (o.checkMods && typeof o.checkMods === 'object' && !Array.isArray(o.checkMods)) {
    const cm: Partial<Record<TraitCheckAttr, number>> = {};
    for (const k of TRAIT_CHECK_ATTRS) {
      const n = clampInt((o.checkMods as Record<string, unknown>)[k], TRAIT_CHECK_SINGLE_MIN, TRAIT_CHECK_SINGLE_MAX);
      if (n !== null && n !== 0) cm[k] = n;
    }
    if (Object.keys(cm).length) out.checkMods = cm;
  }
  if (o.hostBias && typeof o.hostBias === 'object' && !Array.isArray(o.hostBias)) {
    const hb: Partial<Record<TraitHostTag, number>> = {};
    for (const k of TRAIT_HOST_TAGS) {
      const n = clampInt((o.hostBias as Record<string, unknown>)[k], TRAIT_HOST_BIAS_SINGLE_MIN, TRAIT_HOST_BIAS_SINGLE_MAX);
      if (n !== null && n !== 0) hb[k] = n;
    }
    if (Object.keys(hb).length) out.hostBias = hb;
  }
  return out;
}

export function formatTraitModsSummary(mods: TraitMods): string {
  const parts: string[] = [];
  if (mods.checkMods) {
    for (const k of TRAIT_CHECK_ATTRS) {
      const v = mods.checkMods[k];
      if (v) parts.push(`${TRAIT_ATTR_LABELS[k]}检定 ${v > 0 ? '+' : ''}${v}`);
    }
  }
  if (mods.hostBias) {
    const labels: Record<TraitHostTag, string> = {
      route: '循路赶行', detour: '随性绕道', explore: '探查四周', search: '细搜异物', talk: '主动攀谈', cultivate: '静坐吐纳'
    };
    for (const k of TRAIT_HOST_TAGS) {
      const v = mods.hostBias[k];
      if (v) parts.push(`${labels[k]}${v > 0 ? '倾向增' : '倾向减'}`);
    }
  }
  return parts.join(' · ') || '心性底色';
}

/** 汇总所有生效词条对某项检定属性的修正，严格硬钳制在 -3..+3。 */
export function aggregateTraitCheckBonus(traits: readonly Pick<PlayerTraitRecord, 'active' | 'mods'>[], attr: CheckAttr): number {
  if (attr === 'soul_strength') return 0;
  let total = 0;
  for (const t of traits) {
    if (!t.active) continue;
    const v = t.mods.checkMods?.[attr];
    if (typeof v === 'number' && Number.isFinite(v)) total += Math.trunc(v);
  }
  return Math.max(TRAIT_CHECK_TOTAL_MIN, Math.min(TRAIT_CHECK_TOTAL_MAX, total));
}

/** 汇总所有生效词条对某类托管日常动作的权重偏移，严格硬钳制在 -20..+25。 */
export function aggregateTraitHostBias(traits: readonly Pick<PlayerTraitRecord, 'active' | 'mods'>[], tag: TraitHostTag): number {
  let total = 0;
  for (const t of traits) {
    if (!t.active) continue;
    const v = t.mods.hostBias?.[tag];
    if (typeof v === 'number' && Number.isFinite(v)) total += Math.trunc(v);
  }
  return Math.max(TRAIT_HOST_BIAS_TOTAL_MIN, Math.min(TRAIT_HOST_BIAS_TOTAL_MAX, total));
}

const ORIGIN_INNATE_PRESET: Readonly<Record<string, {
  name: string; summary: string; foreshadow: string; mods: TraitMods; themeHint: string;
}>> = {
  orphan: {
    name: '孤雨识途',
    summary: '自幼尝尽冷暖，对人心冷热与险兆格外敏感。',
    foreshadow: '当年下山那场雨里，似曾有一位青衣过客留过半枚旧符。',
    mods: { checkMods: { resolve: 1, sense: 1 }, hostBias: { explore: 6 } },
    themeHint: '早年失怙、雨夜下山、警觉自持'
  },
  apprentice: {
    name: '百草留香',
    summary: '常年浸在药气与脉案里，认得草木微末异象。',
    foreshadow: '旧日药铺账簿末尾缺了两页，似记着一味失传药引。',
    mods: { checkMods: { insight: 1, constitution: 1 }, hostBias: { search: 8 } },
    themeHint: '药铺学徒、识草认脉、旧账残页'
  },
  escort: {
    name: '风霜走镖',
    summary: '久走官道与山隘，身板结实，见惯江湖截杀。',
    foreshadow: '当年丢过一趟无人敢提的暗镖，押镖师父至今下落不明。',
    mods: { checkMods: { constitution: 1, resolve: 1 }, hostBias: { route: 8 } },
    themeHint: '镖局历练、走南闯北、旧镖隐情'
  },
  castout: {
    name: '破观余薪',
    summary: '虽被逐出旧观，仍暗记着几分吐纳与观气门道。',
    foreshadow: '师父临别那句少说话，背后似牵着山外一桩旧怨。',
    mods: { checkMods: { insight: 1, sense: 1 }, hostBias: { cultivate: 8 } },
    themeHint: '破观弃徒、师训未明、潜藏锋芒'
  },
  hunter: {
    name: '山林踏迹',
    summary: '熟稔兽径风向，在荒野里总能先人一步察觉异动。',
    foreshadow: '老林深处曾见过一头通灵异兽，眼瞳似带修士印记。',
    mods: { checkMods: { sense: 1, constitution: 1 }, hostBias: { explore: 8, detour: 6 } },
    themeHint: '猎户出身、山林听风、荒野异兽'
  },
  scholar: {
    name: '寒窗观字',
    summary: '读惯残卷旧史，辨识碑文秘录时比常人更快悟透。',
    foreshadow: '祖屋旧箱底夹着半张绘有山川地脉的泛黄舆图。',
    mods: { checkMods: { insight: 2 }, hostBias: { talk: 6, search: 6 } },
    themeHint: '没落书香、残卷舆图、善解旧文'
  },
  fisher: {
    name: '渡口听潮',
    summary: '久居水畔见惯南来北往客商，极善从闲谈里听出端倪。',
    foreshadow: '雾夜撑船时曾渡过一名不留姓名的负伤道人。',
    mods: { checkMods: { luck: 1, sense: 1 }, hostBias: { talk: 8, detour: 5 } },
    themeHint: '渡口撑船、雾夜过客、耳目灵通'
  },
  peddler: {
    name: '货担察色',
    summary: '走村串镇练就一双会算账也会看人眼色的活眼。',
    foreshadow: '早年收货时错手换走一枚非金非玉的暗纹古钱。',
    mods: { checkMods: { luck: 1, insight: 1 }, hostBias: { talk: 8, search: 6 } },
    themeHint: '行商走镇、古钱伏笔、善察人心'
  }
};

/** 确定性构造角色先天命格特质（规则数值 + 规则兜底文案）。 */
export function buildInnateTraitDraft(p: Player): TraitDraft {
  const base = ORIGIN_INNATE_PRESET[p.origin] ?? ORIGIN_INNATE_PRESET.orphan!;
  const root = rootDef(p.root);
  const body = bodyDef(p.body);
  const origin = originDef(p.origin);
  const mods: TraitMods = sanitizeTraitMods({
    checkMods: { ...(base.mods.checkMods ?? {}) },
    hostBias: { ...(base.mods.hostBias ?? {}) }
  });
  // 若玩家隐藏气运较高或体质特殊，仅微调且严格留在单条上限内
  if ((p.flags.fate?.luck ?? 50) >= 80 && !mods.checkMods?.luck) {
    mods.checkMods = sanitizeTraitMods({ checkMods: { ...(mods.checkMods ?? {}), luck: 1 } }).checkMods;
  }
  const seed = hashSeed(1, 'innate-trait', p.id, p.root, p.body, p.origin);
  const fallbackNote = seed % 2 === 0
    ? `${origin.name}出身，兼怀${root.name}与${body.name}，${base.summary}`
    : base.summary;
  return {
    kind: 'innate',
    name: base.name,
    summary: fallbackNote.slice(0, 48),
    foreshadow: base.foreshadow,
    mods,
    themeHint: `${origin.name}、${root.name}、${body.name}，${base.themeHint}`
  };
}

/** 构造破境后天词条草稿。 */
export function buildBreakthroughTraitDraft(stageLabel: string, realmLevel: number): TraitDraft {
  const high = realmLevel >= 10;
  return {
    kind: 'breakthrough',
    name: high ? '道基初成' : '破关澄明',
    summary: `冲破桎梏迈入${stageLabel}，识海与气机皆经一番洗练。`.slice(0, 48),
    foreshadow: `此番破入${stageLabel}之后，山外更高的门庭与旧怨似在悄然迫近。`.slice(0, 36),
    mods: sanitizeTraitMods({
      checkMods: high ? { insight: 1, resolve: 2 } : { insight: 1, sense: 1 },
      hostBias: { cultivate: 8 }
    }),
    themeHint: `破境迈入${stageLabel}`
  };
}

/** 构造人情羁绊后天词条草稿（跨入生死之交或宿敌死对头）。 */
export function buildBondTraitDraft(npcName: string, tier: 'sworn' | 'nemesis'): TraitDraft {
  if (tier === 'sworn') {
    return {
      kind: 'bond',
      name: '肝胆相照',
      summary: `与${npcName}历经风波结为生死之交，行事愈发笃定从容。`.slice(0, 48),
      foreshadow: `与${npcName}许下的照应，来日或将在危难处显出分量。`.slice(0, 36),
      mods: sanitizeTraitMods({ checkMods: { resolve: 1, luck: 1 }, hostBias: { talk: 8 } }),
      themeHint: `与${npcName}结为生死之交`
    };
  }
  return {
    kind: 'bond',
    name: '锋芒戒心',
    summary: `与${npcName}结下深仇，此后行走江湖愈发警醒防备。`.slice(0, 48),
    foreshadow: `${npcName}的恩怨未了，前路总有一场难以避开的照面。`.slice(0, 36),
    mods: sanitizeTraitMods({ checkMods: { sense: 2 }, hostBias: { explore: 6, talk: -6 } }),
    themeHint: `与${npcName}结为宿敌死对头`
  };
}

/** 构造历劫后天词条草稿（奇遇大成功或濒死存活）。 */
export function buildOrdealTraitDraft(reasonKind: 'crit_success' | 'near_death', eventTitle: string): TraitDraft {
  const cleanTitle = eventTitle.slice(0, 12);
  if (reasonKind === 'crit_success') {
    return {
      kind: 'ordeal',
      name: '机锋暗合',
      summary: `在「${cleanTitle}」中恰逢其会，行事多了一分顺势借力的分寸。`.slice(0, 48),
      foreshadow: `那场「${cleanTitle}」留下的余波，或许尚未真正平息。`.slice(0, 36),
      mods: sanitizeTraitMods({ checkMods: { luck: 1, insight: 1 }, hostBias: { explore: 6, detour: 5 } }),
      themeHint: `奇遇「${cleanTitle}」险中大成`
    };
  }
  return {
    kind: 'ordeal',
    name: '劫余韧骨',
    summary: `历经「${cleanTitle}」险些重创不支，反倒磨出几分临危不乱的韧性。`.slice(0, 48),
    foreshadow: `那次险死还生的伤痛，提醒你世间险途远不止眼前所见。`.slice(0, 36),
    mods: sanitizeTraitMods({ checkMods: { constitution: 1, resolve: 1 }, hostBias: { cultivate: 6, detour: -5 } }),
    themeHint: `在「${cleanTitle}」中重伤脱险`
  };
}

export interface ValidatedTraitCopy {
  name: string;
  summary: string;
  foreshadow: string;
}

/** 严格校验大模型产出的词条文案（接入模块化题材风格与防幻觉闸门，放行文学量词，严禁数值/系统词/神兵幻觉）。 */
export function validateTraitCopy(raw: unknown): ValidatedTraitCopy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(',');
  if (keys !== 'foreshadow,name,summary') return null;
  const name = typeof o.name === 'string' ? stripTextWrappers(o.name) : '';
  const summary = typeof o.summary === 'string' ? stripTextWrappers(o.summary) : '';
  const foreshadow = typeof o.foreshadow === 'string' ? stripTextWrappers(o.foreshadow) : '';
  const style = activeWorldStyle();
  if (!style.guards.nameRules.traitNameRe.test(name)) return null;
  if (summary.length < 10 || summary.length > 64) return null;
  if (foreshadow.length < 6 || foreshadow.length > 48) return null;
  for (const s of [name, summary, foreshadow]) {
    if (!isCleanWorldFlavorText(s, { claimScope: 'trait', style })) return null;
  }
  return { name, summary, foreshadow };
}
