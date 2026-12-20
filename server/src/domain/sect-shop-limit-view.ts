/** C2-36c1: read-only server projection. No Gateway, IO, activation or settlement.
 * Caller supplies the authenticated player's own sect account and server time.
 * This module never returns purchase proofs, private identities or a candidate as a receipt.
 */
import { SECT_SHOP_LIMIT_GOODS, SECT_SHOP_LIMIT_POLICY, type SectShopLimitPolicy } from './data/sect-shop-limits.ts';
import { LIFE_DAY_OFFSET_MS } from './npc-life.ts';
import { parseSectShopLimitRecord, quoteSectShopLimit, shopLimitReasonText,
  type ShopLimitContext, type ShopLimitReason } from './sect-shop-limit.ts';

export type SectShopLimitViewContext = Omit<ShopLimitContext, 'sku'>;
export interface ShopLimitTimeView { atMs: number; beijingText: string }
export interface ShopLimitRowView {
  name: string; sku: string;
  status: 'available' | 'full' | 'inactive' | 'unavailable';
  maximum: number | null; used: number | null; remaining: number | null;
  reset: ShopLimitTimeView | null; reason: ShopLimitReason | null; text: string;
}
export interface ShopLimitReceiptView {
  name: string; sku: string; paidContribution: number;
  purchasedAt: ShopLimitTimeView; periodReset: ShopLimitTimeView;
  usedAfterPurchase: number; remainingAfterPurchase: number;
  text: string;
}
export interface SectShopLimitView {
  realDays: 3; rows: ShopLimitRowView[]; lastReceipt: ShopLimitReceiptView | null;
}

function timeView(atMs: number): ShopLimitTimeView {
  // Formatting only: the helper owns calendar windows and reset calculations.
  const date = new Date(atMs + LIFE_DAY_OFFSET_MS);
  return { atMs, beijingText: date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '') + '（北京时间）' };
}
function contextCopy(raw: SectShopLimitViewContext): SectShopLimitViewContext {
  // Refuse accessors/prototypes without executing getters while building per-SKU inputs.
  if (raw && typeof raw === 'object' && !Array.isArray(raw)
    && (Object.getPrototypeOf(raw) === Object.prototype || Object.getPrototypeOf(raw) === null)
    && Object.values(Object.getOwnPropertyDescriptors(raw)).every(d => 'value' in d)) return { ...raw };
  return { playerId: '', sectId: '', nowMs: Number.NaN, effectiveFromWindow: Number.NaN };
}
export function projectSectShopLimitView(raw: unknown, context: SectShopLimitViewContext,
  policy: SectShopLimitPolicy = SECT_SHOP_LIMIT_POLICY): SectShopLimitView {
  const ctx = contextCopy(context);
  const rows: ShopLimitRowView[] = Object.entries(SECT_SHOP_LIMIT_GOODS).map(([name, sku]) => {
    const quote = quoteSectShopLimit(raw, { ...ctx, sku }, policy);
    if (!quote.ok) return { name, sku, status: quote.reason === 'not_effective' ? 'inactive' : 'unavailable',
      maximum: null, used: null, remaining: null, reset: null, reason: quote.reason,
      text: shopLimitReasonText(quote.reason) };
    const reset = timeView(quote.resetAtMs), full = quote.remaining === 0;
    const reason = full ? 'quota_full' : null;
    return { name, sku, status: full ? 'full' : 'available', maximum: quote.maximum, used: quote.used,
      remaining: quote.remaining, reset, reason,
      text: (reason ? shopLimitReasonText(reason) + ' ' : '')
        + `本周期剩余${quote.remaining}/${quote.maximum}颗；下次恢复：${reset.beijingText}。` };
  });
  let lastReceipt: ShopLimitReceiptView | null = null;
  // Only a valid owned, currently readable account may expose its persisted last transaction.
  // No caller-supplied candidate/receipt object is treated as a completed purchase.
  if (rows.some(row => row.status === 'available' || row.status === 'full')) {
    const parsed = parseSectShopLimitRecord(raw);
    if (parsed.kind === 'valid' && parsed.value.playerId === ctx.playerId && parsed.value.sectId === ctx.sectId) {
      const last = parsed.value.last;
      const good = last && Object.entries(SECT_SHOP_LIMIT_GOODS).find(([, sku]) => sku === last.proof.sku);
      if (last && good && last.proof.policyId === policy.id) {
        const [name, sku] = good;
        const purchasedAt = timeView(last.atMs), periodReset = timeView(last.resetAtMs);
        lastReceipt = { name, sku, paidContribution: last.cost, purchasedAt, periodReset,
          usedAfterPurchase: last.usedAfter, remainingAfterPurchase: last.remainingAfter,
          text: `已兑换${name}1颗，已付${last.cost}贡献；成交时本品余量${last.remainingAfter}颗。`
            + `成交时间：${purchasedAt.beijingText}。当前余量请以货单为准；本回执不会再次扣贡献或发药。` };
      }
    }
  }
  return { realDays: 3, rows, lastReceipt };
}
