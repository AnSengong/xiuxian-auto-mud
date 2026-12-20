/**
 * AUC-01-B · 一口价购买：凭据解析、冻结计划与成交报价（纯领域，无 IO）。
 *
 * 分工：本文件只做**客户端来得及伪造的部分**与**给玩家确认用的数字**；
 * 权威判定（余额、自买、到期、revision、托管数量）一律在 `auction-repo` 的事务里重做 ——
 * 这里算出的报价**不能**被当成成交依据，只能用于「确认购买」弹窗与回执对账。
 */
import type { AuctionListing } from './contracts.ts';
import {
  AUCTION_FEE_POLICY, AUCTION_LIMITS, isExpiredAt, isRevision, isValidCount, isValidId,
  safeAmount, saleTax,
} from './contracts.ts';

export const AUCTION_PURCHASE_REFUSALS = [
  'INVALID_REQUEST',
  'INVALID_QUANTITY',
  'INVALID_REVISION',
  'LISTING_CLOSED',
  'LISTING_EXPIRED',
  'SELF_PURCHASE',
  'OVERFLOW',
] as const;

export type AuctionPurchaseRefusalCode = typeof AUCTION_PURCHASE_REFUSALS[number];

export interface AuctionPurchaseRefusal {
  ok: false;
  code: AuctionPurchaseRefusalCode;
  message: string;
}

const refuse = (code: AuctionPurchaseRefusalCode, message: string): AuctionPurchaseRefusal => ({ ok: false, code, message });

export interface AuctionBuyRequest {
  requestId: string;
  listingId: string;
  count: number;
}

/** 交给运行时的冻结计划：执行者、版本、数量都已定死；价格由服务端从挂单行读取。 */
export interface AuctionPurchasePlan extends AuctionBuyRequest {
  actorId: string;
  expectedRevision: number;
}

export interface AuctionCancelRequest {
  requestId: string;
  listingId: string;
}

export interface AuctionCancelPlan extends AuctionCancelRequest {
  actorId: string;
  expectedRevision: number;
}

function readProof(
  raw: string | undefined, ownerId: string, fields: readonly string[],
): { ok: true; value: Record<string, unknown> } | AuctionPurchaseRefusal {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return refuse('INVALID_REQUEST', '购买凭据缺失或过长，请刷新后重试。');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return refuse('INVALID_REQUEST', '购买凭据格式错误，请刷新后重试。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return refuse('INVALID_REQUEST', '购买凭据格式错误，请刷新后重试。');
  const v = value as Record<string, unknown>;
  const want = ['owner', ...fields].sort().join(',');
  if (Object.keys(v).sort().join(',') !== want) return refuse('INVALID_REQUEST', '购买凭据字段不完整或有未知字段，请刷新后重试。');
  if (v.owner !== ownerId) return refuse('INVALID_REQUEST', '只能替自己购买。');
  return { ok: true, value: v };
}

/** 解析 `auction_buy` 凭据：字段闭集，owner 必须是本人。 */
export function parseAuctionBuyProof(raw: string | undefined, ownerId: string): { ok: true; request: AuctionBuyRequest; expectedRevision: number } | AuctionPurchaseRefusal {
  const read = readProof(raw, ownerId, ['requestId', 'listingId', 'count', 'expectedRevision']);
  if (!read.ok) return read;
  const v = read.value;
  if (!isValidId(v['requestId']) || !isValidId(v['listingId'])) return refuse('INVALID_REQUEST', '购买凭据编号无效，请刷新后重试。');
  if (!isRevision(v['expectedRevision'])) return refuse('INVALID_REVISION', '挂单版本无效，请刷新后重试。');
  if (!isValidCount(v['count']) || (v['count'] as number) > AUCTION_LIMITS.maxCountPerListing) {
    return refuse('INVALID_QUANTITY', '购买数量必须是正整数。');
  }
  return {
    ok: true,
    expectedRevision: v['expectedRevision'],
    request: { requestId: v['requestId'], listingId: v['listingId'], count: v['count'] } as AuctionBuyRequest,
  };
}

export function planAuctionPurchase(p: { id: string }, raw: string | undefined): { ok: true; plan: AuctionPurchasePlan } | AuctionPurchaseRefusal {
  const parsed = parseAuctionBuyProof(raw, p.id);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    plan: {
      actorId: p.id, requestId: parsed.request.requestId, listingId: parsed.request.listingId,
      count: parsed.request.count, expectedRevision: parsed.expectedRevision,
    },
  };
}

/** 解析 `auction_cancel` 凭据：只允许本人撤销自己的挂单（归属由持久层复核）。 */
export function parseAuctionCancelProof(raw: string | undefined, ownerId: string): { ok: true; request: AuctionCancelRequest; expectedRevision: number } | AuctionPurchaseRefusal {
  const read = readProof(raw, ownerId, ['requestId', 'listingId', 'expectedRevision']);
  if (!read.ok) return read;
  const v = read.value;
  if (!isValidId(v['requestId']) || !isValidId(v['listingId'])) return refuse('INVALID_REQUEST', '撤销凭据编号无效，请刷新后重试。');
  if (!isRevision(v['expectedRevision'])) return refuse('INVALID_REVISION', '挂单版本无效，请刷新后重试。');
  return {
    ok: true,
    expectedRevision: v['expectedRevision'],
    request: { requestId: v['requestId'], listingId: v['listingId'] } as AuctionCancelRequest,
  };
}

export function planAuctionCancel(p: { id: string }, raw: string | undefined): { ok: true; plan: AuctionCancelPlan } | AuctionPurchaseRefusal {
  const parsed = parseAuctionCancelProof(raw, p.id);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    plan: {
      actorId: p.id, requestId: parsed.request.requestId,
      listingId: parsed.request.listingId, expectedRevision: parsed.expectedRevision,
    },
  };
}

export interface AuctionPurchaseQuote {
  gross: number;
  tax: number;
  sellerCredit: number;
}

/**
 * 确认购买弹窗用的数字（并顺手拦掉已经看得出来必然失败的请求）。
 * **不扣款、不写库**；与成交回执逐字段对账由测试保证。
 */
export function quoteAuctionPurchase(
  listing: AuctionListing, buyerId: string, count: number, nowUtc: number,
): { ok: true; quote: AuctionPurchaseQuote } | AuctionPurchaseRefusal {
  if (listing.status !== 'active') return refuse('LISTING_CLOSED', '这个挂单已经结束。');
  if (isExpiredAt(listing.expiresAtUtc, nowUtc)) return refuse('LISTING_EXPIRED', '这个挂单已到期。');
  if (buyerId === listing.sellerId) return refuse('SELF_PURCHASE', '不能购买自己寄售的物品。');
  if (!isValidCount(count) || count > listing.remaining) {
    return refuse('INVALID_QUANTITY', '挂单只剩 ' + listing.remaining + ' 件，不能多买。');
  }
  const gross = safeAmount(listing.unitPrice, count);
  if (gross === null) return refuse('OVERFLOW', '金额超出可结算范围，请减少购买数量。');
  const tax = saleTax(gross, AUCTION_FEE_POLICY);
  return { ok: true, quote: { gross, tax, sellerCredit: gross - tax } };
}
