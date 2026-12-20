/**
 * CH3-GOLDEN-CORE-01 · 虚弱（渡劫失败的后果，设计稿 §2.2）：七个世界日，期间修炼收益与战斗属性各 ×0.8。
 * 状态只存一处：`flags.goldenCore.weakSince`（起算世界日）。消费方读 `goldenWeakMulOf(p)`（无需世界状态）；
 * 到期由 Gateway 入口的 `syncGoldenWeak(state)` 统一清除，于是「还在虚弱吗」永远是同一个答案。
 */
import type { GameState, Player } from '../types.ts';
import { CH3_GOLDEN } from '../data/ch3-golden.ts';
import { worldDayOf } from '../cognition.ts';
import { parseGoldenRecord } from './golden-record.ts';

/** 虚弱倍率：虚弱中 = 0.8，否则 1（不虚弱的玩家数值逐字节不变） */
export function goldenWeakMulOf(p: Pick<Player, 'flags'>): number {
  return parseGoldenRecord(p.flags.goldenCore)?.weakSince !== undefined ? CH3_GOLDEN.weak.mul : 1;
}
/** 剩余世界日（不虚弱 = 0） */
export function goldenWeakDaysLeft(p: Pick<Player, 'flags'>, world: Pick<GameState['world'], 'tick'>): number {
  const since = parseGoldenRecord(p.flags.goldenCore)?.weakSince;
  return since === undefined ? 0 : Math.max(0, since + CH3_GOLDEN.weak.days - worldDayOf(world.tick));
}
/** 到期（满七日，或世界钟回拨到起算日之前）就解除。只改玩家自己的记录；没有虚弱记录时什么都不做。 */
export function syncGoldenWeak(state: Pick<GameState, 'player' | 'world'>): void {
  const p = state.player, rec = parseGoldenRecord(p.flags.goldenCore);
  if (!rec || rec.weakSince === undefined) return;
  const day = worldDayOf(state.world?.tick ?? 0);
  if (day - rec.weakSince >= CH3_GOLDEN.weak.days || day < rec.weakSince) {
    const { weakSince: _gone, ...rest } = rec;
    p.flags.goldenCore = rest;
  }
}
