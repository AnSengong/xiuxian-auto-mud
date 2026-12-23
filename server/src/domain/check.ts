/**
 * 统一属性检定（独立项目新增）：attr 读取 + 境界修正 + 上限钳制 + 可复现掷骰。
 * 五档结果：crit_fail / fail / partial / success / crit_success。
 * 规则层决定结果；LLM 只能发起带 {attr, dc} 的提案，不能自行裁决。
 */
import type { Player } from './types.ts';

export type CheckAttr = 'insight' | 'resolve' | 'sense' | 'luck' | 'constitution' | 'soul_strength';
export const CHECK_ATTRS: readonly CheckAttr[] = [
  'insight', 'resolve', 'sense', 'luck', 'constitution', 'soul_strength'
] as const;
export type CheckOutcome = 'crit_fail' | 'fail' | 'partial' | 'success' | 'crit_success';
export interface CheckResult {
  attr: CheckAttr;
  value: number;
  dc: number;
  roll: number;
  bonus: number;
  total: number;
  outcome: CheckOutcome;
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
function clampAttr(n: number): number {
  return Number.isFinite(n) ? Math.max(1, Math.min(100, Math.round(n))) : 50;
}

/** 读取属性值。命运四维取自既有 `flags.fate`（T-166 转正），其余先取 50 占位。 */
export function attrValueOf(p: Player, attr: CheckAttr): number {
  const f = p.flags.fate;
  switch (attr) {
    case 'insight': return clampAttr(f?.insight ?? 50);
    case 'resolve': return clampAttr(f?.resolve ?? 50);
    case 'sense': return clampAttr(f?.sense ?? 50);
    case 'luck': return clampAttr(f?.luck ?? 50);
    case 'constitution': return clampAttr(50 + Math.floor(Math.max(0, p.hpMax - 80) / 4));
    case 'soul_strength': return 50;
  }
}

/** 同一 seed 必须得到同一结果（确定性）。bonusMod 用于志向等受限规则加值。 */
export function checkAttr(p: Player, attr: CheckAttr, dc: number, seed: string, bonusMod = 0): CheckResult {
  const safeDc = Number.isFinite(dc) ? Math.max(1, Math.min(50, Math.round(dc))) : 12;
  const value = attrValueOf(p, attr);
  const realmBonus = Math.max(0, Math.min(20, Math.floor((Number.isFinite(p.realm) ? p.realm : 0) * 1.5)));
  const extra = Number.isFinite(bonusMod) ? Math.max(-5, Math.min(5, Math.round(bonusMod))) : 0;
  const roll = 1 + (fnv1a(seed + ':' + attr + ':' + safeDc) % 20);
  const bonus = Math.floor(value / 10) + realmBonus + extra;
  const total = roll + bonus;
  const margin = total - safeDc;
  let outcome: CheckOutcome;
  if (roll === 1 || margin <= -10) outcome = 'crit_fail';
  else if ((roll === 20 && margin >= 0) || margin >= 10) outcome = 'crit_success';
  else if (margin >= 0) outcome = 'success';
  else if (margin >= -3) outcome = 'partial';
  else outcome = 'fail';
  return { attr, value, dc: safeDc, roll, bonus, total, outcome };
}
