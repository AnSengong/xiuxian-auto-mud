/**
 * AUC-02-A：竞价策略（闭集口径，纯数据 + 纯函数）。
 *
 * 冻结四件事：
 *  1. **最小加价**：出价下限 = 当前最高价 + max(1, 最高价 × 5% 向下取整)；
 *     还没有人出价时，下限就是起拍价。
 *  2. **同人加价**：当前最高者可以自己抬高，只补差额（不重复冻结全款）。
 *  3. **末秒策略**：最后 60 秒内的有效出价把截止时间顺延 60 秒，最多 5 次；
 *     无论如何不超过 `createdAtUtc + maxDurationMs`（硬上界，防无限顺延）。
 *  4. **截止与流拍**：`now >= endsAtUtc` 即封盘，不再接受出价；封盘时没有最高价 ⇒ 流拍
 *     （物品退回卖家、钱不动、挂单费不退）。
 */
export const BID_POLICY = Object.freeze({
  /** 最小加价：万分比（5%），向下取整。 */
  minIncrementBp: 500,
  minIncrementLow: 1,
  /** 最后多少毫秒算"末秒"。 */
  antiSnipeWindowMs: 60_000,
  /** 每次末秒出价顺延多少。 */
  extensionMs: 60_000,
  /** 最多顺延几次。 */
  maxExtensions: 5,
  /** 竞价挂单允许的最短 / 最长时长。 */
  minDurationMs: 60_000,
  maxDurationMs: 7 * 24 * 60 * 60 * 1000,
});

/** 当前最高价之上的最小加价（还没有最高价时返回 0，调用方改用起拍价）。 */
export function minBidIncrement(highest: number): number {
  if (!Number.isSafeInteger(highest) || highest < 0) return BID_POLICY.minIncrementLow;
  return Math.max(BID_POLICY.minIncrementLow, Math.floor(highest * BID_POLICY.minIncrementBp / 10_000));
}

/** 下一次出价的最低金额。 */
export function nextBidFloor(startPrice: number, highest: number | null): number {
  if (highest === null) return startPrice;
  return highest + minBidIncrement(highest);
}

/** 封盘判定：半开区间，`now >= endsAtUtc` 即已封盘。 */
export function bidClosedAt(endsAtUtc: number, nowUtc: number): boolean {
  return nowUtc >= endsAtUtc;
}

export interface BidClockInput {
  endsAtUtc: number;
  createdAtUtc: number;
  extensions: number;
}

/**
 * 末秒顺延：返回新的截止时间与是否顺延。
 * `now` 必须早于截止（封盘后不再顺延）。
 */
export function extendBidDeadline(input: BidClockInput, nowUtc: number): { endsAtUtc: number; extended: boolean } {
  if (bidClosedAt(input.endsAtUtc, nowUtc)) return { endsAtUtc: input.endsAtUtc, extended: false };
  if (input.endsAtUtc - nowUtc > BID_POLICY.antiSnipeWindowMs) return { endsAtUtc: input.endsAtUtc, extended: false };
  if (input.extensions >= BID_POLICY.maxExtensions) return { endsAtUtc: input.endsAtUtc, extended: false };
  const hardCap = input.createdAtUtc + BID_POLICY.maxDurationMs;
  const next = Math.min(hardCap, input.endsAtUtc + BID_POLICY.extensionMs);
  return next > input.endsAtUtc ? { endsAtUtc: next, extended: true } : { endsAtUtc: input.endsAtUtc, extended: false };
}
