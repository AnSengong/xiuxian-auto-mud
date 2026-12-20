/**
 * 统一派生属性读口（独立项目新增）。
 * 规则层所有新增能力（奇遇/托管/UI）读这里，不在存档列里追加 Buff 结果。
 * 旧函数 atkOf / defenseOf / magicOf / resOf 已接入 statusModsOf，因此这里同时随持久状态变化。
 */
import type { Player, PlayerStatus } from './types.ts';
import { atkOf } from './store.ts';
import { defenseOf } from './combat.ts';
import { magicOf, resOf } from './battle/attributes.ts';
import { activeStatuses } from './status.ts';

export interface DerivedStats {
  hpMax: number;
  mpMax: number;
  atk: number;
  defense: number;
  magic: number;
  res: number;
  speed: number;
  critRate: number;
  armorPen: number;
  stealth: number;
  cultNeed: number;
  statuses: PlayerStatus[];
  /** Phase 2 休眠占位（不回写、不参与现有公式）。 */
  dormant?: Player['flags']['dormant'];
}

export function deriveStats(p: Player, tick?: number): DerivedStats {
  return {
    hpMax: p.hpMax,
    mpMax: p.mpMax,
    atk: atkOf(p),
    defense: defenseOf(p),
    magic: magicOf(p),
    res: resOf(p),
    /* 速度/暴击/破甲/隐匿在 Phase 1 休眠：读占位字段，缺省 0，不参与战斗公式。 */
    speed: p.flags.dormant?.speed ?? 0,
    critRate: p.flags.dormant?.critRate ?? 0,
    armorPen: p.flags.dormant?.armorPen ?? 0,
    stealth: p.flags.dormant?.stealth ?? 0,
    cultNeed: p.cultNeed,
    statuses: tick === undefined ? [...(p.flags.statuses ?? [])] : activeStatuses(p, tick),
    ...(p.flags.dormant ? { dormant: p.flags.dormant } : {})
  };
}
