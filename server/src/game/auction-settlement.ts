/**
 * AUC-01-C · 到期结算（UTC 持久时钟，与 world tick / 空服冻结解耦）。
 *
 * 三条纪律：
 * 1. **有界**：一次只处理至多 `AUCTION_EXPIRY_BATCH` 条，剩下的下一拍继续；
 *    进程重启时先扫一批，跨期限的挂单不会因为"没人上线"而永久卡住。
 * 2. **不抛给世界钟**：拍卖结算失败只记日志，绝不让世界演化/玩家动作跟着挂掉。
 * 3. **只退一次**：真正的幂等与 CAS 在 `auction-repo.expireDueAuctions()` 的事务里
 *    （状态 + 托管 + 回执同事务）；本文件只是"什么时候扫、扫多少"。
 */
import type { WorldState } from '../domain/types.ts';
import {
  auctionNpcBudgetOf, buyAuctionListingForNpc, expireDueAuctions, listActiveAuctions,
  countDueAuctionBids, listDueAuctionBidIds, settleAuctionBid,
  listActiveAuctionBids, placeNpcBid,
} from '../db/repositories/auction-repo.ts';
import { auctionBidEnabled } from './auction-runtime.ts';
import { AUCTION_NPC_RULES, auctionNpcBudgetDay, decideAuctionNpcPurchase } from '../domain/auction/npc-shoppers.ts';
import { auctionEnabled, auctionNpcBidEnabled } from './auction-runtime.ts';
import { isAiEnabled } from './ai-gateway.ts';
import { runNpcAuctionBiddersAi } from './auction-bid-ai.ts';
import { AUCTION_NPC_BID_RULES } from '../domain/auction/npc-bidders.ts';
import { polishAuctionVoice } from './auction-voice-runner.ts';
import { saveWorldDelta } from '../db/repositories/world-repo.ts';
import { runLivingNpcAuctionWinHooks } from './living-npc/index.ts';

/** 每拍最多结算多少条：小到不会卡住世界钟，大到空服回来能迅速清完。 */
export const AUCTION_EXPIRY_BATCH = 50;

export interface AuctionSweepResult {
  expired: string[];
  /** 被规则拒绝/异常跳过的条数（正常应为 0）。 */
  failed: number;
  /** 本批之后仍未处理的到期数（0 = 已清空）。 */
  remaining: number;
}

const idle: AuctionSweepResult = { expired: [], failed: 0, remaining: 0 };

/**
 * 扫一批到期的挂单。
 *
 * - 功能关闭 ⇒ 什么都不做（零查询、零写入）；
 * - 数据库/事务异常 ⇒ 记日志并返回空结果，**不向上抛**（下一拍重试）。
 */
export function sweepExpiredAuctions(
  w: WorldState, nowUtc: number = Date.now(), limit: number = AUCTION_EXPIRY_BATCH,
): AuctionSweepResult {
  if (!auctionEnabled()) return idle;
  try {
    const report = expireDueAuctions(w, nowUtc, limit);
    return {
      expired: report.expired,
      failed: report.results.filter(result => !result.ok).length,
      remaining: report.remaining,
    };
  } catch (error) {
    console.error('[auction] expiry sweep failed: ' + (error instanceof Error ? error.message : String(error)));
    return idle;
  }
}

export interface NpcShopperReport {
  purchased: string[];
  /** 看上了但嫌贵/预算不够的件数（只放话，不成交）。 */
  passed: number;
}

/**
 * 坊市 NPC 抢购（每拍有界）。
 *
 * - 规则先决定「谁、买哪件、花多少」；这里只把决定送进事务；
 * - 与玩家购买共用同一张挂单/托管/回执与 CAS：先提交者赢，绝不双卖；
 * - 预算按 UTC 日、每位 NPC 各自记账；超限只放话不掏钱；
 * - 任何异常只记日志，不让世界钟或玩家动作受影响。
 */
/** 把 NPC 竞价台词元数据交给润色 runner（失败静默、不重试）。 */
export function polishNpcVoice(
  w: WorldState,
  meta: { eventId: number; npcKey: string; npcName: string; scene: 'bid_outbid' | 'bid_lose' | 'bid_win'; template: string; itemKey: string; count: number; price: number },
): void {
  void polishAuctionVoice(w, {
    eventId: meta.eventId, npcId: meta.npcKey, npcName: meta.npcName,
    tier: meta.npcKey.startsWith('named:') ? 2 : 1, scene: meta.scene,
    template: meta.template, itemKey: meta.itemKey, count: meta.count, price: meta.price, loc: 'yj_jie',
  });
}

export interface NpcBidSweepReport {
  /** 本拍真正加价的挂单。 */
  bids: string[];
  /** 看了但没加价（冷却 / 上限 / 预算 / pass）的件数。 */
  skipped: number;
}

/**
 * ★ D-323：坊市 NPC 竞价（每拍有界）。
 *
 * - AI_OFF 也照常工作（确定性最小合法加价）；
 * - 与玩家出价、封盘结算共用同一把 `BEGIN IMMEDIATE`；
 * - 任何异常只记日志，不影响世界钟或玩家动作。
 */
let aiBidSweepInFlight = false;

export function runNpcAuctionBidders(w: WorldState, nowUtc: number = Date.now()): NpcBidSweepReport {
  if (!auctionNpcBidEnabled()) return { bids: [], skipped: 0 };
  /* AI 开启：决策必须发生在事务外，异步跑；同一时刻只允许一批，避免叠拍。 */
  if (isAiEnabled()) {
    if (!aiBidSweepInFlight) {
      aiBidSweepInFlight = true;
      void runNpcAuctionBiddersAi(w, nowUtc).finally(() => { aiBidSweepInFlight = false; });
    }
    return { bids: [], skipped: 0 };
  }
  try {
    const listings = listActiveAuctionBids(nowUtc).slice(0, AUCTION_NPC_BID_RULES.scanPerTick);
    const bids: string[] = [];
    let skipped = 0;
    for (const listing of listings) {
      if (bids.length >= AUCTION_NPC_BID_RULES.npcBidsPerTick) break;
      const report = placeNpcBid(w, listing.id, nowUtc);
      if (report.ok) {
        bids.push(listing.id);
        if (report.eventId && report.template) {
          void polishAuctionVoice(w, {
            eventId: report.eventId, npcId: report.npcKey!, npcName: report.displayName!,
            tier: report.npcKey!.startsWith('named:') ? 2 : 1, scene: 'bid_raise',
            template: report.template, itemKey: listing.itemKey, count: listing.count,
            price: report.amount ?? 0, loc: 'yj_jie',
          });
        }
        if (report.sideVoice) polishNpcVoice(w, report.sideVoice);
      } else skipped++;
    }
    return { bids, skipped };
  } catch (error) {
    console.error('[auction] npc bidder failed: ' + (error instanceof Error ? error.message : String(error)));
    return { bids: [], skipped: 0 };
  }
}

export function runNpcAuctionShoppers(
  w: WorldState, nowUtc: number = Date.now(),
): NpcShopperReport {
  if (!auctionEnabled()) return { purchased: [], passed: 0 };
  try {
    const listings = listActiveAuctions(nowUtc).slice(0, AUCTION_NPC_RULES.maxScanPerTick);
    const purchased: string[] = [];
    let passed = 0;
    for (const listing of listings) {
      if (purchased.length >= AUCTION_NPC_RULES.maxPerTick) break;
      const decision = decideAuctionNpcPurchase(w, listing, nowUtc, npcId =>
        auctionNpcBudgetOf(npcId, auctionNpcBudgetDay(nowUtc)));
      if (!decision) continue;
      if (decision.kind === 'pass') { passed++; continue; }
      const report = buyAuctionListingForNpc(w, {
        listingId: listing.id, npcId: decision.npc.id, npcName: decision.npc.name,
        text: decision.text, nowUtc,
      });
      if (report.ok) {
        purchased.push(listing.id);
        runLivingNpcAuctionWinHooks({
          world: w,
          npcId: decision.npc.id,
          itemName: listing.itemKey,
          price: listing.unitPrice
        });
        saveWorldDelta(w);
        /* 交易已提交：台词润色是**事后展示层**，fire-and-forget，失败保留模板。 */
        const sceneEventId = report.eventIds?.[1];
        if (sceneEventId) {
          void polishAuctionVoice(w, {
            eventId: sceneEventId, npcId: decision.npc.id, npcName: decision.npc.name,
            tier: decision.npc.tier, scene: decision.kind, template: decision.text,
            itemKey: listing.itemKey, count: listing.remaining, price: listing.unitPrice, loc: 'yj_jie',
          });
        }
      }
    }
    return { purchased, passed };
  } catch (error) {
    console.error('[auction] npc shopper failed: ' + (error instanceof Error ? error.message : String(error)));
    return { purchased: [], passed: 0 };
  }
}

/* ================= ★ AUC-02-D：到期竞价结算（有界、只结算一次、与出价互斥） ================= */

export const BID_SETTLE_BATCH = 50;

export interface BidSweepResult {
  settled: string[];
  /** 规则拒绝或异常跳过（正常应为 0；已结算的重复项不算失败）。 */
  failed: number;
  /** 本批之后仍未结算的到期数。 */
  remaining: number;
}

/**
 * 扫一批到期竞价：逐条 `settleAuctionBid()`（各自事务），成交或流拍一次结清。
 *
 * - 功能关闭 ⇒ 零查询零写入；
 * - 有界：一次至多 `limit` 条，剩下的下一拍继续；
 * - 与出价互斥：出价事务检查 `now < ends_at`，结算检查 `now >= ends_at`，同一行只能一方赢；
 * - 崩溃安全：结算状态 + 回执 + 钱物同事务；重启后再扫只会命中 `BID_ALREADY_SETTLED`，不重复付款。
 */
export function sweepDueAuctionBids(
  w: WorldState, nowUtc: number = Date.now(), limit: number = BID_SETTLE_BATCH,
): BidSweepResult {
  if (!auctionBidEnabled()) return { settled: [], failed: 0, remaining: 0 };
  try {
    const ids = listDueAuctionBidIds(nowUtc, limit);
    const settled: string[] = [];
    let failed = 0;
    for (const id of ids) {
      try {
        const result = settleAuctionBid(w, id, nowUtc);
        if (result.ok) {
          settled.push(id);
          if (result.npcVoice) polishNpcVoice(w, result.npcVoice);
        } else if (result.code !== 'BID_ALREADY_SETTLED') failed++;
      } catch (error) {
        failed++;
        console.error('[auction] bid settle failed ' + id + ': '
          + (error instanceof Error ? error.message : String(error)));
      }
    }
    return { settled, failed, remaining: countDueAuctionBids(nowUtc) };
  } catch (error) {
    console.error('[auction] bid sweep failed: ' + (error instanceof Error ? error.message : String(error)));
    return { settled: [], failed: 0, remaining: 0 };
  }
}
