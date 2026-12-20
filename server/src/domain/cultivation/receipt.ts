import type { Player } from '../types.ts';
/** One shared sequence; older foundation receipts may remain beside a newer golden receipt. */
export function latestBreakthroughReceipt(p: Player) {
  const b = p.flags.chapter2?.breakthrough, seq = b?.attemptSeq;
  const golden = p.flags.goldenCore?.receipt;
  if (golden && golden.seq === seq) return golden;
  return b?.receipt && b.receipt.seq === seq ? b.receipt : undefined;
}
