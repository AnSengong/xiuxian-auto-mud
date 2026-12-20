/**
 * AUC-01-B · 拍卖运行时：把 Gateway 的冻结计划送进持久事务。
 *
 * 分工：
 * - `domain/actions.ts` 只产出 `auctionListingPlan / auctionPurchasePlan / auctionCancelPlan`（无 IO）；
 * - 本文件是**唯一**把计划接到 `auction-repo` 的地方：一次动作 = 一个 `BEGIN IMMEDIATE` 事务，
 *   双方钱包 / 物品 / 挂单 / 托管 / 回执 / 事件一起提交（详细边界见 AUC-TX-02 报告）；
 * - 功能开关 `LGE_AUCTION` 默认 **false**：未开启时一律拒绝且零写入。
 *
 * ⚠️ 本文件**不**改 `runAction`（不在本叶 allowlist）。Owner 接线时只需在 runAction 里
 * 对本文件返回的 `AuctionRuntimeOutcome` 做一次分支；本叶已用定向测试覆盖这条 API。
 */
import type { Action, GameState, Player } from '../domain/types.ts';
import type { AuctionReceipt, AuctionResult } from '../domain/auction/contracts.ts';
import { auctionBuyPlan, auctionCancelPlan, auctionListPlan } from '../domain/actions/auction.ts';
import { loadWorld } from '../db/repositories/world-repo.ts';
import {
  buyAuctionListing, cancelAuctionListing, listAuctionItem,
  openAuctionBid as openAuctionBidRow, placeAuctionBid as placeAuctionBidRow,
  settleAuctionBid as settleAuctionBidRow, auctionBidEscrowOf, listActiveAuctionBids, npcCommitmentNameOf,
  auctionNpcBiddersForView,
} from '../db/repositories/auction-repo.ts';
import { nextBidFloor } from '../domain/data/auction-policy.ts';
import { auctionAccessOf } from '../domain/auction/access.ts';
import type {
  BidRepositoryOutcome, BidStoredReceipt, OpenBidAuctionInput, PlaceBidInput,
} from '../db/repositories/auction-repo.ts';
import { LGE_AUCTION_BID_ENABLED, LGE_AUCTION_ENABLED, LGE_AUCTION_NPC_BID_ENABLED } from '../shared/config.ts';

let override: boolean | null = null;

/** 测试/宿主显式开关；`null` = 回到部署配置口径。 */
export function configureAuction(enabled: boolean | null): void { override = enabled; }

/** 生产默认关闭；只有显式 `LGE_AUCTION=1` 才算开。 */
export function auctionEnabled(): boolean {
  return override ?? LGE_AUCTION_ENABLED;
}

export interface AuctionRuntimeOutcome {
  ok: boolean;
  /** 失败码（与领域闭集同源）；成功时省略。 */
  code?: string;
  message?: string;
  receipt?: AuctionReceipt;
  /** true = 同 requestId 的重复发包，回放原回执，未再次结算。 */
  replay?: boolean;
}

const disabled = (): AuctionRuntimeOutcome => ({
  ok: false, code: 'AUCTION_DISABLED', message: '坊市寄售尚未开放。',
});

function mapResult(result: AuctionResult): AuctionRuntimeOutcome {
  return result.ok
    ? { ok: true, receipt: result.receipt, replay: result.replay }
    : { ok: false, code: result.code, message: result.message };
}

/**
 * 执行一次拍卖动作（上架 / 购买 / 撤销）。
 *
 * `nowUtc` 由宿主注入（真实 UTC 毫秒）；默认 `Date.now()` 只方便本地与测试，
 * 生产路径应显式传入，避免与世界 tick 混淆。
 */
export function runAuctionAction(p: Player, action: Action, nowUtc = Date.now()): AuctionRuntimeOutcome {
  if (!auctionEnabled()) return disabled();
  const world = loadWorld();
  if (!world) return { ok: false, code: 'WORLD_MISSING', message: '世界尚未载入，请稍后重试。' };
  const state: GameState = { player: p, world, now: nowUtc };

  if (action.type === 'auction_list') {
    const planned = auctionListPlan(state, action, nowUtc);
    if (!planned.ok) return { ok: false, code: planned.code, message: planned.message };
    const plan = planned.plan;
    return mapResult(listAuctionItem(world, {
      actorId: plan.owner, requestId: plan.requestId, expectedRevision: plan.expectedRevision,
      listingId: plan.listingId, itemKey: plan.itemKey, count: plan.count,
      unitPrice: plan.unitPrice, currency: plan.currency, expiresAtUtc: plan.expiresAtUtc,
    }, nowUtc));
  }

  if (action.type === 'auction_buy') {
    const planned = auctionBuyPlan(state, action);
    if (!planned.ok) return { ok: false, code: planned.code, message: planned.message };
    const plan = planned.plan;
    return mapResult(buyAuctionListing(world, {
      actorId: plan.actorId, requestId: plan.requestId, expectedRevision: plan.expectedRevision,
      listingId: plan.listingId, count: plan.count,
    }, nowUtc));
  }

  if (action.type === 'auction_cancel') {
    const planned = auctionCancelPlan(state, action);
    if (!planned.ok) return { ok: false, code: planned.code, message: planned.message };
    const plan = planned.plan;
    return mapResult(cancelAuctionListing(world, {
      actorId: plan.actorId, requestId: plan.requestId, expectedRevision: plan.expectedRevision,
      listingId: plan.listingId,
    }, nowUtc));
  }

  return { ok: false, code: 'INVALID_REQUEST', message: '未知的拍卖操作。' };
}

/* ================= ★ AUC-02-B：竞价运行时（默认双重关闭） ================= */

let bidOverride: boolean | null = null;

/** 测试/宿主显式开关；`null` = 回到部署配置口径。 */
export function configureAuctionBid(enabled: boolean | null): void { bidOverride = enabled; }

/** 竞价必须同时满足总开关与竞价独立开关（`LGE_AUCTION_BID`）。 */
export function auctionBidEnabled(): boolean {
  const bidFlag = bidOverride ?? LGE_AUCTION_BID_ENABLED;
  return bidFlag && auctionEnabled();
}

let npcBidOverride: boolean | null = null;

/** 测试/宿主显式开关；`null` = 回到部署配置口径。 */
export function configureAuctionNpcBid(enabled: boolean | null): void { npcBidOverride = enabled; }

/**
 * ★ D-323：NPC 竞价必须同时满足总开关、竞价开关与 NPC 竞价开关。
 * AI 关闭时仍可出价（确定性最小合法加价），所以这里**不看 AI 开关**。
 */
export function auctionNpcBidEnabled(): boolean {
  const flag = npcBidOverride ?? LGE_AUCTION_NPC_BID_ENABLED;
  return flag && auctionBidEnabled();
}

export type BidRuntimeOutcome =
  | { ok: true; receipt: BidStoredReceipt; replay: boolean; npcVoice?: import('../db/repositories/auction-repo.ts').NpcVoiceMeta }
  | { ok: false; code: string; message: string };

const bidDisabled = (): BidRuntimeOutcome => ({
  ok: false, code: 'BID_DISABLED', message: '竞价尚未开放。',
});

function mapBid(result: BidRepositoryOutcome): BidRuntimeOutcome {
  return result.ok
    ? { ok: true, receipt: result.receipt, replay: result.replay, ...(result.npcVoice ? { npcVoice: result.npcVoice } : {}) }
    : { ok: false, code: result.code, message: result.message };
}

/** 开拍：物品进托管、扣挂单费；`input.actorId` 由会话注入，不接受客户端自称。 */
export function openAuctionBidding(
  p: Player,
  input: Omit<OpenBidAuctionInput, 'actorId'>,
  nowUtc = Date.now(),
): BidRuntimeOutcome {
  if (!auctionBidEnabled()) return bidDisabled();
  const world = loadWorld();
  if (!world) return { ok: false, code: 'WORLD_MISSING', message: '世界尚未载入，请稍后重试。' };
  return mapBid(openAuctionBidRow(world, { ...input, actorId: p.id }, nowUtc));
}

/** 出价：同事务锁定新最高价、退回上一位；同人只补差额。 */
export function placeAuctionBid(
  p: Player,
  input: Omit<PlaceBidInput, 'actorId'>,
  nowUtc = Date.now(),
): BidRuntimeOutcome {
  if (!auctionBidEnabled()) return bidDisabled();
  const world = loadWorld();
  if (!world) return { ok: false, code: 'WORLD_MISSING', message: '世界尚未载入，请稍后重试。' };
  return mapBid(placeAuctionBidRow(world, { ...input, actorId: p.id }, nowUtc));
}

/** 封盘结算：成交或流拍；未封盘/已结束一律拒绝。 */
export function settleAuctionBidding(listingId: string, nowUtc = Date.now()): BidRuntimeOutcome {
  if (!auctionBidEnabled()) return bidDisabled();
  const world = loadWorld();
  if (!world) return { ok: false, code: 'WORLD_MISSING', message: '世界尚未载入，请稍后重试。' };
  return mapBid(settleAuctionBidRow(world, listingId, nowUtc));
}

/* ---------------- 竞价展示视图（公开 / 本人，禁止泄漏身份与钱包） ---------------- */

import type { AuctionBidCardView, AuctionBidView } from '../shared/auction-view.ts';
export type { AuctionBidCardView, AuctionBidView } from '../shared/auction-view.ts';

/** 只给 active 的竞价；卖家/买家身份、别人的钱包一律不出现。 */
export function auctionBidViewFor(p: Player, nowUtc = Date.now()): AuctionBidView {
  const enabled = auctionBidEnabled();
  if (!enabled) {
    return {
      enabled: false, notice: '竞价尚未开放。', canTrade: false, blockedReason: '竞价尚未开放。',
      listings: [], own: [],
    };
  }
  const active = listActiveAuctionBids(nowUtc);
  const card = (listing: typeof active[number]): AuctionBidCardView => {
    const held = auctionBidEscrowOf(listing.id);
    const iAmHighest = listing.highestBidderId === p.id;
    const npcName = npcCommitmentNameOf(listing.id);
    return {
      id: listing.id, itemKey: listing.itemKey, count: listing.count, currency: listing.currency,
      startPrice: listing.startPrice, highestBid: listing.highestBid,
      minNextBid: nextBidFloor(listing.startPrice, listing.highestBid),
      iAmHighest,
      highestBidderLabel: listing.highestBid === null ? null : (iAmHighest ? '你' : (npcName ?? '其他买家')),
      bidders: auctionNpcBiddersForView(listing.id),
      myHeld: iAmHighest && held ? held.amount : 0,
      isMine: listing.sellerId === p.id,
      endsAtUtc: listing.endsAtUtc, revision: listing.revision, extensions: listing.extensions,
      status: 'active',
    };
  };
  const listings = active.map(card);
  const access = auctionAccessOf(p.loc);
  return {
    enabled: true,
    notice: '竞价：价高者得；被超价会全额退回，末秒出价会顺延。',
    canTrade: access.canTrade,
    blockedReason: access.blockedReason,
    listings,
    own: listings.filter(item => item.isMine),
  };
}
