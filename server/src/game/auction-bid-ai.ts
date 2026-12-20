/**
 * D-323 · 竞价 AI 决策（P2）。
 *
 * 铁律：**金额与成交由规则决定**。这里只做三件事：
 *   1. 把规则算好的 `options` 交给模型，要求它只返回一个下标；
 *   2. 校验下标必须落在 `options` 内，越界/超时/异常 ⇒ `null`（pass）；
 *   3. 记预算与次数：每 NPC 24/日、全服 500/日（网关）、每分钟 6 次。
 *
 * 真实网关调用失败时**不重试**；失败也占用一次决策次数（防重试风暴），但不产生 token 费用。
 */
import type { AuctionBidDecisionView } from '../domain/ai-view.ts';
import { auctionNpcBudgetDay } from '../domain/auction/npc-shoppers.ts';
import {
  npcDecisionCountOnDay, placeNpcBid, previewNpcBid, type NpcBidPreview, type NpcBidReport,
} from '../db/repositories/auction-repo.ts';
import { isAiEnabled, requestAi, takeStructured } from './ai-gateway.ts';
import type { AiResult } from './ai-gateway.ts';
import { auctionNpcBidEnabled } from './auction-runtime.ts';
import { listActiveAuctionBids } from '../db/repositories/auction-repo.ts';
import type { WorldState } from '../domain/types.ts';
import { polishAuctionVoice } from './auction-voice-runner.ts';

export const AUCTION_BID_AI_LIMITS = Object.freeze({
  /** 每 NPC 每 UTC 日的决策次数（含 pass）。 */
  perNpcPerDay: 24,
  /** 每分钟最多 6 次（进程内滑窗；多进程部署时由网关/运维侧再兜一层）。 */
  perMinute: 6,
});

export interface AuctionBidDecision {
  /** null = pass / 失败 / 越界。 */
  choice: number | null;
  source: 'ai' | 'fallback';
}

/** 可注入的决策器：生产默认走 `requestAi`，测试可换成桩。 */
export type AuctionBidDecider = (view: AuctionBidDecisionView, preview: NpcBidPreview) => Promise<number | null>;

let decider: AuctionBidDecider | null = null;
let aiOverride: boolean | null = null;

/** 测试/宿主显式替换；`null` = 回到真实网关。 */
export function setAuctionBidDecider(fn: AuctionBidDecider | null): void { decider = fn; }

/** 测试/宿主显式开关；`null` = 回到 `isAiEnabled()`。 */
export function configureAuctionBidAi(enabled: boolean | null): void { aiOverride = enabled; }

function aiReady(): boolean {
  return aiOverride ?? isAiEnabled();
}

const recentCalls: number[] = [];

function minuteBudgetLeft(nowUtc: number): boolean {
  while (recentCalls.length && nowUtc - recentCalls[0]! > 60_000) recentCalls.shift();
  return recentCalls.length < AUCTION_BID_AI_LIMITS.perMinute;
}

function markCall(nowUtc: number): void {
  recentCalls.push(nowUtc);
}

/** 测试用：清空分钟滑窗。 */
export function resetAuctionBidAiBudget(): void { recentCalls.length = 0; }

/** 真实网关默认实现（测试不会走到）。 */
async function requestFromGateway(view: AuctionBidDecisionView): Promise<number | null> {
  const result: AiResult = await requestAi({
    kind: 'auction_bid_decision',
    view,
    accounting: { scope: 'shared', npcId: view.npc.id, instanceId: view.kind + ':' + view.npc.id },
    budget: { maxModelCalls: 1, maxRetries: 0, timeoutMs: 2_500, profile: 'light', reasoning: 'off', maxOutputTokens: 500 },
  });
  if (!result.ok) return null;
  return takeStructured<number | null>(result, raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if(Object.keys(raw).length!==1||!Object.hasOwn(raw,'choice'))return null;
    const choice = (raw as Record<string, unknown>)['choice'];
    if (!Number.isInteger(choice)) return null;
    return choice as number;
  });
}

/**
 * 请求一次竞价决策。
 *
 * - AI 关闭 / 预算耗尽 / 网关失败 ⇒ `{choice:null,source:'fallback'}`（pass）；
 * - 返回下标不在 `options` 内 ⇒ 同样 pass（绝不把模型输出当金额）。
 */
export async function requestNpcBidChoice(
  preview: NpcBidPreview, nowUtc: number = Date.now(),
): Promise<AuctionBidDecision> {
  if (!aiReady()) return { choice: null, source: 'fallback' };
  const day = auctionNpcBudgetDay(nowUtc);
  if (npcDecisionCountOnDay(preview.npcKey, day) >= AUCTION_BID_AI_LIMITS.perNpcPerDay) {
    return { choice: null, source: 'fallback' };
  }
  if (!minuteBudgetLeft(nowUtc)) return { choice: null, source: 'fallback' };

  const view: AuctionBidDecisionView = {
    kind: 'auction_bid_decision',
    ruleText: JSON.stringify({
      rule: '规则已给出合法出价集合；只能选一个下标，或 -1 放弃。',
      npc: {name:preview.displayName}, listing:preview.listing, options:preview.options, round:preview.round,
    }),
    npc: {
      id: preview.npcKey,
      name: preview.displayName,
      tier: preview.npcKey.startsWith('named:') ? 2 : 1,
    },
    listing: preview.listing,
    options: preview.options,
    round: preview.round,
    loc: 'yj_jie',
  };

  markCall(nowUtc);
  let raw: number | null = null;
  try {
    raw = await (decider ?? requestFromGateway)(view, preview);
  } catch {
    raw = null;
  }
  if (raw === null || !Number.isInteger(raw) || raw < 0 || raw >= preview.options.length) {
    return { choice: null, source: 'fallback' };
  }
  return { choice: raw, source: 'ai' };
}

export interface NpcAiBidSweepReport {
  bids: string[];
  passes: number;
}

/**
 * AI 竞价 worker：每条挂单先预览，再让模型选下标，最后把下标交给事务。
 * （预览与提交之间过期 ⇒ 事务重新校验后 pass，模型不直接写金额。）
 */
export async function runNpcAuctionBiddersAi(
  w: WorldState, nowUtc: number = Date.now(), maxBids = 2,
): Promise<NpcAiBidSweepReport> {
  if (!auctionNpcBidEnabled() || !aiReady()) return { bids: [], passes: 0 };
  const listings = listActiveAuctionBids(nowUtc).slice(0, 8);
  const bids: string[] = [];
  let passes = 0;
  for (const listing of listings) {
    if (bids.length >= maxBids) break;
    const preview = previewNpcBid(listing.id, nowUtc);
    if (!preview) { passes++; continue; }
    const decision = await requestNpcBidChoice(preview, nowUtc);
    if (decision.choice === null) {
      /* 失败/超时/pass 也占一次决策（防重试风暴），记 source=fallback。 */
      placeNpcBid(w, listing.id, nowUtc, true, -1);
      passes++;
      continue;
    }
    const report: NpcBidReport = placeNpcBid(w, listing.id, nowUtc, true, decision.choice);
    if (report.ok) {
      bids.push(listing.id);
      if (report.eventId && report.template) {
        void polishAuctionVoice(w, {
          eventId: report.eventId, npcId: report.npcKey!, npcName: report.displayName!,
          tier: report.npcKey!.startsWith('named:') ? 2 : 1, scene: 'bid_raise',
          template: report.template, itemKey: preview.listing.itemKey, count: preview.listing.count,
          price: report.amount ?? 0, loc: 'yj_jie',
        });
      }
      if (report.sideVoice) {
        void polishAuctionVoice(w, {
          eventId: report.sideVoice.eventId, npcId: report.sideVoice.npcKey, npcName: report.sideVoice.npcName,
          tier: report.sideVoice.npcKey.startsWith('named:') ? 2 : 1, scene: report.sideVoice.scene,
          template: report.sideVoice.template, itemKey: report.sideVoice.itemKey,
          count: report.sideVoice.count, price: report.sideVoice.price, loc: 'yj_jie',
        });
      }
    } else passes++;
  }
  return { bids, passes };
}
