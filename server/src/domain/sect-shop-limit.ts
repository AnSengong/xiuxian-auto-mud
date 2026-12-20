/** C2-36b: pure purchase limit projections/commit candidates. No IO, Player writes,
 * inventory changes, contribution spend, eligibility grant, AI or wall-clock reads.
 * Caller binds actual player/sect and keeps candidate + spend + item in one Gateway transaction.
 */
import { lifeDayOf, LIFE_DAY_OFFSET_MS } from './npc-life.ts';
import { SECT_SHOP_LIMIT_POLICY, type SectShopLimitPolicy } from './data/sect-shop-limits.ts';

export interface ShopPurchaseProof {
  playerId: string; sectId: string; sku: string; policyId: string; revision: string;
  window: number; expectedSeq: number;
}
export interface ShopPurchaseReceipt {
  proof: ShopPurchaseProof; seq: number; cost: number; atMs: number;
  usedAfter: number; remainingAfter: number; resetAtMs: number;
}
export interface SectShopLimitRecord {
  schemaVersion: 1; playerId: string; sectId: string; window: number;
  usedBySku: Record<string, number>; seq: number; last?: ShopPurchaseReceipt;
}
export type ShopLimitRead = { kind: 'missing' } | { kind: 'valid'; value: SectShopLimitRecord }
  | { kind: 'corrupt' } | { kind: 'unsupported-schema' };
export interface ShopLimitContext {
  playerId: string; sectId: string; sku: string; nowMs: number;
  /** Integration sets a public activation boundary; no default release date. */
  effectiveFromWindow: number;
}
export type ShopLimitReason = 'invalid_context' | 'invalid_policy' | 'not_effective' | 'unlisted_sku'
  | 'corrupt_record' | 'unsupported_schema' | 'foreign_account' | 'clock_rollback'
  | 'invalid_proof' | 'stale_proof' | 'quota_full' | 'overflow' | 'invalid_cost';
/** Player-facing reasons avoid exposing parser/config implementation details. */
export function shopLimitReasonText(reason: ShopLimitReason): string {
  if (reason === 'quota_full') return '本周期已购满，请查看下次恢复时间。';
  if (reason === 'clock_rollback') return '时间记录尚未恢复，请稍后重试。';
  if (reason === 'foreign_account') return '这份购买记录不属于你的本宗账户。';
  if (reason === 'corrupt_record' || reason === 'unsupported_schema' || reason === 'overflow')
    return '购买记录暂不可用，未扣贡献；请联系管理员。';
  if (reason === 'not_effective') return '限购周期尚未开始。';
  if (reason === 'unlisted_sku') return '此物不在当前可兑换货单中。';
  return '兑换条件已变化，未扣贡献；请刷新丹房面板后重试。';
}
export type ShopLimitQuote = { ok: false; reason: ShopLimitReason }
  | { ok: true; proof: ShopPurchaseProof; used: number; maximum: number; remaining: number; resetAtMs: number };
export type ShopPurchaseResult = { kind: 'refused'; reason: ShopLimitReason }
  | { kind: 'replay'; receipt: ShopPurchaseReceipt }
  | { kind: 'candidate'; next: SectShopLimitRecord; receipt: ShopPurchaseReceipt };

const DAY_MS = 86400000;
const count = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9:_-]{1,96}$/.test(x);
function plain(x: unknown): x is Record<string, unknown> {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return (proto === Object.prototype || proto === null) && Object.values(Object.getOwnPropertyDescriptors(x))
    .every(d => 'value' in d);
}
/** Stable JSON property order; never trusts client time, remaining, price or count. */
export function encodeShopPurchaseProof(p: ShopPurchaseProof): string {
  return JSON.stringify({ playerId: p.playerId, sectId: p.sectId, sku: p.sku, policyId: p.policyId,
    revision: p.revision, window: p.window, expectedSeq: p.expectedSeq });
}
function proofOf(raw: unknown): ShopPurchaseProof | undefined {
  if (!plain(raw) || !id(raw.playerId) || !id(raw.sectId) || !id(raw.sku) || !id(raw.policyId)
    || !id(raw.revision) || !count(raw.window) || !count(raw.expectedSeq)) return undefined;
  return { playerId: raw.playerId, sectId: raw.sectId, sku: raw.sku, policyId: raw.policyId,
    revision: raw.revision, window: raw.window, expectedSeq: raw.expectedSeq };
}
export function decodeShopPurchaseProof(text: unknown): ShopPurchaseProof | undefined {
  if (typeof text !== 'string' || text.length > 768) return undefined;
  try { return proofOf(JSON.parse(text)); } catch { return undefined; }
}
function receiptOf(raw: unknown): ShopPurchaseReceipt | undefined {
  if (!plain(raw)) return undefined;
  const proof = proofOf(raw.proof);
  if (!proof || !count(raw.seq) || raw.seq < 1 || proof.expectedSeq !== raw.seq - 1
    || !count(raw.cost) || raw.cost < 1 || !count(raw.atMs) || !count(raw.usedAfter) || raw.usedAfter < 1
    || !count(raw.remainingAfter) || !count(raw.resetAtMs)) return undefined;
  const time = shopLimitWindow(raw.atMs);
  if (!time || time.window !== proof.window || time.resetAtMs !== raw.resetAtMs) return undefined;
  return { proof, seq: raw.seq, cost: raw.cost, atMs: raw.atMs, usedAfter: raw.usedAfter,
    remainingAfter: raw.remainingAfter, resetAtMs: raw.resetAtMs };
}
/** Fail-closed result must itself survive the enclosing account parser. Never drop bad raw to undefined. */
export function parseSectShopLimitRecord(raw: unknown): ShopLimitRead {
  if (raw === undefined) return { kind: 'missing' };
  if (!plain(raw)) return { kind: 'corrupt' };
  if (count(raw.schemaVersion) && raw.schemaVersion > 1) return { kind: 'unsupported-schema' };
  if (raw.schemaVersion !== 1 || !id(raw.playerId) || !id(raw.sectId) || !count(raw.window)
    || !count(raw.seq) || !plain(raw.usedBySku) || Object.keys(raw.usedBySku).length > 64) return { kind: 'corrupt' };
  const usedBySku: Record<string, number> = Object.create(null);
  let total = 0;
  for (const [sku, amount] of Object.entries(raw.usedBySku)) {
    if (!id(sku) || !count(amount) || total > Number.MAX_SAFE_INTEGER - amount) return { kind: 'corrupt' };
    usedBySku[sku] = amount; total += amount;
  }
  if (total > raw.seq) return { kind: 'corrupt' };
  const last = raw.last === undefined ? undefined : receiptOf(raw.last);
  if ((raw.seq > 0 && !last) || (raw.last !== undefined && !last)) return { kind: 'corrupt' };
  if (last && (last.seq !== raw.seq || last.proof.playerId !== raw.playerId || last.proof.sectId !== raw.sectId
    || last.proof.window > raw.window || (last.proof.window === raw.window && usedBySku[last.proof.sku] !== last.usedAfter)))
    return { kind: 'corrupt' };
  return { kind: 'valid', value: { schemaVersion: 1, playerId: raw.playerId, sectId: raw.sectId,
    window: raw.window, usedBySku, seq: raw.seq, ...(last ? { last } : {}) } };
}
export function shopLimitWindow(nowMs: number): { window: number; resetAtMs: number } | undefined {
  // Date-compatible safe milliseconds; no NaN/Infinity/fraction/overflow clock can reset quota.
  if (!count(nowMs) || nowMs > 8640000000000000 - DAY_MS * 3) return undefined;
  const window = Math.floor(lifeDayOf(nowMs) / 3);
  return { window, resetAtMs: (window + 1) * 3 * DAY_MS - LIFE_DAY_OFFSET_MS };
}
function policyValid(p: SectShopLimitPolicy): boolean {
  return plain(p) && id(p.id) && id(p.revision) && p.realDays === 3 && plain(p.maximumBySku)
    && Object.keys(p.maximumBySku).length <= 64 && Object.entries(p.maximumBySku).every(([sku, max]) => id(sku) && count(max));
}
export function quoteSectShopLimit(raw: unknown, ctx: ShopLimitContext,
  policy: SectShopLimitPolicy = SECT_SHOP_LIMIT_POLICY): ShopLimitQuote {
  if (!plain(ctx) || !id(ctx.playerId) || !id(ctx.sectId) || !id(ctx.sku) || !count(ctx.effectiveFromWindow))
    return { ok: false, reason: 'invalid_context' };
  const time = shopLimitWindow(ctx.nowMs);
  if (!time) return { ok: false, reason: 'invalid_context' };
  if (!policyValid(policy)) return { ok: false, reason: 'invalid_policy' };
  if (!Object.hasOwn(policy.maximumBySku, ctx.sku)) return { ok: false, reason: 'unlisted_sku' };
  const parsed = parseSectShopLimitRecord(raw);
  if (parsed.kind === 'corrupt') return { ok: false, reason: 'corrupt_record' };
  if (parsed.kind === 'unsupported-schema') return { ok: false, reason: 'unsupported_schema' };
  const record = parsed.kind === 'valid' ? parsed.value : undefined;
  if (record && (record.playerId !== ctx.playerId || record.sectId !== ctx.sectId)) return { ok: false, reason: 'foreign_account' };
  if (record && (time.window < record.window ||
    (record.last && lifeDayOf(ctx.nowMs) < lifeDayOf(record.last.atMs))))
    return { ok: false, reason: 'clock_rollback' };
  if (time.window < ctx.effectiveFromWindow) return { ok: false, reason: 'not_effective' };
  const used = record?.window === time.window ? record.usedBySku[ctx.sku] ?? 0 : 0;
  const maximum = policy.maximumBySku[ctx.sku]!, seq = record?.seq ?? 0;
  return { ok: true, proof: { playerId: ctx.playerId, sectId: ctx.sectId, sku: ctx.sku,
    policyId: policy.id, revision: policy.revision, window: time.window, expectedSeq: seq },
    used, maximum, remaining: Math.max(0, maximum - used), resetAtMs: time.resetAtMs };
}
export function proposeSectShopPurchase(raw: unknown, ctx: ShopLimitContext, proofText: unknown, cost: number,
  policy: SectShopLimitPolicy = SECT_SHOP_LIMIT_POLICY): ShopPurchaseResult {
  const quote = quoteSectShopLimit(raw, ctx, policy);
  if (!quote.ok) return { kind: 'refused', reason: quote.reason };
  const proof = decodeShopPurchaseProof(proofText);
  if (!proof) return { kind: 'refused', reason: 'invalid_proof' };
  if (proof.playerId !== ctx.playerId || proof.sectId !== ctx.sectId || proof.sku !== ctx.sku
    || proof.policyId !== policy.id || proof.revision !== policy.revision || proof.window !== quote.proof.window)
    return { kind: 'refused', reason: 'stale_proof' };
  const parsed = parseSectShopLimitRecord(raw), old = parsed.kind === 'valid' ? parsed.value : undefined;
  if (old?.last && encodeShopPurchaseProof(old.last.proof) === encodeShopPurchaseProof(proof))
    return { kind: 'replay', receipt: old.last };
  if (proof.expectedSeq !== quote.proof.expectedSeq) return { kind: 'refused', reason: 'stale_proof' };
  if (quote.proof.expectedSeq === Number.MAX_SAFE_INTEGER) return { kind: 'refused', reason: 'overflow' };
  if (!count(cost) || cost < 1) return { kind: 'refused', reason: 'invalid_cost' };
  if (quote.remaining === 0) return { kind: 'refused', reason: 'quota_full' };
  const seq = quote.proof.expectedSeq + 1;
  const receipt: ShopPurchaseReceipt = { proof: { ...proof }, seq, cost, atMs: ctx.nowMs,
    usedAfter: quote.used + 1, remainingAfter: quote.remaining - 1, resetAtMs: quote.resetAtMs };
  const usedBySku: Record<string, number> = Object.assign(Object.create(null),
    old?.window === quote.proof.window ? old.usedBySku : {});
  if (!Object.hasOwn(usedBySku, ctx.sku) && Object.keys(usedBySku).length >= 64)
    return { kind: 'refused', reason: 'overflow' };
  usedBySku[ctx.sku] = receipt.usedAfter;
  return { kind: 'candidate', next: { schemaVersion: 1, playerId: ctx.playerId, sectId: ctx.sectId,
    window: quote.proof.window, usedBySku, seq, last: receipt }, receipt };
}
