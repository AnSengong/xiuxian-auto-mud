import type { Player } from './types.ts';
import type { SpiritStoneGrade } from './data/spirit-stones.ts';
import { isStoneCount, stoneLabel } from './spirit-stones.ts';
export interface StoneWallet { mid: number; high: number }
export function parseStoneWallet(raw: unknown): StoneWallet | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const v = raw as Record<string, unknown>;
  if (!isStoneCount(v.mid) || !isStoneCount(v.high)) return undefined;
  return { mid: v.mid, high: v.high };
}
export function stoneBalance(p: Player, grade: SpiritStoneGrade): number {
  return grade === 'low' ? p.stones : p.flags.chapter2?.wallet?.[grade] ?? 0;
}
/** Validate the complete delta before any write. No automatic change. */
function nextWallet(p: Player, delta: Partial<Record<SpiritStoneGrade, number>>) {
  const next = { low: stoneBalance(p, 'low'), mid: stoneBalance(p, 'mid'), high: stoneBalance(p, 'high') };
  for (const grade of ['low', 'mid', 'high'] as const) {
    if (!isStoneCount(next[grade])) return undefined;
    const d = delta[grade] ?? 0;
    if (!Number.isSafeInteger(d) || !isStoneCount(next[grade] + d)) return undefined;
    next[grade] += d;
  }
  return next;
}
export function canChangeStones(p: Player, delta: Partial<Record<SpiritStoneGrade, number>>): boolean { return !!nextWallet(p, delta); }
export function changeStones(p: Player, delta: Partial<Record<SpiritStoneGrade, number>>): boolean {
  const next = nextWallet(p, delta); if (!next) return false;
  p.stones = next.low;
  (p.flags.chapter2 ??= {}).wallet = { mid: next.mid, high: next.high };
  return true;
}
export function stoneWalletText(p: Player): string {
  return (['low', 'mid', 'high'] as const).map(g => `${stoneBalance(p, g)} ${stoneLabel(g)}`).join(' · ');
}
