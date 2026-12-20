/**
 * 坊市 NPC 抢购（纯规则，无 IO）。
 *
 * 玩家口径（AnSen 2026-10-22 拍板）：
 *  - 先做**一口价抢购**（NPC 直接买走在售挂单），竞价仍按原计划走 AUC-02；
 *  - NPC 出资走**规则预算**：不新增玩家经济账、不扣任何玩家钱包；
 *    卖家仍按同一事务真实到账，NPC 侧只记「今天花了多少 / 买了几笔」；
 *  - AI 只负责把**已经发生的事**说得像个人（放狠话 / 攀交情），下一叶接线；
 *    本文件只提供闭集场景与模板池，AI 关闭时逐字可用。
 *
 * 铁律：谁买、买哪件、花多少，全部由这里的确定性规则先定；AI 永远不参与。
 */
import type { AuctionListing } from './contracts.ts';
import { safeAmount } from './contracts.ts';
import type { NpcTier, WorldState } from '../types.ts';
import { npcDefsAt } from '../npc-registry.ts';
import { hashSeed, worldSeedOf } from '../store.ts';

/** 坊市：云集大街（摊子）+ 收购行（隔壁掌柜听得见动静）。 */
export const AUCTION_NPC_VENUES = ['yj_jie', 'yj_shouhuo'] as const;

export const AUCTION_NPC_RULES = Object.freeze({
  /** 每位 NPC 每个 UTC 日的规则预算（下品灵石）。 */
  dailyBudgetLow: 2_000,
  /** 每位 NPC 每日最多成交几笔。 */
  dailyPurchases: 3,
  /** 单价上限：超过这个数，NPC 只放话不掏钱。 */
  unitPriceCapLow: 500,
  /** 挂出多久之后 NPC 才会来抢（给玩家先看到、先下手的时间窗）。 */
  minListingAgeMs: 2 * 60_000,
  /** 每拍每件在售挂单被看上的概率（千分比）。 */
  chancePermille: 120,
  /** 每拍最多成交几笔（有界）。 */
  maxPerTick: 2,
  /** 每拍最多扫描几件在售挂单（有界）。 */
  maxScanPerTick: 8,
});

export type AuctionNpcScene = 'grab' | 'pass';
export const AUCTION_NPC_SCENES = ['grab', 'pass'] as const;

export interface AuctionNpcCandidate {
  id: string;
  name: string;
  tier: NpcTier;
}

export interface AuctionNpcBudget {
  spentLow: number;
  purchases: number;
}

/** 坊市当时在场的 NPC（含动态 NPC）；`departed` 的不算。顺序稳定，便于确定性抽样。 */
export function auctionNpcCandidates(w: WorldState): AuctionNpcCandidate[] {
  const seen = new Set<string>();
  const out: AuctionNpcCandidate[] = [];
  for (const loc of AUCTION_NPC_VENUES) {
    for (const def of npcDefsAt(w, loc)) {
      if (seen.has(def.id) || w.npc[def.id]?.departed) continue;
      seen.add(def.id);
      out.push({ id: def.id, name: def.name, tier: def.tier });
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 预算按**持久 UTC 日**切换（与世界 tick / 空服冻结无关）。 */
export function auctionNpcBudgetDay(nowUtc: number): string {
  return new Date(nowUtc).toISOString().slice(0, 10);
}

export interface AuctionNpcDecision {
  kind: AuctionNpcScene;
  npc: AuctionNpcCandidate;
  /** grab 时为成交总额；pass 时为 0。 */
  cost: number;
  /** 规则产出的台词（AI 下一叶只允许改写这一句）。 */
  text: string;
}

const PREFIXES = ['这批货，', '哟，', '掌柜的，', '巧了，', '我正缺这个，', '别忙着收摊，'] as const;
const GRAB_SUFFIXES = ['我收了。', '归我了。', '别跟我抢。', '这价公道，我要了。', '先到先得，承让。'] as const;
const PASS_SUFFIXES = ['这价也敢挂？', '留着吧，我改日再来。', '不值这个数。', '再放两日，兴许有人要。', '我出不起，也不当冤大头。'] as const;

/** 每个场景 6×5 = 30 条；AI 关闭时按确定性下标取一条。 */
export const AUCTION_NPC_TEXT_POOLS: Readonly<Record<AuctionNpcScene, readonly string[]>> = Object.freeze({
  grab: Object.freeze(PREFIXES.flatMap(prefix => GRAB_SUFFIXES.map(suffix => prefix + suffix))),
  pass: Object.freeze(PREFIXES.flatMap(prefix => PASS_SUFFIXES.map(suffix => prefix + suffix))),
});

export interface AuctionNpcLineContext {
  npcName: string;
  itemKey: string;
  count: number;
  price: number;
}

/** 模板只做确定性拼装；物品名与数字原样出现（AI 改写时的守卫口径同此）。 */
export function renderAuctionNpcLine(scene: AuctionNpcScene, index: number, ctx: AuctionNpcLineContext): string {
  const pool = AUCTION_NPC_TEXT_POOLS[scene];
  const head = pool[((index % pool.length) + pool.length) % pool.length]!;
  return head + '「' + ctx.itemKey + '」×' + ctx.count + '，' + ctx.price + ' 下品灵石。';
}

function pickIndex(seed: number, ...parts: Array<string | number>): number {
  return hashSeed(seed, ...parts);
}

/**
 * 一件在售挂单这一拍会不会被 NPC 看上。
 *
 * 返回 `null` = 这一拍没有动作（最常见）；`pass` = 看上但嫌贵/预算不够，只放话；
 * `grab` = 规则已决定买下**全部剩余**（金额已算出，交给事务执行）。
 */
export function decideAuctionNpcPurchase(
  w: WorldState, listing: AuctionListing, nowUtc: number,
  budgetOf: (npcId: string) => AuctionNpcBudget,
): AuctionNpcDecision | null {
  if (listing.status !== 'active' || listing.remaining <= 0) return null;
  if (listing.currency !== 'low') return null;
  if (nowUtc < listing.createdAtUtc + AUCTION_NPC_RULES.minListingAgeMs) return null;
  if (nowUtc >= listing.expiresAtUtc) return null;

  const candidates = auctionNpcCandidates(w);
  if (!candidates.length) return null;

  const seed = worldSeedOf(w);
  const chance = pickIndex(seed, listing.id, 'chance', String(w.tick)) % 1000;
  if (chance >= AUCTION_NPC_RULES.chancePermille) return null;

  const npc = candidates[pickIndex(seed, listing.id, 'npc', String(w.tick)) % candidates.length]!;
  const index = pickIndex(seed, listing.id, 'line', npc.id);
  const ctx: AuctionNpcLineContext = {
    npcName: npc.name, itemKey: listing.itemKey, count: listing.remaining, price: listing.unitPrice,
  };
  const cost = safeAmount(listing.unitPrice, listing.remaining);
  if (cost === null || listing.unitPrice > AUCTION_NPC_RULES.unitPriceCapLow) {
    return { kind: 'pass', npc, cost: 0, text: renderAuctionNpcLine('pass', index, ctx) };
  }
  const budget = budgetOf(npc.id);
  if (budget.purchases >= AUCTION_NPC_RULES.dailyPurchases
    || budget.spentLow + cost > AUCTION_NPC_RULES.dailyBudgetLow) {
    return { kind: 'pass', npc, cost: 0, text: renderAuctionNpcLine('pass', index, ctx) };
  }
  return { kind: 'grab', npc, cost, text: renderAuctionNpcLine('grab', index, ctx) };
}
