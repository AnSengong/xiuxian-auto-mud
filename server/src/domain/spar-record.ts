/** 切磋的玩家存档：`flags.spar`，只记「哪个世界日已领过几次收益」。读取时逐项校验，坏数据一律当作没有（不猜）。 */
export interface SparRecord { day: number; rewarded: number }
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
export function parseSparRecord(raw: unknown): SparRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  return count(r.day) && count(r.rewarded) && r.rewarded <= 1000 ? { day: r.day, rewarded: r.rewarded } : undefined;
}
