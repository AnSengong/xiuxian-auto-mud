/**
 * AUC-TX-01 · 双玩家交易不变量契约（纯规则层：无 IO、无数据库、无页面）。
 *
 * 本文件冻结四件事，供后续「单 Owner 交易事务 / 持久化 / 到期 worker」直接引用：
 * 1. 闭集失败码与回执结构（玩家可见回执只由规则层产出）；
 * 2. 钱包 / 物品 / 托管 / 费用的守恒口径（玩家四项之和 + 沉淀 = 常量）；
 * 3. request / revision / owner 的重放与拒绝对照（重复发包按回执复查）；
 * 4. 到期边界：挂单有效期是半开区间 `[createdAtUtc, expiresAtUtc)`。
 *
 * 明确不做（留给 AUC-02）：竞价、冻结买家出价资金、加价下限、截止竞争判定。
 * 本文件也不实现落库、时钟推进、HTTP 或 H5；`nowUtc` 一律由调用方传入。
 */
import type { SpiritStoneGrade } from '../data/spirit-stones.ts';
import { isSpiritStoneGrade, isStoneCount, stoneLabel } from '../spirit-stones.ts';

export const AUCTION_SYSTEM_OWNER = 'auction:system';

export type AuctionWallet = Record<SpiritStoneGrade, number>;

export function emptyWallet(): AuctionWallet {
  return { low: 0, mid: 0, high: 0 };
}

export function stoneName(grade: SpiritStoneGrade): string {
  return stoneLabel(grade) ?? grade;
}

/** 闭集失败码。新增一个码必须同时补定向测试，禁止用自由文本当错误码。 */
export const AUCTION_FAILURE_CODES = [
  'INVALID_REQUEST',
  'REQUEST_OWNER_MISMATCH',
  'REQUEST_CONFLICT',
  'STALE_REVISION',
  'LISTING_NOT_FOUND',
  'LISTING_EXISTS',
  'LISTING_CLOSED',
  'LISTING_EXPIRED',
  'LISTING_NOT_EXPIRED',
  'SELF_PURCHASE',
  'NOT_OWNER',
  'INSUFFICIENT_FUNDS',
  'INSUFFICIENT_ITEMS',
  'INVALID_QUANTITY',
  'INVALID_PRICE',
  'INVALID_CURRENCY',
  'INVALID_ITEM',
  'INVALID_WINDOW',
  'SYSTEM_ACTOR_REQUIRED',
  'OVERFLOW',
  /* AUC-02-A：竞价口径（与一口价共用同一张闭集表，避免两套错误码）。 */
  'BID_NOT_FOUND',
  'BID_NOT_BID_MODE',
  'BID_CLOSED',
  'BID_NOT_CLOSED',
  'BID_ALREADY_SETTLED',
  'BID_TOO_LOW',
  'BID_OWN_LISTING',
  'BID_INVALID_AMOUNT',
  'BID_INSUFFICIENT_FUNDS',
] as const;

export type AuctionFailureCode = typeof AUCTION_FAILURE_CODES[number];

/** 数值硬边界：先限死，再谈溢出。金额 = 单价 × 数量，必须始终是安全整数。 */
export const AUCTION_LIMITS = Object.freeze({
  maxCountPerListing: 999,
  maxUnitPrice: 1_000_000_000,
  minDurationMs: 60_000,
  maxDurationMs: 7 * 24 * 60 * 60 * 1000,
  maxItemKeyLength: 64,
  maxIdLength: 64,
  receiptLimit: 64,
});

/** 费用口径（万分比，向下取整；挂单费另设下限，成交税不存在负数或小数）。 */
export interface AuctionFeePolicy {
  listingFeeBp: number;
  minListingFee: number;
  saleTaxBp: number;
}

export const AUCTION_FEE_POLICY: AuctionFeePolicy = Object.freeze({
  listingFeeBp: 200,
  minListingFee: 1,
  saleTaxBp: 500,
});

export function listingFee(grossAmount: number, policy: AuctionFeePolicy = AUCTION_FEE_POLICY): number {
  return Math.max(policy.minListingFee, Math.floor(grossAmount * policy.listingFeeBp / 10_000));
}

export function saleTax(grossAmount: number, policy: AuctionFeePolicy = AUCTION_FEE_POLICY): number {
  return Math.floor(grossAmount * policy.saleTaxBp / 10_000);
}

export type ListingStatus = 'active' | 'sold' | 'cancelled' | 'expired';

export interface AuctionListing {
  id: string;
  sellerId: string;
  itemKey: string;
  /** 挂单时的总数；成交按 `remaining` 递减。 */
  count: number;
  remaining: number;
  unitPrice: number;
  currency: SpiritStoneGrade;
  status: ListingStatus;
  /** 每次被接受的状态迁移 +1；购买/撤销/到期都必须带上一版 revision。 */
  revision: number;
  createdAtUtc: number;
  expiresAtUtc: number;
  /** 仅在全部售出时记录最终买家；部分成交不改变归属。 */
  buyerId: string | null;
}

/** 托管台账。不变量：活跃挂单的 `escrow.count === listing.remaining`。 */
export interface AuctionEscrow {
  listingId: string;
  itemKey: string;
  count: number;
  reservedAtUtc: number;
}

/** 请求信封：owner 是执行者本人（系统到期任务用 `AUCTION_SYSTEM_OWNER`）。 */
export interface AuctionRequest {
  requestId: string;
  owner: string;
  expectedRevision: number;
}

export type AuctionCommandType = 'list' | 'buy' | 'cancel' | 'expire';

/**
 * `actorId` 是服务端会话认定的执行者，`request.owner` 是客户端声称的执行者。
 * 两者必须一致（REQUEST_OWNER_MISMATCH），否则任何人都能替别人撤单或花别人的钱。
 */
export interface ListCommand {
  type: 'list';
  request: AuctionRequest;
  actorId: string;
  listingId: string;
  itemKey: string;
  count: number;
  unitPrice: number;
  currency: SpiritStoneGrade;
  expiresAtUtc: number;
}

export interface BuyCommand {
  type: 'buy';
  request: AuctionRequest;
  actorId: string;
  listingId: string;
  count: number;
}

export interface CancelCommand {
  type: 'cancel';
  request: AuctionRequest;
  actorId: string;
  listingId: string;
}

export interface ExpireCommand {
  type: 'expire';
  request: AuctionRequest;
  actorId: string;
  listingId: string;
}

export type AuctionCommand = ListCommand | BuyCommand | CancelCommand | ExpireCommand;

export interface AuctionReceipt {
  requestId: string;
  /** 命令规范化指纹：同 requestId 不同指纹 ⇒ REQUEST_CONFLICT，绝不按后者结算。 */
  fingerprint: string;
  command: AuctionCommandType;
  listingId: string;
  actorId: string;
  atUtc: number;
  listingRevision: number;
  listingStatus: ListingStatus;
  /** 玩家可见文本（规则层产出；AI 不得改写金额、数量与物品名）。 */
  text: string;
  /** 仅记录玩家侧钱物增减；沉淀单独一列，便于逐笔核对守恒。 */
  wallets: Record<string, AuctionWallet>;
  items: Record<string, Record<string, number>>;
  sink: AuctionWallet;
}

export interface AuctionSuccess {
  ok: true;
  receipt: AuctionReceipt;
  /** true = 同一 requestId 的重复发包，回放原回执，未再次结算。 */
  replay: boolean;
}

export interface AuctionFailure {
  ok: false;
  code: AuctionFailureCode;
  message: string;
}

export type AuctionResult = AuctionSuccess | AuctionFailure;

export interface AuctionWorld {
  listings: Record<string, AuctionListing>;
  escrow: Record<string, AuctionEscrow>;
  /** playerId -> 各品阶灵石；不在表内视为 0。 */
  wallets: Record<string, AuctionWallet>;
  /** playerId -> itemKey -> 数量；不在表内视为 0。 */
  inventory: Record<string, Record<string, number>>;
  /** requestId -> 已结算回执。 */
  receipts: Record<string, AuctionReceipt>;
  /** 回执淘汰顺序（超出 receiptLimit 先淘汰最旧）。 */
  receiptOrder: string[];
  /** 挂单费与成交税的去处；不是任何玩家的余额。 */
  sink: AuctionWallet;
}

/** 无原型字典：`__proto__` / `constructor` 之类的键只能当普通 id，不能改写原型。 */
export function auctionDict<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

export function createAuctionWorld(): AuctionWorld {
  return {
    listings: auctionDict(), escrow: auctionDict(), wallets: auctionDict(), inventory: auctionDict(),
    receipts: auctionDict(), receiptOrder: [], sink: emptyWallet(),
  };
}

/** 半开区间：`nowUtc >= expiresAtUtc` 即到期，到期瞬间不可再成交。 */
export function isExpiredAt(expiresAtUtc: number, nowUtc: number): boolean {
  return nowUtc >= expiresAtUtc;
}

export function isValidId(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= AUCTION_LIMITS.maxIdLength;
}

export function isValidItemKey(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= AUCTION_LIMITS.maxItemKeyLength;
}

export function isRevision(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0;
}

export function isTimestamp(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0;
}

export function isValidCurrency(raw: unknown): raw is SpiritStoneGrade {
  return isSpiritStoneGrade(raw);
}

export function isValidCount(raw: unknown): raw is number {
  return isStoneCount(raw) && raw > 0;
}

/** 安全整数乘法：溢出返回 null，绝不让金额悄悄变成浮点或负数。 */
export function safeAmount(unitPrice: number, count: number): number | null {
  if (!isStoneCount(unitPrice) || !isStoneCount(count)) return null;
  const total = unitPrice * count;
  return Number.isSafeInteger(total) ? total : null;
}

/** 规范化指纹：字段顺序固定，避免调用方书写顺序影响重放判定。 */
export function commandFingerprint(command: AuctionCommand): string {
  const head = `${command.type}|${command.listingId}|${command.actorId}|${command.request.owner}|${command.request.expectedRevision}`;
  switch (command.type) {
    case 'list':
      return `${head}|${command.itemKey}|${command.count}|${command.unitPrice}|${command.currency}|${command.expiresAtUtc}`;
    case 'buy':
      return `${head}|${command.count}`;
    default:
      return head;
  }
}

/** 钱包相加；越界或非法值返回 null（调用方必须显式失败，不得静默截断）。 */
export function walletPlus(a: AuctionWallet, b: AuctionWallet): AuctionWallet | null {
  const low = a.low + b.low, mid = a.mid + b.mid, high = a.high + b.high;
  if (![low, mid, high].every(isStoneCount)) return null;
  return { low, mid, high };
}

export interface AuctionTotals {
  /** 所有玩家钱包按品阶汇总。 */
  wallets: AuctionWallet;
  sink: AuctionWallet;
  /** itemKey -> 玩家持有 + 托管中。 */
  items: Record<string, number>;
}

/** 守恒快照：任何一次成功结算前后，`wallets + sink` 与 `items` 必须逐项相等。 */
export function auctionTotals(world: AuctionWorld): AuctionTotals {
  let wallets = emptyWallet();
  const items = auctionDict<number>();
  for (const wallet of Object.values(world.wallets)) {
    const sum = walletPlus(wallets, wallet);
    if (!sum) throw new Error('auction_wallet_total_overflow');
    wallets = sum;
  }
  for (const stack of Object.values(world.inventory)) {
    for (const [key, count] of Object.entries(stack)) items[key] = (items[key] ?? 0) + count;
  }
  for (const escrow of Object.values(world.escrow)) {
    items[escrow.itemKey] = (items[escrow.itemKey] ?? 0) + escrow.count;
  }
  return { wallets, sink: { ...world.sink }, items };
}

/** 托管与挂单必须同步；违反即内部错误（规则层写入顺序出错），不允许带病继续。 */
export function escrowMatchesListing(world: AuctionWorld): boolean {
  for (const listing of Object.values(world.listings)) {
    const escrow = world.escrow[listing.id];
    if (listing.status !== 'active') {
      if (!escrow || escrow.count !== 0) return false;
      continue;
    }
    if (!escrow || escrow.count !== listing.remaining || escrow.itemKey !== listing.itemKey) return false;
  }
  return true;
}
