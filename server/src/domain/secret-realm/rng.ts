/**
 * 秘境的确定性随机源：同一串种子 ⇒ 同一串数（入境时掷定一切，刷新 / 重试不重掷）。
 * 哈希沿用 store.hashSeed（FNV-1a + 雪崩），这里只补一个 32 位序列发生器（mulberry32）。
 */
import { hashSeed } from '../store.ts';

export type Rand = () => number;

export function seededRand(...parts: Array<string | number>): Rand {
  let a = hashSeed(0, ...parts) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

export function randInt(rand: Rand, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1));
}

export function pickOne<T>(rand: Rand, list: readonly T[]): T {
  if (!list.length) throw new Error('secret-realm pickOne: empty list');
  return list[Math.floor(rand() * list.length)]!;
}

/** 原地洗牌（Fisher–Yates，走给定随机源） */
export function shuffle<T>(rand: Rand, list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}
