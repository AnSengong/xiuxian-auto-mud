import {memoInProjection} from './projection-scope.ts';
import {pgxEntryRefusal} from './post-golden-disclosure.ts';
import { DEITY_DANGER, DEITY_MIN_LAYER } from './data/deity-region.ts';
import { deityEntryRefusal, deityStageRefusal } from './deity-access.ts';
import { NASCENT_DANGER, NASCENT_MIN_LAYER } from './data/nascent-region.ts';
import { nascentEntryRefusal, nascentStageRefusal } from './nascent-access.ts';
import { PUBLIC_CLINICS } from './data/ch3-danxia-visitor.ts';
import { CH3_CLINIC_ENABLED } from '../shared/config.ts';
/**
 * C2-23 危险度与门禁（D-294）。
 *
 * ## 危险度（只提示，不禁入 —— 开发计划 / 体系文档 §22：其他地方不禁入、只限制兑现）
 * 每个地点 0~5：镇 / 界 = 0（安稳）；第一章野外 = 1；第二章外部五区按 data/ch2-locations 配置。
 * 每档对应一个建议境界；玩家境界低于它 ⇒ 走进去时提示一句，当前地点信息里常驻显示（服务端拼好，前端原样渲染）。
 *
 * ## 门禁（禁入 —— 只给内门片 / 禁地深处）
 * 两张表，判据合成唯一的 locationRefusal（move 每一步、赶路逐段、地图投影都经它）：
 *   · LOCATION_GATES：按地点 ID 配（宗门之外的个别地点用；此刻为空）；
 *   · ★ C2-28 / D-298 SECT_PLACE_GATES：按**宗门职责**配（铁律 9：不写死某宗的地点 ID）—— 任何宗门的内门居所 / 藏经阁里间 / 主峰大殿
 *     要内门职阶（第二章不开放 ⇒ 只到门口），禁地深处一律封着；宗门配置 gatePass 写本宗的剧情放行、gateText 写本宗的措辞。
 *   同一地点两张表都有时以 LOCATION_GATES 为准。
 */
import type { Player } from './types.ts';
import { cultivationAccessRefusal, meetsQiRequirement, meetsStageRequirement } from './cultivation/stage-access.ts';
import { cultivationName } from './cultivation/stage.ts';
import { goldenCoreEnabled } from './cultivation/golden-gate.ts';
import { isExpandedRealm } from './data/realm-expansion.ts';
import { LOCATIONS, REALMS } from './world-data.ts';
import { CH2_DANGER } from './data/ch2-locations.ts';
import { CH3_FOUNDATION_ADVICE_LAYER, CH3_FOUNDATION_DANGER, CH3_FOUNDATION_GATE_TEXT, CH3_FOUNDATION_MIN_LAYER } from './data/ch3-foundation-region.ts';
import { CH3_GOLDEN_ADVICE, CH3_GOLDEN_CLOSED_TEXT, CH3_GOLDEN_DANGER, CH3_GOLDEN_GATE_TEXT, CH3_GOLDEN_MIN_FOUNDATION_LAYER, CH3_GOLDEN_MIN_LAYER, CH3_GOLDEN_SLOPE_GATE_TEXT } from './data/ch3-golden-region.ts';
import { VISITOR_ACTIVITY_CONFIGS } from './data/ch3-visitor.ts';
import { visitorMoveRefusal } from './visitor-spar.ts';
import { sectEntryRefusal, sectRankOf } from './sect-membership.ts';
import { sectPlaceOf, type SectDepartment } from './data/sects.ts';
import { dynamicLocationMetaOf } from './dynamic-map-registry.ts';

export const DANGER_LABEL: readonly string[] = ['安稳', '平常', '有险', '凶险', '极险', '绝地'];
/** 各档建议境界（候选；与第二章五区等级段对应：1~3 / 2~4 · 3~5 / 4~7 / 6~9） */
export const DANGER_RECOMMEND_REALM: readonly number[] = [0, 0, 2, 4, 6, 9];

/** ★ C2-28：宗门里后山几处的危险度（按职责，候选）；其余宗门地点同「界」= 0 */
export const SECT_PLACE_DANGER: Readonly<Partial<Record<SectDepartment, number>>> = { backhill: 2, cliff: 1, forbidden: 4 };

export function dangerOf(loc: string): number {
  const dyn = dynamicLocationMetaOf(loc);
  if (dyn) return dyn.danger;
  if (Object.hasOwn(DEITY_DANGER, loc)) return DEITY_DANGER[loc]!;
  if (Object.hasOwn(NASCENT_DANGER, loc)) return NASCENT_DANGER[loc]!;
  if (Object.hasOwn(CH2_DANGER, loc)) return CH2_DANGER[loc]!;
  if (Object.hasOwn(CH3_FOUNDATION_DANGER, loc)) return CH3_FOUNDATION_DANGER[loc]!;
  if (Object.hasOwn(CH3_GOLDEN_DANGER, loc)) return CH3_GOLDEN_DANGER[loc]!;
  const place = sectPlaceOf(loc);
  if (place && Object.hasOwn(SECT_PLACE_DANGER, place.department)) return SECT_PLACE_DANGER[place.department]!;
  const tag = LOCATIONS[loc]?.tag;
  return tag === '野' || tag === '山' ? 1 : 0;
}

export interface DangerView {
  level: number;
  label: string;
  /** 建议境界（0 档、1 档没有） */
  advice?: string;
  /** 玩家境界不够 ⇒ true（前端用醒目样式） */
  warn: boolean;
}

export function dangerViewOf(p: Player, loc: string): DangerView {
  const dyn = dynamicLocationMetaOf(loc);
  if (dyn && dyn.inheritGateLoc !== loc) {
    const level = dyn.danger;
    const inherited = dangerViewOf(p, dyn.inheritGateLoc);
    if (inherited.advice) {
      return { level, label: DANGER_LABEL[level] ?? '', advice: inherited.advice, warn: inherited.warn };
    }
    const rec = DANGER_RECOMMEND_REALM[level] ?? 0;
    return {
      level, label: DANGER_LABEL[level] ?? '',
      ...(rec > 0 ? { advice: '宜' + (REALMS[rec] ?? '') + '以上' } : {}),
      warn: !meetsQiRequirement(p, rec)
    };
  }
  const level = dangerOf(loc);
  if (Object.hasOwn(DEITY_MIN_LAYER, loc)) return { level, label: DANGER_LABEL[level] ?? '',
    advice: '宜' + cultivationName({ version: 1, realmId: 'spirit', layer: DEITY_MIN_LAYER[loc]! }) + '以上', warn: !!deityStageRefusal(p, loc) };
  if (Object.hasOwn(NASCENT_MIN_LAYER, loc)) return { level, label: DANGER_LABEL[level] ?? '',
    advice: '宜' + cultivationName({ version: 1, realmId: 'nascent', layer: NASCENT_MIN_LAYER[loc]! }) + '以上', warn: !!nascentStageRefusal(p, loc) };
  /* ★ CH3-G2-FOUNDATION-REGIONS-01：筑基档地点按筑基层数提示建议境界 */
  const gdAdvice = Object.hasOwn(CH3_GOLDEN_ADVICE, loc) ? CH3_GOLDEN_ADVICE[loc] : undefined;
  if (gdAdvice) {
    return { level, label: DANGER_LABEL[level] ?? '', advice: '宜' + cultivationName({ version: 1, realmId: gdAdvice.realmId, layer: gdAdvice.layer }) + '以上', warn: !stageAtLeast(p, gdAdvice.realmId, gdAdvice.layer) };
  }
  const fdLayer = CH3_FOUNDATION_ADVICE_LAYER[loc];
  if (fdLayer !== undefined) {
    return { level, label: DANGER_LABEL[level] ?? '', advice: '宜' + cultivationName({ version: 1, realmId: 'foundation', layer: fdLayer }) + '以上', warn: !foundationLayerAtLeast(p, fdLayer) };
  }
  const rec = DANGER_RECOMMEND_REALM[level] ?? 0;
  return {
    level, label: DANGER_LABEL[level] ?? '',
    ...(rec > 0 ? { advice: '宜' + (REALMS[rec] ?? '') + '以上' } : {}),
    warn: !meetsQiRequirement(p, rec)
  };
}

/** 走进更危险的地方、且境界不够 ⇒ 一句提示；否则 null（不刷屏：同档或往安全处走都不说） */
export function dangerWarningOf(p: Player, from: string, to: string): string | null {
  const v = dangerViewOf(p, to);
  if (!v.warn || dangerOf(to) <= dangerOf(from)) return null;
  return '此地' + v.label + '（危险度 ' + v.level + '）—— ' + v.advice + '。这里的东西，凭你眼下的修为未必招架得住。';
}

/* ================= 门禁 ================= */

export interface LocationGate {
  minRealm?: number;
  /** 宗门职阶：outer = 外门及以上；inner = 内门及以上（第二章不开放：只登表，D-262 Q2） */
  rank?: 'registered' | 'outer' | 'inner';
  /** 一律不许进（只有 pass 能放行）—— 禁地 */
  closed?: boolean;
  /** 剧情放行：任一条线到了那一级 ⇒ 上面的条件都不看 */
  pass?: readonly { line: string; stage: number }[];
  /** 主线进度：某条线到第几级 */
  quest?: { line: string; stage: number };
  /** 被拒时说的话（服务端下发） */
  text: string;
}

/** 按地点 ID 配的门禁（宗门之外的个别地点；此刻为空） */
export const LOCATION_GATES: Readonly<Record<string, LocationGate>> = {};

/**
 * ★ C2-28 / D-298 按宗门职责配的门禁（所有宗门共用；措辞不提宗名人名，本宗措辞走 SectConfig.gateText）。
 * 执法堂、后山禁地边缘、思过崖不设门禁（门口 / 边缘本身可去，危险度另算）。改谁要不要门禁 = 改这里一行。
 */
export const SECT_PLACE_GATES: Readonly<Partial<Record<SectDepartment, LocationGate>>> = {
  quarters: { rank: 'inner', text: '前面是内门弟子的居所，外门弟子不得擅入。' },
  archive: { rank: 'inner', text: '里间的书只借给内门弟子，木栅上的铜锁你打不开。' },
  hall: { rank: 'inner', text: '主峰大殿非召不得入，你在殿外的石阶下停住了脚。' },
  forbidden: { closed: true, text: '再往里是禁地，石阶上落着封条。没有宗门的令，谁也不许进。' }
};

const RANK_ORDER = { registered: 1, outer: 2, inner: 3 } as const;

/** 宗门职责地点的门禁：共用规则 + 本宗配置的放行与措辞 */
function sectPlaceGate(to: string): LocationGate | undefined {
  const place = sectPlaceOf(to);
  const base = place && SECT_PLACE_GATES[place.department];
  if (!place || !base) return undefined;
  const pass = place.sect.gatePass?.[place.department], text = place.sect.gateText?.[place.department];
  return { ...base, ...(pass ? { pass } : {}), ...(text ? { text } : {}) };
}

/** Existing and higher structured stages meet old gates; Qi never does. */
function foundationLayerAtLeast(p: Player, layer: number): boolean {
  return meetsStageRequirement(p, { realm: 'foundation', layer });
}

/** 金丹层数 / 筑基层数门槛（结构化 cultivation；金丹玩家同样满足筑基门槛） */
function stageAtLeast(p: Player, realmId: 'foundation' | 'golden', layer: number): boolean {
  return meetsStageRequirement(p, { realm: realmId, layer });
}

export function gateRefusal(p: Player, to: string, gates: Readonly<Record<string, LocationGate>> = LOCATION_GATES): string {
  const dyn = dynamicLocationMetaOf(to);
  if (dyn && dyn.inheritGateLoc !== to) return gateRefusal(p, dyn.inheritGateLoc, gates);
  const stageReason = cultivationAccessRefusal(p);
  if (stageReason) return stageReason;
  const deityReason = deityEntryRefusal(p, to);
  if (deityReason) return deityReason;
  const nascentReason = nascentEntryRefusal(p, to);
  if (nascentReason) return nascentReason;
  // Existing high-realm saves must retain their old supply/return routes when switches close.
  const returningHigh = isExpandedRealm(p.cultivation?.realmId);
  const layerNeeded = CH3_FOUNDATION_MIN_LAYER[to];
  if (layerNeeded !== undefined && !foundationLayerAtLeast(p, layerNeeded)) return CH3_FOUNDATION_GATE_TEXT;
  const goldenNeeded = Object.hasOwn(CH3_GOLDEN_MIN_LAYER, to) ? CH3_GOLDEN_MIN_LAYER[to] : undefined;
  if (goldenNeeded !== undefined && !stageAtLeast(p, 'golden', goldenNeeded)) return CH3_GOLDEN_GATE_TEXT;
  if (goldenNeeded !== undefined && !goldenCoreEnabled() && !returningHigh) return CH3_GOLDEN_CLOSED_TEXT;
  const slopeNeeded = Object.hasOwn(CH3_GOLDEN_MIN_FOUNDATION_LAYER, to) ? CH3_GOLDEN_MIN_FOUNDATION_LAYER[to] : undefined;
  if (slopeNeeded !== undefined && !goldenCoreEnabled() && !returningHigh) return CH3_GOLDEN_CLOSED_TEXT;
  if (slopeNeeded !== undefined && !stageAtLeast(p, 'foundation', slopeNeeded)) return CH3_GOLDEN_SLOPE_GATE_TEXT;
  const g = Object.hasOwn(gates, to) ? gates[to] : sectPlaceGate(to);
  if (!g) return '';
  if (g.pass?.some((q) => (p.quests[q.line] ?? 0) >= q.stage)) return '';
  if (g.closed) return g.text;
  if (g.minRealm !== undefined && !meetsQiRequirement(p, g.minRealm)) return g.text;
  if (g.rank) {
    const r = sectRankOf(p);
    if (!r || RANK_ORDER[r] < RANK_ORDER[g.rank]) return g.text;
  }
  if (g.quest && (p.quests[g.quest.line] ?? 0) < g.quest.stage) return g.text;
  return '';
}

/** 进入某地点的唯一判据（move 每一步、赶路逐段、地图投影都用它） */
const REFUSALS = Symbol('location-refusals');
export function locationRefusal(p: Player, to: string): string {
  const cache = memoInProjection(p, REFUSALS, () => new Map<string, string>());
  if (!cache) return uncachedLocationRefusal(p, to);
  if (!cache.has(to)) cache.set(to, uncachedLocationRefusal(p, to));
  return cache.get(to)!;
}
function uncachedLocationRefusal(p: Player, to: string): string {
  const pgx=pgxEntryRefusal(p,to);if(pgx!==null)return pgx;
  if(!CH3_CLINIC_ENABLED&&PUBLIC_CLINICS.some(c=>(to===c.outer.id||to===c.service.id)&&p.loc!==c.outer.id&&p.loc!==c.service.id))return '公共接待暂未开放。';
  if (VISITOR_ACTIVITY_CONFIGS.some(c => visitorMoveRefusal(to, c))) return '请先在外院查看规则并确认试剑。';
  return sectEntryRefusal(p, to) || gateRefusal(p, to);
}
