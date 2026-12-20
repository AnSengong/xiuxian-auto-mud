/**
 * D-323 · 坊市 NPC 竞价规则（纯规则，无 IO，无 AI）。
 *
 * 铁律：**金额与成交永远由规则决定**。LLM 只能在 `legalBidOptions()` 给出的集合里选一个序号；
 * AI 关闭时由 `chooseDeterministic()` 走“最小合法加价”。
 *
 * 口径来源：`artifacts/long-game-expansion/PLAN/AUCTION-NPC-BID-CONTRACT.json`（v0.2）。
 */
import type { SpiritStoneGrade } from '../data/spirit-stones.ts';
import { minBidIncrement, nextBidFloor } from '../data/auction-policy.ts';
import { auctionNpcBudgetDay } from './npc-shoppers.ts';

export const AUCTION_NPC_BID_RULES = Object.freeze({
  /** 同一挂单 NPC 总数（具名 + 随机）。 */
  maxNpcPerListing: 7,
  maxNamedPerListing: 2,
  maxRandomPerListing: 5,
  /** 决策 / 实际出价上限。 */
  namedDecisionCap: 4,
  namedBidCap: 3,
  randomDecisionCap: 2,
  randomBidCap: 2,
  /** 同一挂单所有 NPC 合计出价上限。 */
  npcBidsPerListing: 8,
  /** 每拍上限（有界，不扫爆）。 */
  npcBidsPerTick: 2,
  scanPerTick: 8,
  /** 冷却。 */
  bidCooldownMs: 15_000,
  afterPlayerBidMs: 5_000,
  decisionSpacingMs: 3_000,
  finalWindowMs: 60_000,
  finalWindowBidsPerNpc: 1,
  /** 生成时机：开拍满 2 分钟，或首个玩家出价（先到者）。 */
  generationAfterMs: 120_000,
  /** 随机 NPC 单场预算（不跨场累计）。 */
  randomBudget: Object.freeze({ low: 500, mid: 5, high: 1 }),
  /** 具名 NPC 每日预算与笔数（按品阶独立）。 */
  namedDailyBudget: Object.freeze({ low: 2000, mid: 20, high: 2 }),
  namedDailyPurchases: Object.freeze({ low: 3, mid: 2, high: 1 }),
  /** 全服每日铸币上限（含一口价抢购 + 竞价，按品阶独立）。 */
  globalMintCapPerDay: Object.freeze({ low: 20_000, mid: 200, high: 20 }),
});

export interface NpcPersona {
  id: string;
  name: string;
  tier: number;
  /** 万分比，例如 115 = 1.15 倍。 */
  multiplierBp: number;
  named: boolean;
  /** 远程托价：不在坊市场景，也不进人物列表。 */
  remote?: boolean;
}

export const NPC_PERSONAS: readonly NpcPersona[] = Object.freeze([
  { id: 'huzhanggui', name: '胡掌柜', tier: 1, multiplierBp: 115, named: true },
  { id: 'cenjiu', name: '收货掌柜·岑九', tier: 1, multiplierBp: 135, named: true },
  { id: 'xuanqingzi', name: '老道士·玄清子', tier: 2, multiplierBp: 160, named: true, remote: true },
  { id: 'zhoudatyan', name: '猎户·周大眼', tier: 2, multiplierBp: 115, named: true, remote: true },
]);

const RANDOM_NAMES = Object.freeze([
  '柳三', '何四', '顾小满', '沈青禾', '岳老三', '孟七', '苏二娘',
  '郑瘸子', '钱五斗', '白九', '石敢当', '云娘子',
]);
const RANDOM_IDENTITIES = Object.freeze(['游方散修', '行商', '游侠', '丹师', '落魄剑修']);
const RANDOM_TEMPERAMENTS = Object.freeze(['谨慎', '爽快', '清高', '算计']);
const RANDOM_MULTIPLIER_MIN_BP = 105;
const RANDOM_MULTIPLIER_SPAN_BP = 41; // 105 ~ 145

/** 确定性 32 位哈希（不读时钟、不靠随机）。 */
export function npcHash(...parts: readonly (string | number)[]): number {
  let hash = 2166136261;
  for (const part of parts) {
    const text = String(part);
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 0x5f;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface NpcBidder {
  npcKey: string;
  displayName: string;
  persona: string;
  multiplierBp: number;
  isNamed: boolean;
}

/**
 * 生成一场挂单的 NPC 阵容（确定性：同一 listingId 永远得到同一批人）。
 * 具名 0–2 个，随机 0–5 个，合计 ≤ 7。
 */
export function npcBidderRoster(listingId: string): NpcBidder[] {
  const seed = npcHash(listingId, 'roster');
  const namedCount = Math.min(AUCTION_NPC_BID_RULES.maxNamedPerListing, seed % 3);
  const pool = [...NPC_PERSONAS];
  const named: NpcBidder[] = [];
  for (let i = 0; i < namedCount; i++) {
    const pick = npcHash(listingId, 'named', String(i)) % pool.length;
    const persona = pool.splice(pick, 1)[0]!;
    named.push({
      npcKey: 'named:' + persona.id,
      displayName: persona.remote ? persona.name + '（托人带话）' : persona.name,
      persona: persona.remote ? '远程托价' : '坊市具名',
      multiplierBp: persona.multiplierBp,
      isNamed: true,
    });
  }
  const randomCap = Math.min(
    AUCTION_NPC_BID_RULES.maxRandomPerListing,
    AUCTION_NPC_BID_RULES.maxNpcPerListing - named.length,
  );
  const randomCount = randomCap <= 0 ? 0 : npcHash(listingId, 'random-count') % (randomCap + 1);
  const out = [...named];
  for (let i = 0; i < randomCount; i++) {
    const h = npcHash(listingId, 'random', String(i));
    const name = RANDOM_NAMES[h % RANDOM_NAMES.length]!;
    const identity = RANDOM_IDENTITIES[(h >>> 8) % RANDOM_IDENTITIES.length]!;
    const temperament = RANDOM_TEMPERAMENTS[(h >>> 16) % RANDOM_TEMPERAMENTS.length]!;
    out.push({
      npcKey: 'rnd:' + listingId + ':' + String(i),
      displayName: identity + '·' + name,
      persona: temperament,
      multiplierBp: RANDOM_MULTIPLIER_MIN_BP + ((h >>> 24) % RANDOM_MULTIPLIER_SPAN_BP),
      isNamed: false,
    });
  }
  return out;
}

/** 心理价上限（服务端内部使用，不下发前端、不进 prompt）。 */
export function npcMaxPrice(input: {
  listingId: string;
  npcKey: string;
  startPrice: number;
  multiplierBp: number;
  remainingAllowance: number;
  unitCap: number;
}): number {
  const jitterBp = 95 + (npcHash(input.listingId, input.npcKey, 'jitter') % 11); // 95 ~ 105
  const base = Math.round(input.startPrice * input.multiplierBp * jitterBp / 10_000);
  const floor = input.startPrice + Math.max(1, minBidIncrement(input.startPrice));
  return Math.max(0, Math.min(base, input.remainingAllowance, input.unitCap, floor === input.startPrice ? base : Number.MAX_SAFE_INTEGER));
}

/** 合法出价集合：最小合法价与其上两档，且不超过心理价。 */
export function legalBidOptions(input: {
  startPrice: number;
  highestBid: number | null;
  maxPrice: number;
}): number[] {
  const floor = nextBidFloor(input.startPrice, input.highestBid);
  const step = Math.max(1, minBidIncrement(input.highestBid ?? input.startPrice));
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    const amount = floor + step * i;
    if (amount <= input.maxPrice) out.push(amount);
  }
  return out;
}

/** AI 关闭（或回退）时的确定性选择：最小合法加价。 */
export function chooseDeterministic(options: readonly number[]): number | null {
  return options.length ? options[0]! : null;
}

export function gradeBudget(bidder: NpcBidder, currency: SpiritStoneGrade): number {
  return bidder.isNamed
    ? AUCTION_NPC_BID_RULES.namedDailyBudget[currency]
    : AUCTION_NPC_BID_RULES.randomBudget[currency];
}

export function decisionCap(bidder: NpcBidder): number {
  return bidder.isNamed ? AUCTION_NPC_BID_RULES.namedDecisionCap : AUCTION_NPC_BID_RULES.randomDecisionCap;
}

export function bidCap(bidder: NpcBidder): number {
  return bidder.isNamed ? AUCTION_NPC_BID_RULES.namedBidCap : AUCTION_NPC_BID_RULES.randomBidCap;
}

export { auctionNpcBudgetDay };
