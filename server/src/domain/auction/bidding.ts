/**
 * AUC-02-A：真竞价策略与资金托管（纯规则，无 IO）。
 *
 * 与一口价（`rules.ts`）刻意分开：
 *  - 一口价是"先到先得、当场成交"；竞价是"冻结最高价、封盘时唯一成交或流拍"；
 *  - 两者共用同一张失败码闭集（`contracts.ts`）与同一套钱包/沉淀口径；
 *  - **一口价挂单不可能被当成 bid**：本文件只接受 `mode: 'bid'` 的挂单。
 *
 * 资金口径：
 *  - 出价时冻结（从钱包扣到 `escrow`）；被超价者**全额退回**；同人加价只补差额；
 *  - 封盘成交：托管转给卖家（扣成交税）并把物品交给赢家；空场流拍：物品退回卖家、钱不动；
 *  - 任何被拒的报价都**零写入**，不产生回执。
 */
import type { AuctionFailureCode, AuctionWallet } from './contracts.ts';
import { AUCTION_FEE_POLICY, auctionDict, emptyWallet, isRevision, isValidCurrency, safeAmount, saleTax } from './contracts.ts';
import { isStoneCount } from '../spirit-stones.ts';
import { BID_POLICY, bidClosedAt, extendBidDeadline, nextBidFloor } from '../data/auction-policy.ts';

export type BidCurrency = 'low' | 'mid' | 'high';

export interface BidListing {
  id: string;
  sellerId: string;
  itemKey: string;
  count: number;
  currency: BidCurrency;
  mode: 'bid';
  startPrice: number;
  highestBid: number | null;
  highestBidderId: string | null;
  status: 'active' | 'sold' | 'no_bids';
  revision: number;
  createdAtUtc: number;
  endsAtUtc: number;
  /** 已经顺延过几次（末秒策略上限）。 */
  extensions: number;
}

export interface BidEscrow {
  listingId: string;
  bidderId: string;
  amount: number;
}

export interface BidReceipt {
  requestId: string;
  fingerprint: string;
  kind: 'bid' | 'sold' | 'no_bids';
  listingId: string;
  bidderId: string | null;
  amount: number;
  previousBidderId: string | null;
  refunded: number;
  listingRevision: number;
  listingStatus: BidListing['status'];
  endsAtUtc: number;
  extended: boolean;
  text: string;
  wallets: Record<string, AuctionWallet>;
  items: Record<string, Record<string, number>>;
  sink: AuctionWallet;
}

export interface BidWorld {
  listings: Record<string, BidListing>;
  /** playerId -> 各品阶；不在表内视为 0。 */
  wallets: Record<string, AuctionWallet>;
  inventory: Record<string, Record<string, number>>;
  /** 每个挂单当前只锁"最高出价"这一笔。 */
  escrow: Record<string, BidEscrow>;
  receipts: Record<string, BidReceipt>;
  sink: AuctionWallet;
}

export function createBidWorld(): BidWorld {
  return {
    listings: auctionDict(), wallets: auctionDict(), inventory: auctionDict(),
    escrow: auctionDict(), receipts: auctionDict(), sink: emptyWallet(),
  };
}

export interface BidCommand {
  requestId: string;
  bidderId: string;
  listingId: string;
  amount: number;
  expectedRevision: number;
}

export type BidOutcome =
  | { ok: true; receipt: BidReceipt; replay: boolean }
  | { ok: false; code: AuctionFailureCode; message: string };

const fail = (code: AuctionFailureCode, message: string): BidOutcome => ({ ok: false, code, message });

function walletOf(world: BidWorld, id: string): AuctionWallet { return world.wallets[id] ?? emptyWallet(); }

function writeWallet(world: BidWorld, id: string, grade: BidCurrency, delta: number): void {
  const wallet = { ...walletOf(world, id) };
  const next = wallet[grade] + delta;
  if (!isStoneCount(next)) throw new Error('bid_wallet_underflow');
  wallet[grade] = next;
  world.wallets[id] = wallet;
}

function writeSink(world: BidWorld, grade: BidCurrency, delta: number): void {
  const next = world.sink[grade] + delta;
  if (!isStoneCount(next)) throw new Error('bid_sink_underflow');
  world.sink[grade] = next;
}

function writeItem(world: BidWorld, id: string, itemKey: string, delta: number): void {
  const stack = Object.assign(auctionDict<number>(), world.inventory[id] ?? {});
  const next = (stack[itemKey] ?? 0) + delta;
  if (!isStoneCount(next)) throw new Error('bid_item_underflow');
  if (next === 0) delete stack[itemKey]; else stack[itemKey] = next;
  world.inventory[id] = stack;
}

function walletDelta(grade: BidCurrency, delta: number): AuctionWallet {
  const wallet = emptyWallet();
  wallet[grade] = delta;
  return wallet;
}

export interface OpenBidInput {
  listingId: string;
  sellerId: string;
  itemKey: string;
  count: number;
  currency: BidCurrency;
  startPrice: number;
  createdAtUtc: number;
  durationMs: number;
}

/** 开一场竞价：物品进托管（从卖家背包扣除），冻结起拍价与截止时间。 */
export function openBidListing(world: BidWorld, input: OpenBidInput): { ok: true; listing: BidListing } | { ok: false; code: AuctionFailureCode; message: string } {
  if (!input.listingId || !input.sellerId || !input.itemKey) return { ok: false, code: 'INVALID_REQUEST', message: '挂单参数不完整。' };
  if (world.listings[input.listingId]) return { ok: false, code: 'LISTING_EXISTS', message: '挂单编号已被占用。' };
  if (!Number.isSafeInteger(input.count) || input.count <= 0) return { ok: false, code: 'INVALID_QUANTITY', message: '数量必须是正整数。' };
  if (!Number.isSafeInteger(input.startPrice) || input.startPrice <= 0) return { ok: false, code: 'INVALID_PRICE', message: '起拍价必须是正整数。' };
  if (!isValidCurrency(input.currency)) return { ok: false, code: 'INVALID_CURRENCY', message: '只能使用下品、中品或上品灵石。' };
  if (!Number.isFinite(input.durationMs) || input.durationMs < BID_POLICY.minDurationMs || input.durationMs > BID_POLICY.maxDurationMs) {
    return { ok: false, code: 'INVALID_WINDOW', message: '竞价时长必须在 1 分钟至 7 天之间。' };
  }
  const stock = world.inventory[input.sellerId]?.[input.itemKey] ?? 0;
  if (stock < input.count) return { ok: false, code: 'INSUFFICIENT_ITEMS', message: '背包里的物品不足。' };
  writeItem(world, input.sellerId, input.itemKey, -input.count);
  const listing: BidListing = {
    id: input.listingId, sellerId: input.sellerId, itemKey: input.itemKey, count: input.count,
    currency: input.currency, mode: 'bid', startPrice: input.startPrice,
    highestBid: null, highestBidderId: null, status: 'active', revision: 1,
    createdAtUtc: input.createdAtUtc, endsAtUtc: input.createdAtUtc + input.durationMs, extensions: 0,
  };
  world.listings[input.listingId] = listing;
  return { ok: true, listing };
}

function fingerprintOf(command: BidCommand): string {
  return ['bid', command.bidderId, command.listingId, String(command.amount), String(command.expectedRevision)].join('|');
}

/** 出价：校验全部通过才写入；被拒的报价不产生任何变化。 */
export function applyBid(world: BidWorld, command: BidCommand, nowUtc: number): BidOutcome {
  if (!command || typeof command !== 'object') return fail('INVALID_REQUEST', '报价格式无效。');
  if (!command.requestId || command.requestId.length > 64 || !command.bidderId || !command.listingId) {
    return fail('INVALID_REQUEST', '报价缺少必要字段。');
  }
  if (!isRevision(command.expectedRevision)) return fail('INVALID_REQUEST', '报价版本无效。');
  if (!Number.isSafeInteger(nowUtc) || nowUtc <= 0) return fail('INVALID_REQUEST', '世界时间无效。');

  const prior = world.receipts[command.requestId];
  if (prior) {
    return prior.fingerprint === fingerprintOf(command)
      ? { ok: true, receipt: prior, replay: true }
      : fail('REQUEST_CONFLICT', '这次请求号已用于另一项操作。');
  }

  const listing = world.listings[command.listingId];
  if (!listing) return fail('BID_NOT_FOUND', '这个竞价挂单不存在。');
  if (listing.mode !== 'bid') return fail('BID_NOT_BID_MODE', '一口价挂单不能当竞价出价。');
  if (listing.status !== 'active') return fail('BID_ALREADY_SETTLED', '这个竞价已经结束。');
  if (command.expectedRevision !== listing.revision) return fail('STALE_REVISION', '挂单刚刚发生变化，请刷新后重试。');
  if (bidClosedAt(listing.endsAtUtc, nowUtc)) return fail('BID_CLOSED', '竞价已经封盘。');
  if (command.bidderId === listing.sellerId) return fail('BID_OWN_LISTING', '不能给自己的拍品出价。');
  if (!Number.isSafeInteger(command.amount) || command.amount <= 0) return fail('BID_INVALID_AMOUNT', '出价必须是正整数。');

  const floor = nextBidFloor(listing.startPrice, listing.highestBid);
  if (command.amount < floor) return fail('BID_TOO_LOW', '出价至少需要 ' + floor + '。');

  const previousBidder = listing.highestBidderId;
  const previousAmount = listing.highestBid ?? 0;
  const sameBidder = previousBidder === command.bidderId;
  const due = sameBidder ? command.amount - previousAmount : command.amount;
  if (!Number.isSafeInteger(due) || due <= 0) return fail('BID_INVALID_AMOUNT', '出价增量无效。');
  if (walletOf(world, command.bidderId)[listing.currency] < due) {
    return fail('BID_INSUFFICIENT_FUNDS', '灵石不足：这次需要先冻结 ' + due + '。');
  }

  const clock = extendBidDeadline({ endsAtUtc: listing.endsAtUtc, createdAtUtc: listing.createdAtUtc, extensions: listing.extensions }, nowUtc);

  writeWallet(world, command.bidderId, listing.currency, -due);
  const refunded = sameBidder ? 0 : previousAmount;
  if (!sameBidder && previousBidder) writeWallet(world, previousBidder, listing.currency, previousAmount);
  world.escrow[listing.id] = { listingId: listing.id, bidderId: command.bidderId, amount: command.amount };
  listing.highestBid = command.amount;
  listing.highestBidderId = command.bidderId;
  listing.endsAtUtc = clock.endsAtUtc;
  listing.extensions += clock.extended ? 1 : 0;
  listing.revision += 1;

  const wallets: Record<string, AuctionWallet> = {
    [command.bidderId]: walletDelta(listing.currency, -due),
  };
  if (refunded > 0 && previousBidder) wallets[previousBidder] = walletDelta(listing.currency, refunded);

  const receipt: BidReceipt = {
    requestId: command.requestId,
    fingerprint: fingerprintOf(command),
    kind: 'bid',
    listingId: listing.id,
    bidderId: command.bidderId,
    amount: command.amount,
    previousBidderId: previousBidder,
    refunded,
    listingRevision: listing.revision,
    listingStatus: listing.status,
    endsAtUtc: listing.endsAtUtc,
    extended: clock.extended,
    text: '出价 ' + command.amount + '，当前最高。'
      + (refunded > 0 && previousBidder ? '已全额退回上一位出价者 ' + refunded + '。' : '')
      + (clock.extended ? '末秒出价，截止顺延。' : ''),
    wallets, items: {}, sink: emptyWallet(),
  };
  world.receipts[command.requestId] = receipt;
  return { ok: true, receipt, replay: false };
}

/** 封盘结算：到点后才能调；有最高价 ⇒ 成交，没有 ⇒ 流拍。重复调用不再结算。 */
export function settleBid(world: BidWorld, listingId: string, nowUtc: number, requestId = 'settle:' + listingId): BidOutcome {
  const listing = world.listings[listingId];
  if (!listing) return fail('BID_NOT_FOUND', '这个竞价挂单不存在。');
  if (listing.mode !== 'bid') return fail('BID_NOT_BID_MODE', '一口价挂单不能按竞价结算。');
  if (listing.status !== 'active') return fail('BID_ALREADY_SETTLED', '这个竞价已经结束。');
  if (nowUtc < listing.endsAtUtc) return fail('BID_NOT_CLOSED', '竞价还没有封盘。');

  const prior = world.receipts[requestId];
  if (prior) return { ok: true, receipt: prior, replay: true };

  const escrow = world.escrow[listing.id] ?? null;
  const winner = listing.highestBidderId;
  const amount = listing.highestBid ?? 0;

  if (!winner || amount <= 0 || !escrow) {
    listing.status = 'no_bids';
    listing.revision += 1;
    delete world.escrow[listing.id];
    writeItem(world, listing.sellerId, listing.itemKey, listing.count);
    const receipt: BidReceipt = {
      requestId, fingerprint: 'settle|' + listing.id + '|no_bids', kind: 'no_bids',
      listingId: listing.id, bidderId: null, amount: 0, previousBidderId: null, refunded: 0,
      listingRevision: listing.revision, listingStatus: listing.status, endsAtUtc: listing.endsAtUtc,
      extended: false, text: '无人出价，流拍；物品已退回卖家。',
      wallets: {}, items: { [listing.sellerId]: { [listing.itemKey]: listing.count } }, sink: emptyWallet(),
    };
    world.receipts[requestId] = receipt;
    return { ok: true, receipt, replay: false };
  }

  const tax = saleTax(amount, AUCTION_FEE_POLICY);
  const credit = amount - tax;
  // 托管里的钱本来就已经从赢家钱包扣走：这里只把它转给卖家与沉淀。
  writeWallet(world, listing.sellerId, listing.currency, credit);
  writeSink(world, listing.currency, tax);
  delete world.escrow[listing.id];
  writeItem(world, winner, listing.itemKey, listing.count);
  listing.status = 'sold';
  listing.revision += 1;

  const receipt: BidReceipt = {
    requestId, fingerprint: 'settle|' + listing.id + '|sold', kind: 'sold',
    listingId: listing.id, bidderId: winner, amount, previousBidderId: null, refunded: 0,
    listingRevision: listing.revision, listingStatus: listing.status, endsAtUtc: listing.endsAtUtc,
    extended: false,
    text: '竞价成交：' + listing.itemKey + '×' + listing.count + '，成交价 ' + amount
      + '；卖家实收 ' + credit + '（成交税 ' + tax + '）。',
    wallets: { [listing.sellerId]: walletDelta(listing.currency, credit) },
    items: { [winner]: { [listing.itemKey]: listing.count } },
    sink: walletDelta(listing.currency, tax),
  };
  world.receipts[requestId] = receipt;
  return { ok: true, receipt, replay: false };
}

export interface BidTotals {
  wallets: AuctionWallet;
  escrow: AuctionWallet;
  sink: AuctionWallet;
  items: Record<string, number>;
}

/** 守恒快照：出价期间 `wallets + escrow` 恒定；结算后 `wallets + sink` 恒定。 */
export function bidTotals(world: BidWorld): BidTotals {
  let wallets = emptyWallet();
  let escrow = emptyWallet();
  for (const wallet of Object.values(world.wallets)) {
    for (const grade of ['low', 'mid', 'high'] as const) {
      const next = wallets[grade] + wallet[grade];
      if (!isStoneCount(next)) throw new Error('bid_wallet_total_overflow');
      wallets[grade] = next;
    }
  }
  for (const held of Object.values(world.escrow)) {
    const listing = world.listings[held.listingId];
    if (!listing) continue;
    escrow[listing.currency] += held.amount;
  }
  const items: Record<string, number> = {};
  for (const stack of Object.values(world.inventory)) {
    for (const [key, count] of Object.entries(stack)) items[key] = (items[key] ?? 0) + count;
  }
  for (const listing of Object.values(world.listings)) {
    if (listing.status === 'active') items[listing.itemKey] = (items[listing.itemKey] ?? 0) + listing.count;
  }
  return { wallets, escrow, sink: { ...world.sink }, items };
}

/** 金额校验助手（与 `safeAmount` 同源，仅用于测试/报价展示）。 */
export function bidAmountSafe(amount: unknown): amount is number {
  return Number.isSafeInteger(amount) && (amount as number) > 0 && safeAmount(amount as number, 1) !== null;
}
