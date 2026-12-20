/**
 * ★ C2-47b 世界变量 → 真实数字（修炼 / 药园 / 修炼室 / 坊市收价）的**唯一读口**。
 *
 * 纯读：不初始化账、不结算、不标脏。数值在 data/sect-world-effects.ts；消费点各只调这里一行，
 * 并把这里给的原因句挂进回执，让玩家看得见「为什么变了」。
 */
import type { Player, WorldState } from './types.ts';
import { SECT_WORLD_EFFECTS as E, SECT_WORLD_EFFECT_TEXT as T, SECT_WORLD_EFFECT_PANEL as P } from './data/sect-world-effects.ts';
import { MARKET_BUY_PERCENT } from './data/market-buyer.ts';
import { LEGACY_MARKET_SCOPE, worldScopeDefinitions } from './data/sect-world-scopes.ts';
import { worldScopeValues } from './scoped-world.ts';
import { selectedSectId } from './sect-account.ts';
import { sectRankOf } from './sect-membership.ts';
import { sectConfig } from './data/sects.ts';
import { sectRumorEffectsOf } from './sect-rumor.ts';
import type { SectRumorKind } from './data/sect-rumor.ts';

/** 这一宗此刻的灵气（未配置的宗 ⇒ undefined：不生效） */
export function sectSpirit(w: WorldState, sectId: string): number | undefined {
  const key = `sect:${sectId}` as const;
  if (!worldScopeDefinitions()[key]) return undefined;
  return worldScopeValues(w, key).qingyun_spirit;
}

/** 修炼倍率与原因（只对已入宗的弟子；凡人 / 第一章恒为 1） */
export function cultivationEffect(w: WorldState, p: Player): { mul: number; note: string } {
  if (!sectRankOf(p)) return { mul: 1, note: '' };
  const v = sectSpirit(w, selectedSectId(p));
  if (v === undefined) return { mul: 1, note: '' };
  if (v < E.spirit.lowBelow) return { mul: E.spirit.lowCultMul, note: T.cultLow };
  if (v > E.spirit.richAbove) return { mul: E.spirit.richCultMul, note: T.cultRich };
  return { mul: 1, note: '' };
}

/** 修炼室加成是否还在（灵脉告急 ⇒ 失效；倍率仍由 sect-construction 算，这里只判开关） */
export function trainingRoomDrained(w: WorldState, sectId: string): boolean {
  const v = sectSpirit(w, sectId);
  return v !== undefined && v < E.spirit.drainedBelow;
}

/** 风声（C2-45 生产、本模块消费）：此刻这一类的倍率与原因句；没有 ⇒ ×1 */
function rumorOf(w: WorldState, sectId: string, kind: SectRumorKind): { factor: number; note: string } {
  const e = sectRumorEffectsOf(w, sectId).find((x) => x.kind === kind);
  return e ? { factor: e.factor, note: '风声：' + e.reason.replace(/。$/, '') } : { factor: 1, note: '' };
}

/** 药园一周期收成（n = 设施等级给的株数）与原因：灵气稀薄 × 药园风声，相乘、四舍五入、至少 1 株 */
export function harvestEffect(w: WorldState, sectId: string, n: number): { n: number; note: string } {
  if (n <= 0) return { n, note: '' };
  const v = sectSpirit(w, sectId), low = v !== undefined && v < E.spirit.lowBelow;
  const rumor = rumorOf(w, sectId, 'garden_yield');
  const mul = (low ? E.spirit.lowHarvestMul : 1) * rumor.factor;
  if (mul === 1) return { n, note: '' };
  return { n: Math.max(1, Math.round(n * mul)), note: [low ? T.harvestLow : '', rumor.note].filter(Boolean).join('；') };
}

/** ★ 灵矿风声：「灵矿整理」交付的炼器材料份数（n = 原份数）与原因；没有风声 ⇒ 原样 */
export function mineYieldEffect(w: WorldState, sectId: string, n: number): { n: number; note: string } {
  const rumor = rumorOf(w, sectId, 'mine_yield');
  if (rumor.factor === 1 || n <= 0) return { n, note: '' };
  return { n: Math.max(1, Math.round(n * rumor.factor)), note: rumor.note };
}

/** 坊市收购商此刻按标价的几成收（区域 scope；没有世界 ⇒ 常价） */
export function marketBuyPercent(w: WorldState | undefined): { percent: number; note: string } {
  if (!w) return { percent: MARKET_BUY_PERCENT, note: '' };
  const v = worldScopeValues(w, `region:${LEGACY_MARKET_SCOPE}`).market_material_price;
  if (v !== undefined && v > E.market.highAbove) return { percent: E.market.highPercent, note: T.marketHigh };
  if (v !== undefined && v < E.market.lowBelow) return { percent: E.market.lowPercent, note: T.marketLow };
  return { percent: MARKET_BUY_PERCENT, note: '' };
}

/** 宗门面板上「此刻本宗受什么影响」的原因句（没有影响 ⇒ 空） */
export function sectWorldEffectLines(w: WorldState, sectId: string): string[] {
  const v = sectSpirit(w, sectId);
  if (v === undefined || !sectConfig(sectId)) return [];
  const out: string[] = [];
  if (v < E.spirit.lowBelow) out.push(P.cultLow, P.harvestLow);
  if (v < E.spirit.drainedBelow) out.push(P.trainingDrained);
  if (v > E.spirit.richAbove) out.push(P.cultRich);
  const lines = out.length ? ['本宗灵气 ' + v + (v < E.spirit.lowBelow ? '（稀薄）' : '（充盈）') + '：' + out.join('、') + '。'] : [];
  /* ★ 正在生效的风声：原因 + 影响 + 到第几日（世界日，与风声账同口径） */
  for (const e of sectRumorEffectsOf(w, sectId)) {
    const what = e.kind === 'garden_yield' ? '药园收成' : '灵矿收成';
    const pct = Math.round((e.factor - 1) * 100);
    lines.push('风声：' + e.reason.replace(/。$/, '') + '（' + what + (pct >= 0 ? '多' : '少') + Math.abs(pct) + '%，至第 ' + e.endDay + ' 日）。');
  }
  return lines;
}
