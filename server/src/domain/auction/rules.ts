/**
 * AUC-TX-01 · 双玩家交易规则（纯函数式内存模型）。
 *
 * 纪律：
 * - 所有校验先做完，再一次性写入；被拒绝的命令**不产生任何**钱物/状态变化，也不留回执。
 * - 同 requestId + 同指纹 ⇒ 回放原回执（不二次结算）；同 requestId + 异指纹 ⇒ REQUEST_CONFLICT。
 * - 每次成功迁移 revision +1；购买/撤销/到期都必须带上一版 revision（过期请求一律拒绝）。
 * - 到期是半开区间：`nowUtc >= expiresAtUtc` 后不可买；只能由系统到期任务把托管退回卖家，且只退一次。
 * - 本文件不落库、不取时钟、不发事件；`nowUtc` 由调用方传入，便于定向测试与后续 worker 复用。
 */
import type {
  AuctionCommand, AuctionEscrow, AuctionFailure, AuctionFailureCode, AuctionListing,
  AuctionReceipt, AuctionRequest, AuctionResult, AuctionWallet, ListCommand, BuyCommand,
  CancelCommand, ExpireCommand, AuctionCommandType, AuctionWorld,
} from './contracts.ts';
import type { SpiritStoneGrade } from '../data/spirit-stones.ts';
import {
  AUCTION_FEE_POLICY, AUCTION_LIMITS, AUCTION_SYSTEM_OWNER, auctionDict, commandFingerprint,
  emptyWallet, isExpiredAt, isRevision, isTimestamp, isValidCount, isValidCurrency, isValidId,
  isValidItemKey, listingFee, safeAmount, saleTax, stoneName,
} from './contracts.ts';
import { isStoneCount } from '../spirit-stones.ts';

const fail = (code: AuctionFailureCode, message: string): AuctionFailure => ({ ok: false, code, message });

const COMMANDS: ReadonlySet<string> = new Set<AuctionCommandType>(['list', 'buy', 'cancel', 'expire']);

function requestProblem(request: AuctionRequest): AuctionFailure | null {
  if (!request || typeof request !== 'object') return fail('INVALID_REQUEST', '请求格式无效，请刷新后重试。');
  if (!isValidId(request.requestId)) return fail('INVALID_REQUEST', '请求号缺失或过长，请刷新后重试。');
  if (!isValidId(request.owner)) return fail('INVALID_REQUEST', '请求缺少执行者，请刷新后重试。');
  if (!isRevision(request.expectedRevision)) return fail('INVALID_REQUEST', '请求版本无效，请刷新后重试。');
  return null;
}

export function walletOf(world: AuctionWorld, playerId: string): AuctionWallet {
  return world.wallets[playerId] ?? emptyWallet();
}

export function itemCountOf(world: AuctionWorld, playerId: string, itemKey: string): number {
  return world.inventory[playerId]?.[itemKey] ?? 0;
}

export function listingOf(world: AuctionWorld, listingId: string): AuctionListing | null {
  return world.listings[listingId] ?? null;
}

export function receiptOf(world: AuctionWorld, requestId: string): AuctionReceipt | null {
  return world.receipts[requestId] ?? null;
}

/* ---------------- 只在全部校验通过后调用 ---------------- */

function writeWallet(world: AuctionWorld, playerId: string, grade: SpiritStoneGrade, delta: number): void {
  const wallet = { ...walletOf(world, playerId) };
  const next = wallet[grade] + delta;
  if (!isStoneCount(next)) throw new Error('auction_wallet_underflow');
  wallet[grade] = next;
  world.wallets[playerId] = wallet;
}

function writeSink(world: AuctionWorld, grade: SpiritStoneGrade, delta: number): void {
  const next = world.sink[grade] + delta;
  if (!isStoneCount(next)) throw new Error('auction_sink_underflow');
  world.sink[grade] = next;
}

function writeItem(world: AuctionWorld, playerId: string, itemKey: string, delta: number): void {
  const stack = Object.assign(auctionDict<number>(), world.inventory[playerId] ?? {});
  const next = (stack[itemKey] ?? 0) + delta;
  if (!isStoneCount(next)) throw new Error('auction_item_underflow');
  if (next === 0) delete stack[itemKey]; else stack[itemKey] = next;
  world.inventory[playerId] = stack;
}

function escrowOf(world: AuctionWorld, listingId: string): AuctionEscrow {
  const escrow = world.escrow[listingId];
  if (!escrow) throw new Error('auction_escrow_missing');
  return escrow;
}

function walletDelta(grade: SpiritStoneGrade, delta: number): AuctionWallet {
  const wallet = emptyWallet();
  wallet[grade] = delta;
  return wallet;
}

function recordReceipt(world: AuctionWorld, receipt: AuctionReceipt): void {
  world.receipts[receipt.requestId] = receipt;
  world.receiptOrder.push(receipt.requestId);
  while (world.receiptOrder.length > AUCTION_LIMITS.receiptLimit) {
    const evicted = world.receiptOrder.shift();
    if (evicted !== undefined) delete world.receipts[evicted];
  }
}

function approved(world: AuctionWorld, receipt: AuctionReceipt): AuctionResult {
  recordReceipt(world, receipt);
  return { ok: true, receipt, replay: false };
}

function replayOrConflict(world: AuctionWorld, command: AuctionCommand): AuctionResult | null {
  const prior = world.receipts[command.request.requestId];
  if (!prior) return null;
  if (prior.fingerprint === commandFingerprint(command)) return { ok: true, receipt: prior, replay: true };
  return fail('REQUEST_CONFLICT', '这次请求号已用于另一项操作，请刷新后重试。');
}

/* ---------------- 挂单 ---------------- */

function applyList(world: AuctionWorld, command: ListCommand, nowUtc: number): AuctionResult {
  const sellerId = command.request.owner;
  if (command.request.expectedRevision !== 0) {
    return fail('STALE_REVISION', '新挂单必须从版本 0 开始，请刷新后重试。');
  }
  if (!isValidId(command.listingId)) return fail('INVALID_REQUEST', '挂单编号无效，请刷新后重试。');
  if (Object.hasOwn(world.listings, command.listingId)) return fail('LISTING_EXISTS', '这个挂单编号已被占用，请重新上架。');
  if (!isValidItemKey(command.itemKey)) return fail('INVALID_ITEM', '物品标识无效，请刷新后重试。');
  if (!isValidCurrency(command.currency)) return fail('INVALID_CURRENCY', '只能使用下品、中品或上品灵石计价。');
  if (!isValidCount(command.count) || command.count > AUCTION_LIMITS.maxCountPerListing) {
    return fail('INVALID_QUANTITY', '数量必须是 1 至 ' + AUCTION_LIMITS.maxCountPerListing + ' 之间的整数。');
  }
  if (!isValidCount(command.unitPrice) || command.unitPrice > AUCTION_LIMITS.maxUnitPrice) {
    return fail('INVALID_PRICE', '单价必须是正整数且不超过 ' + AUCTION_LIMITS.maxUnitPrice + '。');
  }
  if (!isTimestamp(command.expiresAtUtc)) return fail('INVALID_WINDOW', '挂单到期时间无效，请刷新后重试。');
  const duration = command.expiresAtUtc - nowUtc;
  if (duration < AUCTION_LIMITS.minDurationMs || duration > AUCTION_LIMITS.maxDurationMs) {
    return fail('INVALID_WINDOW', '挂单时长必须在 1 分钟至 7 天之间。');
  }
  const gross = safeAmount(command.unitPrice, command.count);
  if (gross === null) return fail('OVERFLOW', '金额超出可结算范围，请降低单价或数量。');
  if (itemCountOf(world, sellerId, command.itemKey) < command.count) {
    return fail('INSUFFICIENT_ITEMS', '背包里的' + command.itemKey + '不足，无法寄售。');
  }
  const fee = listingFee(gross, AUCTION_FEE_POLICY);
  if (walletOf(world, sellerId)[command.currency] < fee) {
    return fail('INSUFFICIENT_FUNDS', '挂单费不足：需要 ' + fee + ' ' + stoneName(command.currency) + '。');
  }

  // 校验通过，开始写入：物品入托管 → 建挂单 → 扣挂单费进沉淀。
  writeItem(world, sellerId, command.itemKey, -command.count);
  const escrow: AuctionEscrow = {
    listingId: command.listingId, itemKey: command.itemKey, count: command.count, reservedAtUtc: nowUtc,
  };
  world.escrow[command.listingId] = escrow;
  world.listings[command.listingId] = {
    id: command.listingId, sellerId, itemKey: command.itemKey,
    count: command.count, remaining: command.count,
    unitPrice: command.unitPrice, currency: command.currency,
    status: 'active', revision: 1,
    createdAtUtc: nowUtc, expiresAtUtc: command.expiresAtUtc, buyerId: null,
  };
  writeWallet(world, sellerId, command.currency, -fee);
  writeSink(world, command.currency, fee);

  return approved(world, {
    requestId: command.request.requestId,
    fingerprint: commandFingerprint(command),
    command: 'list', listingId: command.listingId, actorId: sellerId, atUtc: nowUtc,
    listingRevision: 1, listingStatus: 'active',
    text: '已将' + command.itemKey + '×' + command.count + '寄售，单价' + command.unitPrice
      + stoneName(command.currency) + '，挂单费 ' + fee + stoneName(command.currency)
      + '；' + new Date(command.expiresAtUtc).toISOString() + ' 前可购买。',
    wallets: { [sellerId]: walletDelta(command.currency, -fee) },
    items: { [sellerId]: { [command.itemKey]: -command.count } },
    sink: walletDelta(command.currency, fee),
  });
}

/* ---------------- 购买 ---------------- */

function applyBuy(world: AuctionWorld, command: BuyCommand, nowUtc: number): AuctionResult {
  const listing = world.listings[command.listingId];
  if (!listing) return fail('LISTING_NOT_FOUND', '这个挂单不存在或已被清理。');
  if (listing.status !== 'active') return fail('LISTING_CLOSED', '这个挂单已经结束，不能再购买。');
  if (command.request.expectedRevision !== listing.revision) {
    return fail('STALE_REVISION', '挂单刚刚发生变化，请刷新后重试；本次未扣款。');
  }
  if (isExpiredAt(listing.expiresAtUtc, nowUtc)) {
    return fail('LISTING_EXPIRED', '这个挂单已到期，等待退回卖家；本次未扣款。');
  }
  const buyerId = command.request.owner;
  if (buyerId === listing.sellerId) return fail('SELF_PURCHASE', '不能购买自己寄售的物品。');
  if (!isValidCount(command.count)) return fail('INVALID_QUANTITY', '购买数量必须是正整数。');
  if (command.count > listing.remaining) {
    return fail('INVALID_QUANTITY', '挂单只剩 ' + listing.remaining + ' 件，不能多买。');
  }
  const gross = safeAmount(listing.unitPrice, command.count);
  if (gross === null) return fail('OVERFLOW', '金额超出可结算范围，请减少购买数量。');
  if (walletOf(world, buyerId)[listing.currency] < gross) {
    return fail('INSUFFICIENT_FUNDS', '灵石不足：需要 ' + gross + ' ' + stoneName(listing.currency) + '。');
  }
  const tax = saleTax(gross, AUCTION_FEE_POLICY);
  const credit = gross - tax;
  // 卖家收款也要防溢出：宁可整笔拒绝，也不让余额变成不可信的小数/非安全整数。
  if (!isStoneCount(walletOf(world, listing.sellerId)[listing.currency] + credit)) {
    return fail('OVERFLOW', '卖家余额已达上限，本次无法结算。');
  }

  // 校验通过：买家扣款 → 卖家实收 → 税进沉淀 → 托管放货 → 挂单推进一版。
  const escrow = escrowOf(world, listing.id);
  if (escrow.count < command.count) throw new Error('auction_escrow_underflow');
  writeWallet(world, buyerId, listing.currency, -gross);
  writeWallet(world, listing.sellerId, listing.currency, credit);
  writeSink(world, listing.currency, tax);
  escrow.count -= command.count;
  writeItem(world, buyerId, listing.itemKey, command.count);
  listing.remaining -= command.count;
  listing.revision += 1;
  if (listing.remaining === 0) {
    listing.status = 'sold';
    listing.buyerId = buyerId;
  }

  return approved(world, {
    requestId: command.request.requestId,
    fingerprint: commandFingerprint(command),
    command: 'buy', listingId: listing.id, actorId: buyerId, atUtc: nowUtc,
    listingRevision: listing.revision, listingStatus: listing.status,
    text: '买下' + listing.itemKey + '×' + command.count + '，付 ' + gross + stoneName(listing.currency)
      + '；卖家实收 ' + credit + stoneName(listing.currency) + '（成交税 ' + tax + '）。'
      + (listing.status === 'sold' ? '挂单已售罄。' : '挂单还剩 ' + listing.remaining + ' 件。'),
    wallets: {
      [buyerId]: walletDelta(listing.currency, -gross),
      [listing.sellerId]: walletDelta(listing.currency, credit),
    },
    items: { [buyerId]: { [listing.itemKey]: command.count } },
    sink: walletDelta(listing.currency, tax),
  });
}

/* ---------------- 撤销 / 到期 ---------------- */

function applyCancel(world: AuctionWorld, command: CancelCommand, nowUtc: number): AuctionResult {
  const actorId = command.request.owner;
  const listing = world.listings[command.listingId];
  if (!listing) return fail('LISTING_NOT_FOUND', '这个挂单不存在或已被清理。');
  if (listing.status !== 'active') return fail('LISTING_CLOSED', '这个挂单已经结束，无法撤销。');
  if (command.request.expectedRevision !== listing.revision) {
    return fail('STALE_REVISION', '挂单刚刚发生变化，请刷新后重试。');
  }
  if (actorId !== listing.sellerId) return fail('NOT_OWNER', '只有寄售人本人可以撤销挂单。');
  if (isExpiredAt(listing.expiresAtUtc, nowUtc)) {
    return fail('LISTING_EXPIRED', '这个挂单已到期，将由系统退回托管物品，不能撤销。');
  }
  const escrow = escrowOf(world, listing.id);
  const returned = escrow.count;
  escrow.count = 0;
  writeItem(world, listing.sellerId, listing.itemKey, returned);
  listing.status = 'cancelled';
  listing.revision += 1;

  return approved(world, {
    requestId: command.request.requestId,
    fingerprint: commandFingerprint(command),
    command: 'cancel', listingId: listing.id, actorId, atUtc: nowUtc,
    listingRevision: listing.revision, listingStatus: listing.status,
    text: '已撤销挂单，' + listing.itemKey + '×' + returned + ' 退回背包；挂单费不退。',
    wallets: {}, items: { [listing.sellerId]: { [listing.itemKey]: returned } },
    sink: emptyWallet(),
  });
}

function applyExpire(world: AuctionWorld, command: ExpireCommand, nowUtc: number): AuctionResult {
  if (command.request.owner !== AUCTION_SYSTEM_OWNER) {
    return fail('SYSTEM_ACTOR_REQUIRED', '到期结算只能由系统任务发起。');
  }
  const listing = world.listings[command.listingId];
  if (!listing) return fail('LISTING_NOT_FOUND', '这个挂单不存在或已被清理。');
  if (listing.status !== 'active') return fail('LISTING_CLOSED', '这个挂单已经结束，不会重复退款。');
  if (command.request.expectedRevision !== listing.revision) {
    return fail('STALE_REVISION', '挂单刚刚发生变化，请重新读取后再结算。');
  }
  if (!isExpiredAt(listing.expiresAtUtc, nowUtc)) return fail('LISTING_NOT_EXPIRED', '挂单尚未到期。');
  const escrow = escrowOf(world, listing.id);
  const returned = escrow.count;
  escrow.count = 0;
  writeItem(world, listing.sellerId, listing.itemKey, returned);
  listing.status = 'expired';
  listing.revision += 1;

  return approved(world, {
    requestId: command.request.requestId,
    fingerprint: commandFingerprint(command),
    command: 'expire', listingId: listing.id, actorId: AUCTION_SYSTEM_OWNER, atUtc: nowUtc,
    listingRevision: listing.revision, listingStatus: listing.status,
    text: '挂单到期，' + listing.itemKey + '×' + returned + ' 已退回卖家。',
    wallets: {}, items: { [listing.sellerId]: { [listing.itemKey]: returned } },
    sink: emptyWallet(),
  });
}

/* ---------------- 单一入口 ---------------- */

export function applyAuctionCommand(world: AuctionWorld, command: AuctionCommand, nowUtc: number): AuctionResult {
  if (!command || typeof command !== 'object' || !COMMANDS.has(command.type)) {
    return fail('INVALID_REQUEST', '未知的交易操作，请刷新后重试。');
  }
  const problem = requestProblem(command.request);
  if (problem) return problem;
  if (!isValidId(command.actorId) || command.actorId !== command.request.owner) {
    return fail('REQUEST_OWNER_MISMATCH', '请求执行者与本人不一致，请刷新后重试。');
  }
  const replayed = replayOrConflict(world, command);
  if (replayed) return replayed;
  if (!isTimestamp(nowUtc)) return fail('INVALID_REQUEST', '世界时间无效，无法结算。');

  switch (command.type) {
    case 'list': return applyList(world, command, nowUtc);
    case 'buy': return applyBuy(world, command, nowUtc);
    case 'cancel': return applyCancel(world, command, nowUtc);
    case 'expire': return applyExpire(world, command, nowUtc);
  }
}
