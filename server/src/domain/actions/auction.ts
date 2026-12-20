/**
 * AUC-01-A · 上架动作的纯规划入口（不注册 handler，不碰数据库）。
 *
 * 分工（见 WORK-ITEMS）：
 * - 本叶（AUC-01-A）只把 `auction_list` 的客户端凭据翻译成一份**已冻结的上架计划**；
 * - 真正的 `performAction` 分支、`registerAction`、事务与持久化接线属于 AUC-01-B
 *   （`domain/actions.ts` + `game/auction-runtime.ts`）。
 *
 * 因此本文件刻意**不 import `action-kernel.ts`**：提前注册一个没有运行时的动作，
 * 只会让 `/action` 收到一条"看起来成功、实际什么都没发生"的回执。
 */
import type { GameState } from '../types.ts';
import type { AuctionListPlanResult } from '../auction/listings.ts';
import { parseAuctionListProof, planAuctionListing } from '../auction/listings.ts';
import type { AuctionCancelPlan, AuctionPurchasePlan, AuctionPurchaseRefusal } from '../auction/purchase.ts';
import { planAuctionCancel, planAuctionPurchase } from '../auction/purchase.ts';
import { BID_POLICY } from '../data/auction-policy.ts';
import { isRevision, isValidCount, isValidCurrency, isValidId, isValidItemKey } from '../auction/contracts.ts';

/** 拍卖动作的结构形状（`text` = 凭据 JSON）。 */
export interface AuctionActionShape {
  type: string;
  text?: string;
}

/**
 * 把 `auction_list` 动作翻译成上架计划。
 * 时间一律由调用方注入（`state.now`），本函数不读时钟。
 */
export function auctionListPlan(state: GameState, action: AuctionActionShape, nowUtc: number): AuctionListPlanResult {
  if (action.type !== 'auction_list') {
    return { ok: false, code: 'INVALID_REQUEST', message: '这不是上架请求。' };
  }
  const parsed = parseAuctionListProof(action.text, state.player.id);
  if (!parsed.ok) return parsed;
  return planAuctionListing(state.player, parsed.request, nowUtc);
}

/**
 * 购买：只冻结执行者/数量/版本；**价格与归属由持久层从挂单行重新读取**。
 * 这里不预扣钱、不判余额 —— 那是事务里的事（客户端数字不可信）。
 */
export function auctionBuyPlan(state: GameState, action: AuctionActionShape): { ok: true; plan: AuctionPurchasePlan } | AuctionPurchaseRefusal {
  if (action.type !== 'auction_buy') {
    return { ok: false, code: 'INVALID_REQUEST', message: '这不是购买请求。' };
  }
  return planAuctionPurchase(state.player, action.text);
}

/** 撤销：同上，只冻结凭据；归属（是不是寄售人）由事务复核。 */
export function auctionCancelPlan(state: GameState, action: AuctionActionShape): { ok: true; plan: AuctionCancelPlan } | AuctionPurchaseRefusal {
  if (action.type !== 'auction_cancel') {
    return { ok: false, code: 'INVALID_REQUEST', message: '这不是撤销请求。' };
  }
  return planAuctionCancel(state.player, action.text);
}

/* ================= ★ AUC-02-C：竞价 Gateway 规划（只冻结，不落库） ================= */

export interface AuctionBidOpenPlan {
  actorId: string;
  requestId: string;
  /** 开拍没有既有版本；显式写 0，和一口价上架同一口径。 */
  expectedRevision: 0;
  listingId: string;
  itemKey: string;
  count: number;
  startPrice: number;
  currency: 'low' | 'mid' | 'high';
  durationMs: number;
}

export interface AuctionBidPlacePlan {
  actorId: string;
  requestId: string;
  listingId: string;
  amount: number;
  expectedRevision: number;
}

export type AuctionBidPlanRefusalCode =
  | 'INVALID_REQUEST' | 'NOT_OWNER' | 'INVALID_ITEM' | 'INVALID_QUANTITY'
  | 'INVALID_PRICE' | 'INVALID_CURRENCY' | 'INVALID_WINDOW' | 'INVALID_REVISION'
  | 'BID_INVALID_AMOUNT';

export interface AuctionBidPlanRefusal {
  ok: false;
  code: AuctionBidPlanRefusalCode;
  message: string;
}

const bidRefuse = (code: AuctionBidPlanRefusalCode, message: string): AuctionBidPlanRefusal => ({ ok: false, code, message });

function readBidProof(raw: string | undefined, ownerId: string, fields: readonly string[]): { ok: true; value: Record<string, unknown> } | AuctionBidPlanRefusal {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) {
    return bidRefuse('INVALID_REQUEST', '竞价凭据缺失或过长，请刷新后重试。');
  }
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return bidRefuse('INVALID_REQUEST', '竞价凭据格式错误，请刷新后重试。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return bidRefuse('INVALID_REQUEST', '竞价凭据格式错误，请刷新后重试。');
  }
  const v = value as Record<string, unknown>;
  if (Object.keys(v).sort().join(',') !== ['owner', ...fields].sort().join(',')) {
    return bidRefuse('INVALID_REQUEST', '竞价凭据字段不完整或有未知字段，请刷新后重试。');
  }
  if (v['owner'] !== ownerId) return bidRefuse('NOT_OWNER', '只能替自己出价。');
  return { ok: true, value: v };
}

/** 开拍：冻结序号/物品/起拍价/时长；挂单费与物品托管由事务复核。 */
export function auctionBidOpenPlan(state: GameState, action: AuctionActionShape): { ok: true; plan: AuctionBidOpenPlan } | AuctionBidPlanRefusal {
  if (action.type !== 'auction_bid_open') return bidRefuse('INVALID_REQUEST', '这不是竞价开拍请求。');
  const read = readBidProof(action.text, state.player.id, ['requestId', 'listingId', 'itemKey', 'count', 'startPrice', 'currency', 'durationMs']);
  if (!read.ok) return read;
  const v = read.value;
  if (!isValidId(v['requestId']) || !isValidId(v['listingId'])) return bidRefuse('INVALID_REQUEST', '竞价凭据编号无效，请刷新后重试。');
  if (!isValidItemKey(v['itemKey'])) return bidRefuse('INVALID_ITEM', '物品标识无效，请刷新后重试。');
  if (!isValidCount(v['count']) || (v['count'] as number) > 999) return bidRefuse('INVALID_QUANTITY', '数量必须是正整数。');
  if (!isValidCount(v['startPrice']) || (v['startPrice'] as number) > 1_000_000_000) {
    return bidRefuse('INVALID_PRICE', '起拍价必须是正整数。');
  }
  if (!isValidCurrency(v['currency'])) return bidRefuse('INVALID_CURRENCY', '只能使用下品、中品或上品灵石。');
  if (!Number.isSafeInteger(v['durationMs'])
    || (v['durationMs'] as number) < BID_POLICY.minDurationMs
    || (v['durationMs'] as number) > BID_POLICY.maxDurationMs) {
    return bidRefuse('INVALID_WINDOW', '竞价时长必须在 1 分钟至 7 天之间。');
  }
  return {
    ok: true,
    plan: {
      actorId: state.player.id, requestId: v['requestId'] as string, expectedRevision: 0,
      listingId: v['listingId'] as string,
      itemKey: v['itemKey'] as string, count: v['count'] as number, startPrice: v['startPrice'] as number,
      currency: v['currency'] as 'low' | 'mid' | 'high', durationMs: v['durationMs'] as number,
    },
  };
}

/** 出价：只冻结价格与 revision；最低加价/余额/自买/封盘由持久事务判定。 */
export function auctionBidPlacePlan(state: GameState, action: AuctionActionShape): { ok: true; plan: AuctionBidPlacePlan } | AuctionBidPlanRefusal {
  if (action.type !== 'auction_bid') return bidRefuse('INVALID_REQUEST', '这不是出价请求。');
  const read = readBidProof(action.text, state.player.id, ['requestId', 'listingId', 'amount', 'expectedRevision']);
  if (!read.ok) return read;
  const v = read.value;
  if (!isValidId(v['requestId']) || !isValidId(v['listingId'])) return bidRefuse('INVALID_REQUEST', '竞价凭据编号无效，请刷新后重试。');
  if (!isRevision(v['expectedRevision'])) return bidRefuse('INVALID_REVISION', '挂单版本无效，请刷新后重试。');
  if (!isValidCount(v['amount']) || (v['amount'] as number) > 1_000_000_000) {
    return bidRefuse('BID_INVALID_AMOUNT', '出价必须是正整数。');
  }
  return {
    ok: true,
    plan: {
      actorId: state.player.id, requestId: v['requestId'] as string, listingId: v['listingId'] as string,
      amount: v['amount'] as number, expectedRevision: v['expectedRevision'] as number,
    },
  };
}
