/**
 * AUC-TX-02 · 双玩家拍卖持久事务（一口价寄售）。
 *
 * 职责边界：
 * - **规则不住在这里**：所有校验与结算只调 `domain/auction/rules.ts`（AUC-TX-01 冻结的契约）。
 * - 本文件只负责「事务内 fresh-load → 调规则 → 一次性写回」：
 *   双方玩家行（钱包 + 物品）、挂单行、托管行、回执行、以及一条/两条私有事件。
 * - `BEGIN IMMEDIATE` + `busy_timeout` 由 driver 负责；任一写失败（含注入的 trigger 失败）
 *   由 `transaction()` 整笔回滚 —— 绝不出现「买家扣了钱、卖家没到账」。
 * - 到期按持久 UTC 判定，与 world tick / 离线冻结解耦；重复到期不会二次退款。
 *
 * ⚠️ 本仓储不是可重入事务：调用方不得把它包进自己的 `transaction()` 里。
 */
import type { GameEvent, Player, WorldState } from '../../domain/types.ts';
import type {
  AuctionCommand, AuctionFailure, AuctionFailureCode, AuctionListing, AuctionReceipt, AuctionResult,
  AuctionWallet, BuyCommand, CancelCommand, ExpireCommand, ListCommand,
} from '../../domain/auction/contracts.ts';
import {
  AUCTION_FEE_POLICY, AUCTION_SYSTEM_OWNER, auctionDict, createAuctionWorld, emptyWallet, listingFee,
  safeAmount, saleTax, stoneName,
} from '../../domain/auction/contracts.ts';
import type { BidCommand, BidListing, BidReceipt, BidWorld } from '../../domain/auction/bidding.ts';
import { applyBid, createBidWorld, openBidListing, settleBid } from '../../domain/auction/bidding.ts';
import { applyAuctionCommand } from '../../domain/auction/rules.ts';
import { auctionTradeableCount } from '../../domain/auction/listings.ts';
import { AUCTION_NPC_RULES, auctionNpcBudgetDay } from '../../domain/auction/npc-shoppers.ts';
import {
  AUCTION_NPC_BID_RULES, bidCap, chooseDeterministic, decisionCap, gradeBudget, legalBidOptions,
  npcBidderRoster, npcMaxPrice, type NpcBidder,
} from '../../domain/auction/npc-bidders.ts';
import { extendBidDeadline } from '../../domain/data/auction-policy.ts';
import { renderNpcBidLine } from '../../domain/auction/bid-voice.ts';
import type { SpiritStoneGrade } from '../../domain/data/spirit-stones.ts';
import { changeStones, stoneBalance } from '../../domain/stone-wallet.ts';
import { addItem, removeItem } from '../../domain/store.ts';
import { getDb, transaction } from '../driver.ts';
import { auctionAtomic } from './auction-atomic.ts';
import { FAIR_RULES, fairRoster } from '../../domain/auction/fair.ts';
import { appendEventsWithIds } from './event-repo.ts';
import { loadPlayerById, savePlayer } from './player-repo.ts';

const fail = (code: AuctionFailureCode, message: string): AuctionFailure => ({ ok: false, code, message });

export interface AuctionRequestInput {
  /** 服务端会话认定的执行者；必须与操作本人一致。 */
  actorId: string;
  requestId: string;
  /** 乐观并发版本；`list` 必须为 0，其余必须等于当前 revision。 */
  expectedRevision: number;
}

export interface ListAuctionInput extends AuctionRequestInput {
  listingId: string;
  itemKey: string;
  count: number;
  unitPrice: number;
  currency: SpiritStoneGrade;
  expiresAtUtc: number;
}

export interface BuyAuctionInput extends AuctionRequestInput {
  listingId: string;
  count: number;
}

export interface CancelAuctionInput extends AuctionRequestInput {
  listingId: string;
}

/* ---------------- 行 ↔ 领域对象 ---------------- */

interface ListingRowShape {
  id: string; seller_id: string; item_key: string;
  total_count: number; remaining: number; unit_price: number;
  currency: string; status: string; revision: number;
  created_at_utc: number; expires_at_utc: number; buyer_id: string | null;
}

function listingRow(id: string): ListingRowShape | null {
  const row = getDb().prepare('SELECT * FROM auction_listings WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row['id']), seller_id: String(row['seller_id']), item_key: String(row['item_key']),
    total_count: Number(row['total_count']), remaining: Number(row['remaining']),
    unit_price: Number(row['unit_price']), currency: String(row['currency']),
    status: String(row['status']), revision: Number(row['revision']),
    created_at_utc: Number(row['created_at_utc']), expires_at_utc: Number(row['expires_at_utc']),
    buyer_id: row['buyer_id'] === null || row['buyer_id'] === undefined ? null : String(row['buyer_id']),
  };
}

function listingOf(row: ListingRowShape): AuctionListing {
  return {
    id: row.id, sellerId: row.seller_id, itemKey: row.item_key,
    count: row.total_count, remaining: row.remaining,
    unitPrice: row.unit_price, currency: row.currency as SpiritStoneGrade,
    status: row.status as AuctionListing['status'], revision: row.revision,
    createdAtUtc: row.created_at_utc, expiresAtUtc: row.expires_at_utc, buyerId: row.buyer_id,
  };
}

function writeListing(world: ReturnType<typeof createAuctionWorld>, id: string): void {
  const listing = world.listings[id];
  if (!listing) throw new Error('auction_listing_missing:' + id);
  getDb().prepare(`
    INSERT INTO auction_listings (
      id, seller_id, item_key, total_count, remaining, unit_price, currency, status,
      revision, created_at_utc, expires_at_utc, buyer_id
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET
      remaining=excluded.remaining, status=excluded.status, revision=excluded.revision, buyer_id=excluded.buyer_id
  `).run(
    listing.id, listing.sellerId, listing.itemKey, listing.count, listing.remaining,
    listing.unitPrice, listing.currency, listing.status, listing.revision,
    listing.createdAtUtc, listing.expiresAtUtc, listing.buyerId,
  );
  const escrow = world.escrow[id];
  if (!escrow) throw new Error('auction_escrow_missing:' + id);
  getDb().prepare(`
    INSERT INTO auction_escrow (listing_id, item_key, count, reserved_at_utc) VALUES (?,?,?,?)
    ON CONFLICT(listing_id) DO UPDATE SET count=excluded.count, item_key=excluded.item_key
  `).run(escrow.listingId, escrow.itemKey, escrow.count, escrow.reservedAtUtc);
}

function receiptFromRow(row: Record<string, unknown>): AuctionReceipt {
  return {
    requestId: String(row['request_id']),
    fingerprint: String(row['fingerprint']),
    command: String(row['command']) as AuctionCommand['type'],
    listingId: String(row['listing_id']),
    actorId: String(row['actor_id']),
    atUtc: Number(row['at_utc']),
    listingRevision: Number(row['listing_revision']),
    listingStatus: String(row['listing_status']) as AuctionListing['status'],
    text: String(row['text']),
    wallets: JSON.parse(String(row['wallets_json'])) as Record<string, AuctionWallet>,
    items: JSON.parse(String(row['items_json'])) as Record<string, Record<string, number>>,
    sink: JSON.parse(String(row['sink_json'])) as AuctionWallet,
  };
}

/** 先查回执：同 requestId 的重发必须回放原回执，绝不进入第二次结算。 */
export function auctionReceiptOf(requestId: string): AuctionReceipt | null {
  const row = getDb().prepare('SELECT * FROM auction_receipts WHERE request_id = ?').get(requestId) as
    | Record<string, unknown>
    | undefined;
  return row ? receiptFromRow(row) : null;
}

function writeReceipt(receipt: AuctionReceipt): void {
  getDb().prepare(`
    INSERT INTO auction_receipts (
      request_id, fingerprint, command, listing_id, actor_id, at_utc,
      listing_revision, listing_status, text, wallets_json, items_json, sink_json
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    receipt.requestId, receipt.fingerprint, receipt.command, receipt.listingId, receipt.actorId, receipt.atUtc,
    receipt.listingRevision, receipt.listingStatus, receipt.text,
    JSON.stringify(receipt.wallets), JSON.stringify(receipt.items), JSON.stringify(receipt.sink),
  );
}

/* ---------------- 玩家钱物适配（唯一读写口） ---------------- */

function walletOfPlayer(p: Player): AuctionWallet {
  return { low: stoneBalance(p, 'low'), mid: stoneBalance(p, 'mid'), high: stoneBalance(p, 'high') };
}

/** 托管与领域投影共用转让限制，不能由直调持久入口绕过书册绑定。 */
function tradeableCount(p: Player, name: string): number {
  return auctionTradeableCount(p, name);
}

function tradeableItems(p: Player): Record<string, number> {
  const out = auctionDict<number>();
  for (const stack of p.items) {
    if (!stack || stack.quest !== undefined) continue;
    if (!Number.isSafeInteger(stack.n) || stack.n <= 0) continue;
    const count = tradeableCount(p, stack.name);
    if (count > 0) out[stack.name] = count;
  }
  return out;
}

function writeWallet(p: Player, target: AuctionWallet): void {
  const current = walletOfPlayer(p);
  const delta: Partial<Record<SpiritStoneGrade, number>> = {};
  for (const grade of ['low', 'mid', 'high'] as const) {
    if (target[grade] !== current[grade]) delta[grade] = target[grade] - current[grade];
  }
  if (!changeStones(p, delta)) throw new Error('auction_wallet_write:' + p.id);
}

function writeItemCount(p: Player, name: string, want: number): void {
  const have = tradeableCount(p, name);
  if (want === have) return;
  if (want > have) { addItem(p, name, want - have); return; }
  if (!removeItem(p, name, have - want)) throw new Error('auction_item_write:' + p.id);
}

/**
 * 规则算完后的**唯一写回口**：钱包 + 本次涉及的那一个物品键。
 * 只写受影响的物品键（不能按全部键写：卖光后键会消失，反而漏掉扣除）。
 */
function commitPlayer(p: Player, world: ReturnType<typeof createAuctionWorld>, itemKey: string): void {
  const wallet = world.wallets[p.id];
  if (wallet) writeWallet(p, wallet);
  writeItemCount(p, itemKey, world.inventory[p.id]?.[itemKey] ?? 0);
}

/* ---------------- 事务内组装世界切片 ---------------- */

interface Slice {
  world: ReturnType<typeof createAuctionWorld>;
  players: Map<string, Player>;
}

function loadSlice(requestId: string, listingIds: readonly string[], playerIds: readonly string[]): Slice {
  const world = createAuctionWorld();
  for (const id of listingIds) {
    const row = listingRow(id);
    if (!row) continue;
    world.listings[id] = listingOf(row);
    const escrow = getDb().prepare('SELECT * FROM auction_escrow WHERE listing_id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (escrow) {
      world.escrow[id] = {
        listingId: String(escrow['listing_id']), itemKey: String(escrow['item_key']),
        count: Number(escrow['count']), reservedAtUtc: Number(escrow['reserved_at_utc']),
      };
    }
  }
  const players = new Map<string, Player>();
  for (const playerId of playerIds) {
    const p = loadPlayerById(playerId);
    if (!p) continue;
    players.set(playerId, p);
    world.wallets[playerId] = walletOfPlayer(p);
    world.inventory[playerId] = tradeableItems(p);
  }
  const prior = auctionReceiptOf(requestId);
  if (prior) { world.receipts[requestId] = prior; world.receiptOrder.push(requestId); }
  return { world, players };
}

function privateEvent(text: string, actor: string, loc: string | undefined): GameEvent {
  return { t: 'sys', text, actor, loc, audience: 'self' };
}

function eventIds(w: WorldState, events: GameEvent[]): number[] {
  return appendEventsWithIds(w, events).ids;
}

/* ---------------- 四个写入口 ---------------- */

/** 上架：物品离开背包进入托管，挂单费进系统沉淀。 */
export function listAuctionItem(w: WorldState, input: ListAuctionInput, nowUtc = Date.now()): AuctionResult {
  const command: ListCommand = {
    type: 'list',
    request: { requestId: input.requestId, owner: input.actorId, expectedRevision: input.expectedRevision },
    actorId: input.actorId, listingId: input.listingId, itemKey: input.itemKey,
    count: input.count, unitPrice: input.unitPrice, currency: input.currency, expiresAtUtc: input.expiresAtUtc,
  };
  return transaction(() => {
    const { world, players } = loadSlice(input.requestId, [input.listingId], [input.actorId]);
    const result = applyAuctionCommand(world, command, nowUtc);
    if (!result.ok || result.replay) return result;
    const seller = players.get(input.actorId);
    if (!seller) return fail('INVALID_REQUEST', '寄售人不存在，请刷新后重试。');
    commitPlayer(seller, world, input.itemKey);
    savePlayer(seller);
    writeListing(world, input.listingId);
    writeReceipt(result.receipt);
    eventIds(w, [privateEvent(result.receipt.text, seller.id, seller.loc)]);
    return result;
  }, true);
}

/**
 * 购买：事务内 fresh-load 买卖双方 + 挂单 + 托管 + 回执。
 * 并发下 `BEGIN IMMEDIATE` 串行化：后到者读到 sold/remaining 后按规则拒绝，绝不双卖。
 */
export function buyAuctionListing(w: WorldState, input: BuyAuctionInput, nowUtc = Date.now()): AuctionResult {
  const command: BuyCommand = {
    type: 'buy',
    request: { requestId: input.requestId, owner: input.actorId, expectedRevision: input.expectedRevision },
    actorId: input.actorId, listingId: input.listingId, count: input.count,
  };
  return transaction(() => {
    const row = listingRow(input.listingId);
    const playerIds = row ? [input.actorId, row.seller_id] : [input.actorId];
    const { world, players } = loadSlice(input.requestId, [input.listingId], playerIds);
    const result = applyAuctionCommand(world, command, nowUtc);
    if (!result.ok || result.replay) return result;
    if (!row) throw new Error('auction_listing_row_missing:' + input.listingId);
    const buyer = players.get(input.actorId);
    if (!buyer) return fail('INVALID_REQUEST', '买家不存在，请刷新后重试。');
    const seller = players.get(row.seller_id);
    if (!seller) throw new Error('auction_seller_missing:' + row.seller_id);
    // 先写买家再写卖家：任一写失败（含注入 trigger）必须整笔回滚。
    commitPlayer(buyer, world, row.item_key);
    savePlayer(buyer);
    commitPlayer(seller, world, row.item_key);
    savePlayer(seller);
    writeListing(world, input.listingId);
    writeReceipt(result.receipt);
    const credit = result.receipt.wallets[seller.id]?.[row.currency as SpiritStoneGrade] ?? 0;
    const tax = result.receipt.sink[row.currency as SpiritStoneGrade];
    eventIds(w, [
      privateEvent(result.receipt.text, buyer.id, buyer.loc),
      privateEvent('你的寄售成交：' + row.item_key + '×' + input.count + '，实收 ' + credit
        + stoneName(row.currency as SpiritStoneGrade) + '（成交税 ' + tax + '）。', seller.id, seller.loc),
    ]);
    return result;
  }, true);
}

/** 撤销：剩余托管退回卖家；挂单费不退。到期后只能走系统到期退款。 */
export function cancelAuctionListing(w: WorldState, input: CancelAuctionInput, nowUtc = Date.now()): AuctionResult {
  const command: CancelCommand = {
    type: 'cancel',
    request: { requestId: input.requestId, owner: input.actorId, expectedRevision: input.expectedRevision },
    actorId: input.actorId, listingId: input.listingId,
  };
  return transaction(() => {
    const { world, players } = loadSlice(input.requestId, [input.listingId], [input.actorId]);
    const result = applyAuctionCommand(world, command, nowUtc);
    if (!result.ok || result.replay) return result;
    const seller = players.get(input.actorId);
    if (!seller) return fail('INVALID_REQUEST', '寄售人不存在，请刷新后重试。');
    const row = listingRow(input.listingId);
    if (!row) throw new Error('auction_listing_row_missing:' + input.listingId);
    commitPlayer(seller, world, row.item_key);
    savePlayer(seller);
    writeListing(world, input.listingId);
    writeReceipt(result.receipt);
    eventIds(w, [privateEvent(result.receipt.text, seller.id, seller.loc)]);
    return result;
  }, true);
}

export interface AuctionExpiryReport {
  expired: string[];
  results: AuctionResult[];
  /** 本批之后仍未处理的到期挂单数（有界批处理：不会一次扫爆）。 */
  remaining: number;
}

/**
 * 到期 worker：一次事务内处理**至多 `limit` 条**到期挂单。
 * 已结算的挂单不在候选里；同一挂单重复调用只可能命中一次，绝不二次退款。
 * 任一条写入失败 ⇒ 整批回滚（不做半结算），下一轮重试。
 */
export function expireDueAuctions(w: WorldState, nowUtc = Date.now(), limit = 50): AuctionExpiryReport {
  const expired: string[] = [];
  const results: AuctionResult[] = [];
  const max = Math.min(200, Math.max(1, Math.trunc(limit) || 50));
  let remaining = 0;
  transaction(() => {
    // 候选在事务内取：拿到的就是本次 BEGIN IMMEDIATE 之后的一致快照。
    const rows = getDb().prepare(
      "SELECT id, seller_id, revision FROM auction_listings WHERE status = 'active' AND expires_at_utc <= ? ORDER BY expires_at_utc, id LIMIT ?",
    ).all(nowUtc, max) as Array<Record<string, unknown>>;
    for (const row of rows) {
      const listingId = String(row['id']);
      const sellerId = String(row['seller_id']);
      const revision = Number(row['revision']);
      const command: ExpireCommand = {
        type: 'expire',
        request: {
          requestId: 'expire:' + listingId + ':' + revision,
          owner: AUCTION_SYSTEM_OWNER, expectedRevision: revision,
        },
        actorId: AUCTION_SYSTEM_OWNER, listingId,
      };
      const { world, players } = loadSlice(command.request.requestId, [listingId], [sellerId]);
      const result = applyAuctionCommand(world, command, nowUtc);
      results.push(result);
      if (!result.ok) continue;
      const stored = listingRow(listingId);
      if (!stored) throw new Error('auction_listing_row_missing:' + listingId);
      const seller = players.get(sellerId);
      if (!seller) throw new Error('auction_seller_missing:' + sellerId);
      commitPlayer(seller, world, stored.item_key);
      savePlayer(seller);
      writeListing(world, listingId);
      writeReceipt(result.receipt);
      eventIds(w, [privateEvent(result.receipt.text, seller.id, seller.loc)]);
      expired.push(listingId);
    }
    remaining = Number((getDb().prepare(
      "SELECT COUNT(*) AS n FROM auction_listings WHERE status = 'active' AND expires_at_utc <= ?",
    ).get(nowUtc) as { n: number }).n);
  }, true);
  return { expired, results, remaining };
}

/* ---------------- 坊市 NPC 抢购（规则预算，不动玩家钱包） ---------------- */

export interface AuctionNpcBudgetRow { spentLow: number; purchases: number }

export type NpcPurchaseCode =
  'LISTING_NOT_FOUND' | 'LISTING_CLOSED' | 'LISTING_EXPIRED' | 'NPC_PRICE_CAP' | 'NPC_BUDGET_EXHAUSTED';

export interface NpcPurchaseReport {
  ok: boolean;
  code?: NpcPurchaseCode;
  message?: string;
  text?: string;
  receipt?: AuctionReceipt;
  /** [卖家私信, 坊市场景台词] 的真实事件 id（AI 润色只许改后者的展示文本）。 */
  eventIds?: number[];
}

export interface NpcPurchaseInput {
  listingId: string;
  npcId: string;
  npcName: string;
  /** 规则层已渲染好的台词（AI 关闭时即最终文本）。 */
  text: string;
  nowUtc: number;
}

/** 读一位 NPC 当天的规则预算（只读；真正的检查在同一事务里再做一次）。 */
export function auctionNpcBudgetOf(npcId: string, day: string): AuctionNpcBudgetRow {
  const row = getDb().prepare('SELECT spent_low, purchases FROM auction_npc_budgets WHERE npc_id = ? AND day = ?')
    .get(npcId, day) as Record<string, unknown> | undefined;
  return { spentLow: Number(row?.['spent_low'] ?? 0), purchases: Number(row?.['purchases'] ?? 0) };
}

const npcFail = (code: NpcPurchaseCode, message: string): NpcPurchaseReport => ({ ok: false, code, message });

/**
 * NPC 买下一件在售挂单的**全部剩余**。
 *
 * - 与玩家购买共用同一张挂单/托管/回执与 `BEGIN IMMEDIATE`：谁先提交谁赢；
 * - 卖家真实到账（扣同一笔成交税），NPC 不写玩家背包、不扣玩家钱包；
 * - 预算检查与扣减在同一事务里，超出日上限一律不成交。
 */
export function buyAuctionListingForNpc(w: WorldState, input: NpcPurchaseInput): NpcPurchaseReport {
  const day = auctionNpcBudgetDay(input.nowUtc);
  return transaction(() => {
    const row = listingRow(input.listingId);
    if (!row) return npcFail('LISTING_NOT_FOUND', '这个挂单不存在。');
    if (row.status !== 'active') return npcFail('LISTING_CLOSED', '这个挂单已经结束。');
    if (input.nowUtc >= row.expires_at_utc) return npcFail('LISTING_EXPIRED', '这个挂单已到期。');
    if (row.currency !== 'low' || row.unit_price > AUCTION_NPC_RULES.unitPriceCapLow) {
      return npcFail('NPC_PRICE_CAP', '这个价超出了坊市散修的承受范围。');
    }
    const cost = row.unit_price * row.remaining;
    if (!Number.isSafeInteger(cost)) return npcFail('NPC_PRICE_CAP', '金额超出可结算范围。');
    const budget = auctionNpcBudgetOf(input.npcId, day);
    if (budget.purchases >= AUCTION_NPC_RULES.dailyPurchases
      || budget.spentLow + cost > AUCTION_NPC_RULES.dailyBudgetLow) {
      return npcFail('NPC_BUDGET_EXHAUSTED', '坊市散修今日的钱袋空了。');
    }

    /* ★ D-323：全服每日铸币上限（一口价抢购与竞价合并计算）。 */
    if (auctionNpcMintTotal(day, 'low') + cost > AUCTION_NPC_BID_RULES.globalMintCapPerDay.low) {
      return npcFail('NPC_BUDGET_EXHAUSTED', '坊市今日的钱袋空了。');
    }
    const seller = loadPlayerById(row.seller_id);
    if (!seller) throw new Error('auction_seller_missing:' + row.seller_id);
    const tax = saleTax(cost, AUCTION_FEE_POLICY);
    const credit = cost - tax;

    // 卖家钱包 + 挂单/托管 + 回执 + 事件 + 预算扣减，同一事务。
    writeWallet(seller, {
      ...walletOfPlayer(seller),
      low: walletOfPlayer(seller).low + credit,
    });
    savePlayer(seller);
    const receipt: AuctionReceipt = {
      requestId: 'npc:' + row.id + ':' + row.revision,
      fingerprint: 'npc|' + row.id + '|' + row.revision + '|' + input.npcId,
      command: 'buy',
      listingId: row.id,
      actorId: input.npcId,
      atUtc: input.nowUtc,
      listingRevision: row.revision + 1,
      listingStatus: 'sold',
      text: input.text,
      wallets: { [row.seller_id]: { low: credit, mid: 0, high: 0 } },
      items: {},
      sink: { low: tax, mid: 0, high: 0 },
    };
    getDb().prepare(`
      UPDATE auction_listings SET remaining = 0, status = 'sold', revision = ?, buyer_id = ? WHERE id = ?
    `).run(row.revision + 1, input.npcId, row.id);
    getDb().prepare('UPDATE auction_escrow SET count = 0 WHERE listing_id = ?').run(row.id);
    writeReceipt(receipt);
    /* 一口价抢购同样是“凭空额度”：记入铸币台账，供审计与全服上限使用。 */
    writeNpcMint({
      listingId: row.id, npcKey: input.npcId, currency: 'low', amount: cost, credit, tax, day, atUtc: input.nowUtc,
    });
    getDb().prepare(`
      INSERT INTO auction_npc_budgets (npc_id, day, spent_low, purchases) VALUES (?,?,?,1)
      ON CONFLICT(npc_id, day) DO UPDATE SET spent_low = spent_low + excluded.spent_low, purchases = purchases + 1
    `).run(input.npcId, day, cost);
    const ids = eventIds(w, [
      privateEvent('坊市里的' + input.npcName + '买走了你的寄售：' + row.item_key + '×' + row.remaining
        + '，实收 ' + credit + '下品灵石（成交税 ' + tax + '）。', seller.id, seller.loc),
      {
        t: 'say', text: input.text, loc: 'yj_jie', speaker: input.npcName,
        npcId: input.npcId, audience: 'scene',
      } as GameEvent,
    ]);
    return { ok: true, text: input.text, receipt, eventIds: ids };
  }, true);
}

/* ---------------- 只读查询（给后续页面/审计用） ---------------- */

export function loadAuctionListing(id: string): AuctionListing | null {
  const row = listingRow(id);
  return row ? listingOf(row) : null;
}

/** 在售挂单（含托管数量校验用），按到期时间升序。 */
export function listActiveAuctions(nowUtc = Date.now()): AuctionListing[] {
  const rows = getDb().prepare(
    "SELECT * FROM auction_listings WHERE status = 'active' AND expires_at_utc > ? ORDER BY expires_at_utc, id",
  ).all(nowUtc) as Array<Record<string, unknown>>;
  return rows.map(row => listingOf({
    id: String(row['id']), seller_id: String(row['seller_id']), item_key: String(row['item_key']),
    total_count: Number(row['total_count']), remaining: Number(row['remaining']),
    unit_price: Number(row['unit_price']), currency: String(row['currency']),
    status: String(row['status']), revision: Number(row['revision']),
    created_at_utc: Number(row['created_at_utc']), expires_at_utc: Number(row['expires_at_utc']),
    buyer_id: row['buyer_id'] === null || row['buyer_id'] === undefined ? null : String(row['buyer_id']),
  }));
}

/** 全量挂单（视图用）：按创建时间倒序；数量小，alpha 阶段不做分页。 */
export function listAuctionsForView(): AuctionListing[] {
  const rows = getDb().prepare('SELECT * FROM auction_listings ORDER BY created_at_utc DESC, id DESC').all() as Array<Record<string, unknown>>;
  return rows.map(row => listingOf({
    id: String(row['id']), seller_id: String(row['seller_id']), item_key: String(row['item_key']),
    total_count: Number(row['total_count']), remaining: Number(row['remaining']),
    unit_price: Number(row['unit_price']), currency: String(row['currency']),
    status: String(row['status']), revision: Number(row['revision']),
    created_at_utc: Number(row['created_at_utc']), expires_at_utc: Number(row['expires_at_utc']),
    buyer_id: row['buyer_id'] === null || row['buyer_id'] === undefined ? null : String(row['buyer_id']),
  }));
}

/** 系统沉淀：挂单费 + 成交税；由回执汇总得出（回执是唯一真相）。 */
export function auctionSinkTotals(): AuctionWallet {
  const rows = [
    ...getDb().prepare('SELECT sink_json FROM auction_receipts').all() as Array<Record<string, unknown>>,
    ...getDb().prepare('SELECT sink_json FROM auction_bid_receipts').all() as Array<Record<string, unknown>>,
  ];
  const total: AuctionWallet = { low: 0, mid: 0, high: 0 };
  for (const row of rows) {
    const sink = JSON.parse(String(row['sink_json'])) as AuctionWallet;
    for (const grade of ['low', 'mid', 'high'] as const) total[grade] += sink[grade];
  }
  return total;
}

/* ================= ★ AUC-02-B：真竞价持久化 ================= */

export interface OpenBidAuctionInput extends AuctionRequestInput {
  listingId: string;
  itemKey: string;
  count: number;
  startPrice: number;
  currency: SpiritStoneGrade;
  /** 竞价时长（毫秒）；截止时间由服务端按 now + duration 计算。 */
  durationMs: number;
}

export interface PlaceBidInput extends AuctionRequestInput {
  listingId: string;
  amount: number;
}

export type BidReceiptKind = 'open' | 'bid' | 'sold' | 'no_bids';

export interface BidStoredReceipt {
  requestId: string; fingerprint: string; kind: BidReceiptKind;
  listingId: string; bidderId: string | null; amount: number;
  previousBidderId: string | null; refunded: number; atUtc: number;
  listingRevision: number; listingStatus: BidListing['status'];
  endsAtUtc: number; extended: boolean; text: string;
  wallets: Record<string, AuctionWallet>; items: Record<string, Record<string, number>>; sink: AuctionWallet;
}

export type BidRepositoryOutcome =
  | { ok: true; receipt: BidStoredReceipt; replay: boolean; npcVoice?: NpcVoiceMeta }
  | { ok: false; code: AuctionFailureCode; message: string };

interface BidListingRow {
  id: string; seller_id: string; item_key: string; total_count: number;
  currency: string; start_price: number; highest_bid: number | null; highest_bidder_id: string | null;
  status: string; revision: number; created_at_utc: number; ends_at_utc: number; extensions: number;
}

function bidListingRow(id: string): BidListingRow | null {
  const row = getDb().prepare('SELECT * FROM auction_bid_listings WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row['id']), seller_id: String(row['seller_id']), item_key: String(row['item_key']),
    total_count: Number(row['total_count']), currency: String(row['currency']),
    start_price: Number(row['start_price']),
    highest_bid: row['highest_bid'] === null || row['highest_bid'] === undefined ? null : Number(row['highest_bid']),
    highest_bidder_id: row['highest_bidder_id'] === null || row['highest_bidder_id'] === undefined ? null : String(row['highest_bidder_id']),
    status: String(row['status']), revision: Number(row['revision']),
    created_at_utc: Number(row['created_at_utc']), ends_at_utc: Number(row['ends_at_utc']),
    extensions: Number(row['extensions']),
  };
}

function bidListingOf(row: BidListingRow): BidListing {
  return {
    id: row.id, sellerId: row.seller_id, itemKey: row.item_key, count: row.total_count,
    currency: row.currency as SpiritStoneGrade, mode: 'bid', startPrice: row.start_price,
    highestBid: row.highest_bid, highestBidderId: row.highest_bidder_id,
    status: row.status as BidListing['status'], revision: row.revision,
    createdAtUtc: row.created_at_utc, endsAtUtc: row.ends_at_utc, extensions: row.extensions,
  };
}

function bidReceiptFromRow(row: Record<string, unknown>): BidStoredReceipt {
  return {
    requestId: String(row['request_id']), fingerprint: String(row['fingerprint']),
    kind: String(row['kind']) as BidReceiptKind, listingId: String(row['listing_id']),
    bidderId: row['bidder_id'] === null || row['bidder_id'] === undefined ? null : String(row['bidder_id']),
    amount: Number(row['amount']),
    previousBidderId: row['previous_bidder_id'] === null || row['previous_bidder_id'] === undefined
      ? null : String(row['previous_bidder_id']),
    refunded: Number(row['refunded']), atUtc: Number(row['at_utc']),
    listingRevision: Number(row['listing_revision']),
    listingStatus: String(row['listing_status']) as BidListing['status'],
    endsAtUtc: 0, extended: false, text: String(row['text']),
    wallets: JSON.parse(String(row['wallets_json'])) as Record<string, AuctionWallet>,
    items: JSON.parse(String(row['items_json'])) as Record<string, Record<string, number>>,
    sink: JSON.parse(String(row['sink_json'])) as AuctionWallet,
  };
}

export function auctionBidReceiptOf(requestId: string): BidStoredReceipt | null {
  const row = getDb().prepare('SELECT * FROM auction_bid_receipts WHERE request_id = ?').get(requestId) as
    | Record<string, unknown>
    | undefined;
  return row ? bidReceiptFromRow(row) : null;
}

function writeBidReceipt(receipt: BidStoredReceipt): void {
  getDb().prepare(`
    INSERT INTO auction_bid_receipts (
      request_id, fingerprint, kind, listing_id, bidder_id, amount, previous_bidder_id, refunded,
      at_utc, listing_revision, listing_status, text, wallets_json, items_json, sink_json
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    receipt.requestId, receipt.fingerprint, receipt.kind, receipt.listingId, receipt.bidderId,
    receipt.amount, receipt.previousBidderId, receipt.refunded, receipt.atUtc,
    receipt.listingRevision, receipt.listingStatus, receipt.text,
    JSON.stringify(receipt.wallets), JSON.stringify(receipt.items), JSON.stringify(receipt.sink),
  );
}

function loadBidWorld(listingId: string, playerIds: readonly string[]): {
  world: BidWorld; players: Map<string, Player>;
} {
  const world = createBidWorld();
  const row = bidListingRow(listingId);
  if (row) world.listings[listingId] = bidListingOf(row);
  const held = getDb().prepare('SELECT * FROM auction_bid_escrow WHERE listing_id = ?').get(listingId) as
    | Record<string, unknown>
    | undefined;
  if (held) {
    world.escrow[listingId] = {
      listingId, bidderId: String(held['bidder_id']), amount: Number(held['amount']),
    };
  }
  const players = new Map<string, Player>();
  for (const id of playerIds) {
    if (!id || players.has(id)) continue;
    const p = loadPlayerById(id);
    if (!p) {
      if (id.startsWith('fair-system:')) { world.wallets[id] = emptyWallet(); world.inventory[id] = {}; }
      continue;
    }
    players.set(id, p);
    world.wallets[id] = walletOfPlayer(p);
    world.inventory[id] = tradeableItems(p);
  }
  world.sink = auctionSinkTotals();
  return { world, players };
}

function applyWalletDeltas(players: Map<string, Player>, deltas: Record<string, AuctionWallet>, listingId?:string, nowUtc=Date.now()): void {
  for (const [id, delta] of Object.entries(deltas)) {
    const p = players.get(id);
    if (!p && id.startsWith('fair-system:')) {
      const fairId=id.slice('fair-system:'.length);
      const lot=listingId?fairLotContext(listingId):null;
      if(!lot||lot.fair_id!==fairId)throw new Error('fair_system_credit_without_lot');
      for(const grade of ['low','mid','high'] as const) if(delta[grade]) getDb().prepare(
        "INSERT INTO auction_fair_ledger(fair_id,lot_seq,kind,currency,amount,at_utc) VALUES (?,?,'system_proceeds',?,?,?)"
      ).run(fairId,lot.seq,grade,delta[grade],nowUtc);
      continue;
    }
    if (!p) throw new Error('auction_bidder_missing:' + id);
    const target = walletOfPlayer(p);
    for (const grade of ['low', 'mid', 'high'] as const) target[grade] += delta[grade];
    writeWallet(p, target);
    savePlayer(p);
  }
}

function persistBidListing(id: string, listing: BidListing): void {
  getDb().prepare(`
    INSERT INTO auction_bid_listings (
      id, seller_id, item_key, total_count, currency, start_price, highest_bid, highest_bidder_id,
      status, revision, created_at_utc, ends_at_utc, extensions
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET
      highest_bid=excluded.highest_bid, highest_bidder_id=excluded.highest_bidder_id,
      status=excluded.status, revision=excluded.revision,
      ends_at_utc=excluded.ends_at_utc, extensions=excluded.extensions
  `).run(
    listing.id, listing.sellerId, listing.itemKey, listing.count, listing.currency, listing.startPrice,
    listing.highestBid, listing.highestBidderId, listing.status, listing.revision,
    listing.createdAtUtc, listing.endsAtUtc, listing.extensions,
  );
}

function writeBidEscrow(listingId: string, bidderId: string, amount: number, nowUtc: number): void {
  getDb().prepare(`
    INSERT INTO auction_bid_escrow (listing_id, bidder_id, amount, reserved_at_utc) VALUES (?,?,?,?)
    ON CONFLICT(listing_id) DO UPDATE SET bidder_id=excluded.bidder_id, amount=excluded.amount
  `).run(listingId, bidderId, amount, nowUtc);
}

function clearBidEscrow(listingId: string): void {
  getDb().prepare('DELETE FROM auction_bid_escrow WHERE listing_id = ?').run(listingId);
}

function persistBidItems(world: BidWorld, receipt: BidStoredReceipt): void {
  for (const [playerId, stack] of Object.entries(receipt.items)) {
    const p = loadPlayerById(playerId);
    if (!p && playerId.startsWith('fair-system:')) continue;
    if (!p) throw new Error('auction_item_player_missing:' + playerId);
    for (const [itemKey, delta] of Object.entries(stack)) {
      const want = world.inventory[playerId]?.[itemKey] ?? 0;
      if (!Number.isSafeInteger(delta)) throw new Error('auction_item_delta_invalid');
      writeItemCount(p, itemKey, want);
      savePlayer(p);
    }
  }
}

function bidEvent(w: WorldState, events: GameEvent[]): number[] {
  return eventIds(w, events);
}

const bidFail = (code: AuctionFailureCode, message: string): BidRepositoryOutcome => ({ ok: false, code, message });

/**
 * 竞价写事务必须是 `BEGIN IMMEDIATE`：
 * 先读后写（DEFERRED）在并发下会直接 `database is locked`，而不会按 busy_timeout 等待。
 */
function bidTransaction<T>(fn: () => T): T {
  return auctionAtomic(fn);
}

/** 开一场竞价：扣挂单费、物品进托管、落挂单 + 托管 + 回执。 */
export function openAuctionBid(w: WorldState, input: OpenBidAuctionInput, nowUtc = Date.now()): BidRepositoryOutcome {
  const fingerprint = ['open', input.actorId, input.listingId, input.itemKey, String(input.count),
    String(input.startPrice), input.currency, String(input.durationMs)].join('|');
  return bidTransaction(() => {
    const prior = auctionBidReceiptOf(input.requestId);
    if (prior) {
      return prior.fingerprint === fingerprint
        ? { ok: true, receipt: prior, replay: true }
        : bidFail('REQUEST_CONFLICT', '这次请求号已用于另一项操作。');
    }
    if (!Number.isSafeInteger(input.startPrice) || input.startPrice <= 0) {
      return bidFail('INVALID_PRICE', '起拍价必须是正整数。');
    }
    const gross = safeAmount(input.startPrice, input.count);
    if (gross === null) return bidFail('OVERFLOW', '金额超出可结算范围。');
    const seller = loadPlayerById(input.actorId);
    if (!seller) return bidFail('INVALID_REQUEST', '找不到寄售人。');
    const fee = listingFee(gross);
    if (stoneBalance(seller, input.currency) < fee) {
      return bidFail('INSUFFICIENT_FUNDS', '灵石不足：挂单费需要 ' + fee + '。');
    }

    const { world } = loadBidWorld(input.listingId, [input.actorId]);
    const opened = openBidListing(world, {
      listingId: input.listingId, sellerId: input.actorId, itemKey: input.itemKey,
      count: input.count, currency: input.currency, startPrice: input.startPrice,
      createdAtUtc: nowUtc, durationMs: input.durationMs,
    });
    if (!opened.ok) return { ok: false, code: opened.code, message: opened.message };

    const target = walletOfPlayer(seller);
    target[input.currency] -= fee;
    writeWallet(seller, target);
    writeItemCount(seller, input.itemKey, world.inventory[input.actorId]?.[input.itemKey] ?? 0);
    savePlayer(seller);

    persistBidListing(input.listingId, opened.listing);
    /* 竞价物品托管就是「active 挂单的 total_count」：不写一口价的 auction_escrow，避免两套状态机互相污染。 */

    const sink = emptyWallet();
    sink[input.currency] = fee;
    const receipt: BidStoredReceipt = {
      requestId: input.requestId, fingerprint, kind: 'open', listingId: input.listingId,
      bidderId: null, amount: 0, previousBidderId: null, refunded: 0, atUtc: nowUtc,
      listingRevision: opened.listing.revision, listingStatus: opened.listing.status,
      endsAtUtc: opened.listing.endsAtUtc, extended: false,
      text: '你把' + input.itemKey + '×' + input.count + '挂上了竞价：起拍 ' + input.startPrice
        + '，截止 ' + new Date(opened.listing.endsAtUtc).toISOString() + '。',
      wallets: { [input.actorId]: walletDeltaOf(input.currency, -fee) },
      items: { [input.actorId]: { [input.itemKey]: -input.count } },
      sink,
    };
    writeBidReceipt(receipt);
    bidEvent(w, [
      privateEvent(receipt.text, input.actorId, seller.loc),
      { t: 'sys', text: '坊市开拍：' + input.itemKey + '×' + input.count + '，起拍 ' + input.startPrice + '。', loc: 'yj_jie', audience: 'scene' },
    ]);
    return { ok: true, receipt, replay: false };
  });
}

function walletDeltaOf(grade: SpiritStoneGrade, delta: number): AuctionWallet {
  const wallet = emptyWallet();
  wallet[grade] = delta;
  return wallet;
}

/** 出价：同事务锁定新最高价、全额退回上一位；同人只补差额。 */
export function placeAuctionBid(w: WorldState, input: PlaceBidInput, nowUtc = Date.now()): BidRepositoryOutcome {
  const fingerprint = ['bid', input.actorId, input.listingId, String(input.amount), String(input.expectedRevision)].join('|');
  return bidTransaction(() => {
    const prior = auctionBidReceiptOf(input.requestId);
    if (prior) {
      return prior.fingerprint === fingerprint
        ? { ok: true, receipt: prior, replay: true }
        : bidFail('REQUEST_CONFLICT', '这次请求号已用于另一项操作。');
    }
    const row = bidListingRow(input.listingId);
    if (!row) return bidFail('BID_NOT_FOUND', '这个竞价挂单不存在。');
    const { world, players } = loadBidWorld(input.listingId, [input.actorId, row.highest_bidder_id ?? '']);
    const command: BidCommand = {
      requestId: input.requestId, bidderId: input.actorId, listingId: input.listingId,
      amount: input.amount, expectedRevision: input.expectedRevision,
    };
    const result = applyBid(world, command, nowUtc);
    if (!result.ok) return { ok: false, code: result.code, message: result.message };

    const receipt = toStoredReceipt(result.receipt, nowUtc);
    /* ★ D-323：上一位最高价是 NPC 时，只释放它的额度承诺，不按玩家钱包退款。 */
    const heldBefore = npcCommitmentOf(input.listingId);
    let npcVoice: NpcVoiceMeta | null = null;
    if (heldBefore && result.receipt.previousBidderId && heldBefore.npc_key === result.receipt.previousBidderId) {
      const heldDay = auctionNpcBudgetDay(nowUtc);
      bumpAllowance(heldBefore.npc_key, heldDay, heldBefore.currency, 0, 0, -heldBefore.amount);
      getDb().prepare('DELETE FROM auction_npc_bid_commitments WHERE listing_id = ?').run(input.listingId);
      delete receipt.wallets[heldBefore.npc_key];
      npcVoice = emitNpcVoice(w, input.listingId, heldBefore.npc_key, 'bid_outbid',
        heldBefore.amount, row.item_key, row.total_count, heldBefore.currency, row.revision);
    }
    applyWalletDeltas(players, receipt.wallets);
    persistBidListing(input.listingId, world.listings[input.listingId]!);
    writeBidEscrow(input.listingId, result.receipt.bidderId!, result.receipt.amount, nowUtc);
    writeBidReceipt(receipt);

    const events: GameEvent[] = [
      privateEvent('你出价 ' + result.receipt.amount + '，当前最高。', input.actorId, players.get(input.actorId)?.loc),
    ];
    if (result.receipt.refunded > 0 && result.receipt.previousBidderId) {
      events.push(privateEvent('有人出价超过了你，' + result.receipt.refunded + ' 已全额退回。',
        result.receipt.previousBidderId, players.get(result.receipt.previousBidderId)?.loc));
    }
    events.push({ t: 'sys', text: result.receipt.text, loc: 'yj_jie', audience: 'scene' });
    bidEvent(w, events);
    return { ok: true, receipt, replay: false, ...(npcVoice ? { npcVoice } : {}) };
  });
}

/* ================= ★ D-323：坊市 NPC 竞价（P1：AI_OFF 确定性出价） ================= */

interface NpcCommitment { npc_key: string; amount: number; currency: SpiritStoneGrade; at_utc: number }

function npcCommitmentOf(listingId: string): NpcCommitment | null {
  const row = getDb().prepare('SELECT * FROM auction_npc_bid_commitments WHERE listing_id = ?').get(listingId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return {
    npc_key: String(row['npc_key']), amount: Number(row['amount']),
    currency: String(row['currency']) as SpiritStoneGrade, at_utc: Number(row['at_utc']),
  };
}

export interface NpcVoiceMeta {
  eventId: number;
  npcKey: string;
  npcName: string;
  scene: 'bid_outbid' | 'bid_lose' | 'bid_win';
  template: string;
  itemKey: string;
  count: number;
  price: number;
}

/** 竞价 NPC 展示名（公开信息）。 */
export function npcDisplayNameOf(listingId: string, npcKey: string): string | null {
  const row = getDb().prepare(
    'SELECT display_name FROM auction_npc_bidders WHERE listing_id = ? AND npc_key = ?',
  ).get(listingId, npcKey) as { display_name?: string } | undefined;
  return row?.display_name ? String(row.display_name) : null;
}

function emitNpcVoice(
  w: WorldState, listingId: string, npcKey: string,
  scene: NpcVoiceMeta['scene'], price: number, itemKey: string, count: number,
  currency: SpiritStoneGrade, index: number,
): NpcVoiceMeta | null {
  const npcName = npcDisplayNameOf(listingId, npcKey);
  if (!npcName) return null;
  const template = renderNpcBidLine(scene, index, {
    itemKey, count, price, gradeName: stoneName(currency),
  });
  const ids = bidEvent(w, [{
    t: 'say', text: template, loc: 'yj_jie', speaker: npcName, audience: 'scene',
  } as GameEvent]);
  if (!ids.length) return null;
  return {
    eventId: ids[0]!, npcKey, npcName, scene, template, itemKey, count, price,
  };
}

/** 拍卖场公开参拍者：NPC 名、是否出过价、是否当前领先（不含玩家）。 */
export function auctionNpcBiddersForView(listingId: string): Array<{
  name: string; isNamed: boolean; hasBid: boolean; isLeading: boolean;
}> {
  const held = npcCommitmentOf(listingId);
  const rows = getDb().prepare(`
    SELECT b.npc_key AS npc_key, b.display_name AS name, b.is_named AS is_named,
           EXISTS(SELECT 1 FROM auction_npc_bid_decisions d
                  WHERE d.listing_id = b.listing_id AND d.npc_key = b.npc_key AND d.amount > 0) AS has_bid
    FROM auction_npc_bidders b WHERE b.listing_id = ? ORDER BY b.is_named DESC, b.npc_key
  `).all(listingId) as Array<Record<string, unknown>>;
  return rows.map(row => ({
    name: String(row['name']), isNamed: Number(row['is_named']) === 1,
    hasBid: Number(row['has_bid']) === 1,
    isLeading: held?.npc_key === String(row['npc_key']),
  }));
}

/** 当前最高 NPC 的展示名（公开信息；找不到则为 null）。 */
export function npcCommitmentNameOf(listingId: string): string | null {
  const row = getDb().prepare(`
    SELECT b.display_name AS name
    FROM auction_npc_bid_commitments c
    JOIN auction_npc_bidders b ON b.listing_id = c.listing_id AND b.npc_key = c.npc_key
    WHERE c.listing_id = ?
  `).get(listingId) as { name?: string } | undefined;
  return row?.name ? String(row.name) : null;
}

export interface NpcBidderRow {
  npc_key: string; display_name: string; persona: string; multiplier: number; is_named: number;
}

function npcBiddersOf(listingId: string): NpcBidderRow[] {
  return getDb().prepare('SELECT * FROM auction_npc_bidders WHERE listing_id = ? ORDER BY npc_key').all(listingId) as
    unknown as NpcBidderRow[];
}

function npcAllowanceRow(npcKey: string, day: string, currency: SpiritStoneGrade): { spent: number; purchases: number; committed: number } {
  const row = getDb().prepare(
    'SELECT spent, purchases, committed FROM auction_npc_allowances WHERE npc_id = ? AND day = ? AND currency = ?',
  ).get(npcKey, day, currency) as Record<string, unknown> | undefined;
  return {
    spent: Number(row?.['spent'] ?? 0),
    purchases: Number(row?.['purchases'] ?? 0),
    committed: Number(row?.['committed'] ?? 0),
  };
}

function bumpAllowance(
  npcKey: string, day: string, currency: SpiritStoneGrade,
  spent: number, purchases: number, committed: number,
): void {
  /* 先读后算再写：夹在 JS 里做，避免 INSERT 时写入负数触发 CHECK（释放早于承诺的次序问题）。 */
  const current = npcAllowanceRow(npcKey, day, currency);
  const next = {
    spent: Math.max(0, current.spent + spent),
    purchases: Math.max(0, current.purchases + purchases),
    committed: Math.max(0, current.committed + committed),
  };
  getDb().prepare(`
    INSERT INTO auction_npc_allowances (npc_id, day, currency, spent, purchases, committed)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(npc_id, day, currency) DO UPDATE SET
      spent = excluded.spent, purchases = excluded.purchases, committed = excluded.committed
  `).run(npcKey, day, currency, next.spent, next.purchases, next.committed);
}

/** 同一挂单上某 NPC 的决策次数 / 出价次数 / 最后一次出价时刻。 */
function npcStats(listingId: string, npcKey: string): { decisions: number; bids: number; lastBidAt: number } {
  const row = getDb().prepare(`
    SELECT COUNT(*) AS decisions,
           SUM(CASE WHEN amount > 0 THEN 1 ELSE 0 END) AS bids,
           COALESCE(MAX(CASE WHEN amount > 0 THEN at_utc END), 0) AS lastBidAt
    FROM auction_npc_bid_decisions WHERE listing_id = ? AND npc_key = ?
  `).get(listingId, npcKey) as Record<string, unknown>;
  return {
    decisions: Number(row?.['decisions'] ?? 0),
    bids: Number(row?.['bids'] ?? 0),
    lastBidAt: Number(row?.['lastBidAt'] ?? 0),
  };
}

/** 末秒窗口内该 NPC 已经出过几次价（用于“末秒每 NPC 最多 1 次”）。 */
function npcBidsInWindow(listingId: string, npcKey: string, windowStart: number): number {
  const row = getDb().prepare(
    'SELECT COUNT(*) AS n FROM auction_npc_bid_decisions WHERE listing_id = ? AND npc_key = ? AND amount > 0 AND at_utc >= ?',
  ).get(listingId, npcKey, windowStart) as { n: number };
  return Number(row.n);
}

function npcListingBids(listingId: string): number {
  const row = getDb().prepare(
    'SELECT COUNT(*) AS n FROM auction_npc_bid_decisions WHERE listing_id = ? AND amount > 0',
  ).get(listingId) as { n: number };
  return Number(row.n);
}

function npcLastDecisionAt(listingId: string): number {
  const row = getDb().prepare('SELECT COALESCE(MAX(at_utc),0) AS n FROM auction_npc_bid_decisions WHERE listing_id = ?')
    .get(listingId) as { n: number };
  return Number(row.n);
}

/** 某 NPC 在某个 UTC 日的决策次数（含 pass；用于 24 次/日上限）。 */
export function npcDecisionCountOnDay(npcKey: string, day: string): number {
  const start = Date.parse(day + 'T00:00:00Z');
  const row = getDb().prepare(
    'SELECT COUNT(*) AS n FROM auction_npc_bid_decisions WHERE npc_key = ? AND at_utc >= ? AND at_utc < ?',
  ).get(npcKey, start, start + 24 * 60 * 60 * 1000) as { n: number };
  return Number(row.n);
}

/** 全服当日铸币（含一口价抢购 + 竞价）。 */
export function auctionNpcMintTotal(day: string, currency: SpiritStoneGrade): number {
  const row = getDb().prepare('SELECT COALESCE(SUM(amount),0) AS n FROM auction_npc_mint WHERE day = ? AND currency = ?')
    .get(day, currency) as { n: number };
  return Number(row.n);
}

function writeNpcMint(input: {
  listingId: string; npcKey: string; currency: SpiritStoneGrade;
  amount: number; credit: number; tax: number; day: string; atUtc: number;
}): void {
  getDb().prepare(`
    INSERT INTO auction_npc_mint (listing_id, npc_key, currency, amount, credit, tax, day, at_utc)
    VALUES (?,?,?,?,?,?,?,?)
  `).run(input.listingId, input.npcKey, input.currency, input.amount, input.credit, input.tax, input.day, input.atUtc);
}

/**
 * 生成（或读取）该挂单的 NPC 阵容。
 * 触发条件：开拍满 `generationAfterMs`，或已有玩家出价 —— 两者先到者生效。
 */
export function ensureNpcBidders(listingId: string, nowUtc: number, enabled: boolean = true): NpcBidderRow[] {
  if (!enabled) return [];
  const existing = npcBiddersOf(listingId);
  if (existing.length) return existing;
  const row = bidListingRow(listingId);
  if (!row) return [];
  const playerBidExists = row.highest_bid !== null && !String(row.highest_bidder_id ?? '').startsWith('named:')
    && !String(row.highest_bidder_id ?? '').startsWith('rnd:');
  if (nowUtc - row.created_at_utc < AUCTION_NPC_BID_RULES.generationAfterMs && !playerBidExists) return [];
  const fair = fairLotContext(listingId);
  const roster = fair ? fairRoster(fair.fair_id) : npcBidderRoster(listingId);
  const insert = getDb().prepare(`
    INSERT INTO auction_npc_bidders (listing_id, npc_key, display_name, persona_json, multiplier, is_named, created_at_utc)
    VALUES (?,?,?,?,?,?,?)
  `);
  for (const bidder of roster) {
    insert.run(listingId, bidder.npcKey, bidder.displayName,
      JSON.stringify({ persona: bidder.persona }), bidder.multiplierBp, bidder.isNamed ? 1 : 0, nowUtc);
  }
  return npcBiddersOf(listingId);
}

export interface NpcBidPreview {
  listingId: string;
  npcKey: string;
  displayName: string;
  /** 合法出价集合（已按心理价/预算裁剪）。 */
  options: number[];
  round: number;
  /** 公开挂单字段：不含卖家 id、玩家钱包/背包、心理价。 */
  listing: {
    itemKey: string; count: number; currency: SpiritStoneGrade;
    startPrice: number; highestBid: number | null; endsAtUtc: number;
  };
}

/**
 * 只读预览下一位可出价的 NPC 与合法集合（AI 决策前调用；不写库）。
 * 与 `placeNpcBid` 使用同一套上限/冷却/预算判定，提交时还会在事务内重算。
 */
export function previewNpcBid(listingId: string, nowUtc: number, enabled: boolean = true): NpcBidPreview | null {
  if (!enabled) return null;
  const row = bidListingRow(listingId);
  if (!row || row.status !== 'active' || nowUtc >= row.ends_at_utc) return null;
  if (nowUtc - npcLastDecisionAt(listingId) < AUCTION_NPC_BID_RULES.decisionSpacingMs) return null;
  const fair = fairLotContext(listingId);
  if (npcListingBids(listingId) >= (fair ? FAIR_RULES.npcBidCap : AUCTION_NPC_BID_RULES.npcBidsPerListing)) return null;
  const currency = row.currency as SpiritStoneGrade;
  const day = auctionNpcBudgetDay(nowUtc);
  const held = npcCommitmentOf(listingId);
  for (const raw of ensureNpcBidders(listingId, nowUtc, enabled)) {
    if (held && raw.npc_key === held.npc_key) continue;
    const bidder: NpcBidder = {
      npcKey: raw.npc_key, displayName: raw.display_name, persona: raw.persona,
      multiplierBp: raw.multiplier, isNamed: raw.is_named === 1,
    };
    const stats = npcStats(listingId, bidder.npcKey);
    if (stats.decisions >= (fair ? (bidder.isNamed?FAIR_RULES.namedDecisions:FAIR_RULES.randomDecisions) : decisionCap(bidder))
      || stats.bids >= (fair ? (bidder.isNamed?FAIR_RULES.namedBids:FAIR_RULES.randomBids) : bidCap(bidder))) continue;
    if (stats.lastBidAt && nowUtc - stats.lastBidAt < AUCTION_NPC_BID_RULES.bidCooldownMs) continue;
    const windowStart = row.ends_at_utc - AUCTION_NPC_BID_RULES.finalWindowMs;
    if (nowUtc >= windowStart
      && npcBidsInWindow(listingId, bidder.npcKey, windowStart) >= AUCTION_NPC_BID_RULES.finalWindowBidsPerNpc) continue;
    const allowance = npcAllowanceRow(bidder.npcKey, day, currency);
    const remaining = gradeBudget(bidder, currency) - allowance.spent - allowance.committed;
    if (remaining <= 0) continue;
    const maxPrice = npcMaxPrice({
      listingId, npcKey: bidder.npcKey, startPrice: row.start_price,
      multiplierBp: bidder.multiplierBp, remainingAllowance: remaining, unitCap: Number.MAX_SAFE_INTEGER,
    });
    const options = legalBidOptions({ startPrice: row.start_price, highestBid: row.highest_bid, maxPrice });
    if (!options.length) continue;
    return {
      listingId, npcKey: bidder.npcKey, displayName: bidder.displayName,
      options, round: stats.decisions + 1,
      listing: {
        itemKey: row.item_key, count: row.total_count, currency,
        startPrice: row.start_price, highestBid: row.highest_bid, endsAtUtc: row.ends_at_utc,
      },
    };
  }
  return null;
}

export interface NpcBidReport {
  ok: boolean;
  code?: string;
  npcKey?: string;
  displayName?: string;
  amount?: number;
  /** 已落库的坊市 `say` 事件 id（AI 润色只改这一条）。 */
  eventId?: number;
  /** 规则模板原文（与事件逐字一致）。 */
  template?: string;
  /** 被超价的 NPC 的失手台词（bid_lose）。 */
  sideVoice?: NpcVoiceMeta;
}

const npcBidFail = (code: string): NpcBidReport => ({ ok: false, code });

/**
 * NPC 对某场竞价出价一次（AI_OFF 走确定性最小合法加价）。
 *
 * - 与玩家出价共用同一把 `BEGIN IMMEDIATE` 与 revision；
 * - 被 NPC 超价的玩家**全额退回**托管；被超价的 NPC 只释放额度承诺（没有真实资金）；
 * - NPC 自己不能超自己；受每 NPC 决策/出价上限、冷却、单场总出价上限、预算与全服铸币上限约束；
 * - 末秒窗口内沿用现有顺延规则。
 */
export function placeNpcBid(
  w: WorldState, listingId: string, nowUtc: number, enabled: boolean = true, choiceIndex?: number,
): NpcBidReport {
  if (!enabled) return npcBidFail('NPC_DISABLED');
  return bidTransaction(() => {
    const row = bidListingRow(listingId);
    if (!row) return npcBidFail('BID_NOT_FOUND');
    if (row.status !== 'active') return npcBidFail('BID_ALREADY_SETTLED');
    if (nowUtc >= row.ends_at_utc) return npcBidFail('BID_CLOSED');
    const currency = row.currency as SpiritStoneGrade;
    const day = auctionNpcBudgetDay(nowUtc);

    if (nowUtc - npcLastDecisionAt(listingId) < AUCTION_NPC_BID_RULES.decisionSpacingMs) return npcBidFail('NPC_COOLDOWN');
    const fair = fairLotContext(listingId);
    if (npcListingBids(listingId) >= (fair ? FAIR_RULES.npcBidCap : AUCTION_NPC_BID_RULES.npcBidsPerListing)) return npcBidFail('NPC_LISTING_CAP');

    const bidders = ensureNpcBidders(listingId, nowUtc);
    const held = npcCommitmentOf(listingId);
    const previousIsNpc = held?.npc_key ?? null;
    /* AI 决策：先只读预览选中哪位 NPC；提交时仍重算 options，防止过期。 */
    const picked = choiceIndex === undefined ? null : previewNpcBid(listingId, nowUtc, enabled);
    if (choiceIndex !== undefined && !picked) return npcBidFail('NPC_PASS');
    let sideVoice: NpcVoiceMeta | null = null;

    for (const raw of bidders) {
      if (picked && raw.npc_key !== picked.npcKey) continue;
      if (previousIsNpc && raw.npc_key === previousIsNpc) continue; // 不自超自己
      const bidder: NpcBidder = {
        npcKey: raw.npc_key, displayName: raw.display_name, persona: raw.persona,
        multiplierBp: raw.multiplier, isNamed: raw.is_named === 1,
      };
      const stats = npcStats(listingId, bidder.npcKey);
      if (stats.decisions >= (fair ? (bidder.isNamed?FAIR_RULES.namedDecisions:FAIR_RULES.randomDecisions) : decisionCap(bidder))) continue;
      if (stats.bids >= (fair ? (bidder.isNamed?FAIR_RULES.namedBids:FAIR_RULES.randomBids) : bidCap(bidder))) continue;
      if (stats.lastBidAt && nowUtc - stats.lastBidAt < AUCTION_NPC_BID_RULES.bidCooldownMs) continue;
      /* 末秒窗口：每位 NPC 在该窗口内最多再出 1 次 */
      const windowStart = row.ends_at_utc - AUCTION_NPC_BID_RULES.finalWindowMs;
      if (nowUtc >= windowStart
        && npcBidsInWindow(listingId, bidder.npcKey, windowStart) >= AUCTION_NPC_BID_RULES.finalWindowBidsPerNpc) continue;
      if (stats.lastBidAt === 0 && held === null && row.highest_bid === null) {
        /* 首次出价也要等玩家先有机会：开拍后 generationAfterMs 内不出价（由 ensureNpcBidders 保证） */
      }

      const allowance = npcAllowanceRow(bidder.npcKey, day, currency);
      const remaining = gradeBudget(bidder, currency) - allowance.spent - allowance.committed;
      if (remaining <= 0) continue;

      const maxPrice = npcMaxPrice({
        listingId, npcKey: bidder.npcKey, startPrice: row.start_price,
        multiplierBp: bidder.multiplierBp, remainingAllowance: remaining, unitCap: Number.MAX_SAFE_INTEGER,
      });
      const options = legalBidOptions({ startPrice: row.start_price, highestBid: row.highest_bid, maxPrice });
      const legalChoice = choiceIndex !== undefined && Number.isInteger(choiceIndex)
        && choiceIndex >= 0 && choiceIndex < options.length ? choiceIndex : null;
      const chosen = picked
        ? (legalChoice === null ? null : options[legalChoice]!)
        : chooseDeterministic(options);
      const source = picked ? (chosen === null ? 'fallback' : 'ai') : 'rule';
      const round = stats.decisions + 1;
      if (chosen === null) {
        getDb().prepare(`
          INSERT INTO auction_npc_bid_decisions (listing_id, npc_key, round, options_json, chosen_index, amount, source, at_utc)
          VALUES (?,?,?,?,?,?,?,?)
        `).run(listingId, bidder.npcKey, round, JSON.stringify(options), -1, 0, source, nowUtc);
        if (picked) return npcBidFail('NPC_PASS');
        continue;
      }
      if (auctionNpcMintTotal(day, currency) + chosen > AUCTION_NPC_BID_RULES.globalMintCapPerDay[currency]) continue;

      /* 被超价的玩家：托管全额退回 */
      const escrow = auctionBidEscrowOf(listingId);
      if (escrow) {
        const loser = loadPlayerById(escrow.bidderId);
        if (loser) writeWallet(loser, { ...walletOfPlayer(loser), [currency]: walletOfPlayer(loser)[currency] + escrow.amount });
        if (loser) savePlayer(loser);
        clearBidEscrow(listingId);
        if (loser) {
          bidEvent(w, [privateEvent('有人出价超过了你，' + escrow.amount + ' 已全额退回。', escrow.bidderId, loser.loc)]);
        }
      }
      /* 被超价的 NPC：只释放承诺，没有真实资金 */
      if (held) {
        bumpAllowance(held.npc_key, day, currency, 0, 0, -held.amount);
        getDb().prepare('DELETE FROM auction_npc_bid_commitments WHERE listing_id = ?').run(listingId);
        sideVoice = emitNpcVoice(w, listingId, held.npc_key, 'bid_lose', held.amount,
          row.item_key, row.total_count, currency, round);
      }

      const clock = extendBidDeadline(
        { endsAtUtc: row.ends_at_utc, createdAtUtc: row.created_at_utc, extensions: row.extensions }, nowUtc,
      );
      getDb().prepare(`
        UPDATE auction_bid_listings
        SET highest_bid = ?, highest_bidder_id = ?, revision = ?, ends_at_utc = ?, extensions = ?
        WHERE id = ?
      `).run(chosen, bidder.npcKey, row.revision + 1, clock.endsAtUtc, row.extensions + (clock.extended ? 1 : 0), listingId);
      getDb().prepare(`
        INSERT INTO auction_npc_bid_commitments (listing_id, npc_key, amount, currency, at_utc) VALUES (?,?,?,?,?)
      `).run(listingId, bidder.npcKey, chosen, currency, nowUtc);
      bumpAllowance(bidder.npcKey, day, currency, 0, 0, chosen);
      getDb().prepare(`
        INSERT INTO auction_npc_bid_decisions (listing_id, npc_key, round, options_json, chosen_index, amount, source, at_utc)
        VALUES (?,?,?,?,?,?,?,?)
      `).run(listingId, bidder.npcKey, round, JSON.stringify(options), legalChoice ?? 0, chosen, source, nowUtc);

      const template = renderNpcBidLine('bid_raise', round, {
        itemKey: row.item_key, count: row.total_count, price: chosen, gradeName: stoneName(currency),
      });
      const ids = bidEvent(w, [{
        t: 'say', text: template, loc: 'yj_jie', speaker: bidder.displayName, audience: 'scene',
      } as GameEvent]);
      return {
        ok: true, npcKey: bidder.npcKey, displayName: bidder.displayName, amount: chosen,
        eventId: ids[0], template, ...(sideVoice ? { sideVoice } : {}),
      };
    }
    return npcBidFail('NPC_PASS');
  });
}

/** NPC 赢家结算：物品消失 + 凭空额度铸币（不写玩家背包）。 */
function settleNpcWinner(
  w: WorldState, row: BidListingRow, held: NpcCommitment, nowUtc: number, requestId: string,
): BidRepositoryOutcome {
  const currency = row.currency as SpiritStoneGrade;
  const day = auctionNpcBudgetDay(nowUtc);
  const tax = saleTax(held.amount, AUCTION_FEE_POLICY);
  const credit = held.amount - tax;

  const { world, players } = loadBidWorld(row.id, [row.seller_id]);
  /*
   * 纯规则层用「托管」判断有没有成交，而 NPC 的额度承诺不在玩家托管表里。
   * 这里按承诺补一条**仅用于结算判定**的托管视图（不落 auction_bid_escrow）。
   */
  world.escrow[row.id] = { listingId: row.id, bidderId: held.npc_key, amount: held.amount };
  const settled = settleBid(world, row.id, nowUtc, requestId);
  if (!settled.ok) return { ok: false, code: settled.code, message: settled.message };

  const receipt: BidStoredReceipt = {
    ...toStoredReceipt(settled.receipt, nowUtc),
    items: {}, // NPC 赢走 ⇒ 不进任何玩家背包
  };
  applyWalletDeltas(players, receipt.wallets,row.id,nowUtc);
  persistBidListing(row.id, world.listings[row.id]!);
  clearBidEscrow(row.id);

  writeNpcMint({
    listingId: row.id, npcKey: held.npc_key, currency, amount: held.amount, credit, tax, day, atUtc: nowUtc,
  });
  getDb().prepare('INSERT INTO auction_npc_sunk (listing_id, item_key, count, at_utc) VALUES (?,?,?,?)')
    .run(row.id, row.item_key, row.total_count, nowUtc);
  bumpAllowance(held.npc_key, day, currency, held.amount, 1, -held.amount);
  getDb().prepare('DELETE FROM auction_npc_bid_commitments WHERE listing_id = ?').run(row.id);
  writeBidReceipt(receipt);

  const seller = players.get(row.seller_id);
  const events: GameEvent[] = [
    privateEvent('坊市里的' + (held.npc_key.startsWith('named:') ? '熟面孔' : '一位散修')
      + '拍走了你的寄售：' + row.item_key + '×' + row.total_count
      + '，实收 ' + credit + stoneName(currency) + '（成交税 ' + tax + '）。', row.seller_id, seller?.loc),
    { t: 'sys', text: receipt.text, loc: 'yj_jie', audience: 'scene' },
  ];
  bidEvent(w, events);
  const winVoice = emitNpcVoice(w, row.id, held.npc_key, 'bid_win', held.amount,
    row.item_key, row.total_count, currency, row.revision);
  return { ok: true, receipt, replay: false, ...(winVoice ? { npcVoice: winVoice } : {}) };
}

function toStoredReceipt(receipt: BidReceipt, atUtc: number): BidStoredReceipt {
  return {
    requestId: receipt.requestId, fingerprint: receipt.fingerprint, kind: receipt.kind,
    listingId: receipt.listingId, bidderId: receipt.bidderId, amount: receipt.amount,
    previousBidderId: receipt.previousBidderId, refunded: receipt.refunded, atUtc,
    listingRevision: receipt.listingRevision, listingStatus: receipt.listingStatus,
    endsAtUtc: receipt.endsAtUtc, extended: receipt.extended, text: receipt.text,
    wallets: receipt.wallets, items: receipt.items, sink: receipt.sink,
  };
}

/** 封盘结算：成交或流拍；重复调用不再结算。 */
export function settleAuctionBid(w: WorldState, listingId: string, nowUtc = Date.now(), requestId = 'bid-settle:' + listingId): BidRepositoryOutcome {
  return bidTransaction(() => {
    const prior = auctionBidReceiptOf(requestId);
    if (prior) return { ok: true, receipt: prior, replay: true };
    const row = bidListingRow(listingId);
    if (!row) return bidFail('BID_NOT_FOUND', '这个竞价挂单不存在。');
    if (row.status !== 'active') return bidFail('BID_ALREADY_SETTLED', '这个竞价已经结束。');
    if (nowUtc < row.ends_at_utc) return bidFail('BID_NOT_CLOSED', '竞价还没有封盘。');

    const winner = row.highest_bidder_id;
    /* ★ D-323：NPC 赢家分支 —— 物品消失、凭空额度铸币，不写任何玩家背包。 */
    const held = npcCommitmentOf(listingId);
    if (held && winner && held.npc_key === winner) return settleNpcWinner(w, row, held, nowUtc, requestId);

    const { world, players } = loadBidWorld(listingId, [row.seller_id, winner ?? '']);
    const settled = settleBid(world, listingId, nowUtc, requestId);
    if (!settled.ok) return { ok: false, code: settled.code, message: settled.message };

    const receipt = toStoredReceipt(settled.receipt, nowUtc);
    applyWalletDeltas(players, receipt.wallets,listingId,nowUtc);
    if(row.seller_id.startsWith('fair-system:')&&receipt.kind==='no_bids')receipt.text='无人出价，系统或NPC拍品撤下销毁。';
    persistBidItems(world, receipt);
    persistBidListing(listingId, world.listings[listingId]!);
    clearBidEscrow(listingId);
    writeBidReceipt(receipt);

    const seller = players.get(row.seller_id);
    const events: GameEvent[] = [privateEvent(receipt.text, row.seller_id, seller?.loc)];
    if (winner) {
      const buyer = players.get(winner);
      events.push(privateEvent(receipt.kind === 'sold'
        ? '你拍得了' + row.item_key + '×' + row.total_count + '，成交价 ' + receipt.amount + '。'
        : '竞价结束：' + row.item_key, winner, buyer?.loc));
    }
    events.push({ t: 'sys', text: receipt.text, loc: 'yj_jie', audience: 'scene' });
    bidEvent(w, events);
    return { ok: true, receipt, replay: false };
  });
}

/* ---------------- 竞价只读查询 ---------------- */

export function loadAuctionBid(id: string): BidListing | null {
  const row = bidListingRow(id);
  return row ? bidListingOf(row) : null;
}

export function fairLotContext(listingId:string):{fair_id:string;seq:number}|null {
  return (getDb().prepare('SELECT fair_id,seq FROM auction_fair_lots WHERE listing_id=?').get(listingId) as {fair_id:string;seq:number}|undefined)??null;
}
export function listActiveAuctionBids(nowUtc = Date.now()): BidListing[] {
  const rows = getDb().prepare(
    "SELECT * FROM auction_bid_listings WHERE status = 'active' AND ends_at_utc > ? AND NOT EXISTS(SELECT 1 FROM auction_fair_lots f WHERE f.listing_id=auction_bid_listings.id) ORDER BY ends_at_utc, id",
  ).all(nowUtc) as Array<Record<string, unknown>>;
  return rows.map(row => bidListingOf({
    id: String(row['id']), seller_id: String(row['seller_id']), item_key: String(row['item_key']),
    total_count: Number(row['total_count']), currency: String(row['currency']),
    start_price: Number(row['start_price']),
    highest_bid: row['highest_bid'] === null || row['highest_bid'] === undefined ? null : Number(row['highest_bid']),
    highest_bidder_id: row['highest_bidder_id'] === null || row['highest_bidder_id'] === undefined ? null : String(row['highest_bidder_id']),
    status: String(row['status']), revision: Number(row['revision']),
    created_at_utc: Number(row['created_at_utc']), ends_at_utc: Number(row['ends_at_utc']),
    extensions: Number(row['extensions']),
  }));
}

export function auctionBidEscrowOf(listingId: string): { bidderId: string; amount: number } | null {
  const row = getDb().prepare('SELECT bidder_id, amount FROM auction_bid_escrow WHERE listing_id = ?').get(listingId) as
    | Record<string, unknown>
    | undefined;
  return row ? { bidderId: String(row['bidder_id']), amount: Number(row['amount']) } : null;
}

/* ---------------- 到期 worker 与审计 ---------------- */

/** 这一拍还有多少到期未结算的竞价（用于有界 worker 的 remaining）。 */
export function countDueAuctionBids(nowUtc = Date.now()): number {
  const row = getDb().prepare(
    "SELECT COUNT(*) AS n FROM auction_bid_listings WHERE status = 'active' AND ends_at_utc <= ? AND NOT EXISTS(SELECT 1 FROM auction_fair_lots f WHERE f.listing_id=auction_bid_listings.id)",
  ).get(nowUtc) as { n: number } | undefined;
  return Number(row?.n ?? 0);
}

/** 到期候选（有界；按截止时间从早到晚）。 */
export function listDueAuctionBidIds(nowUtc = Date.now(), limit = 50): string[] {
  const max = Math.min(200, Math.max(1, Math.trunc(limit) || 50));
  const rows = getDb().prepare(
    "SELECT id FROM auction_bid_listings WHERE status = 'active' AND ends_at_utc <= ? AND NOT EXISTS(SELECT 1 FROM auction_fair_lots f WHERE f.listing_id=auction_bid_listings.id) ORDER BY ends_at_utc, id LIMIT ?",
  ).all(nowUtc, max) as Array<Record<string, unknown>>;
  return rows.map(row => String(row['id']));
}

export interface AuctionBidAudit {
  wallets: AuctionWallet;
  escrow: AuctionWallet;
  /** 只统计竞价回执的沉淀（一口价另有自己的账）。 */
  sink: AuctionWallet;
  /** 全服物品数量 + 在拍托管。 */
  items: Record<string, number>;
  consistent: boolean;
  problems: string[];
}

/**
 * 竞价审计：钱物守恒 + 托管一致性，纯读。
 *
 * 守恒口径：玩家钱包 + 托管 + 竞价沉淀 = 常量；物品（背包 + 在拍）= 常量。
 * 一致性：active 有最高价 ⇔ 有托管且金额/出价者一致；终态不得残留托管。
 */
export function auctionBidAudit(): AuctionBidAudit {
  const wallets: AuctionWallet = { low: 0, mid: 0, high: 0 };
  const items = auctionDict<number>();
  for (const row of getDb().prepare('SELECT id FROM players').all() as Array<{ id: string }>) {
    const p = loadPlayerById(row.id);
    if (!p) continue;
    const wallet = walletOfPlayer(p);
    for (const grade of ['low', 'mid', 'high'] as const) wallets[grade] += wallet[grade];
    for (const stack of p.items) {
      if (!stack || stack.quest !== undefined) continue;
      if (!Number.isSafeInteger(stack.n) || stack.n <= 0) continue;
      items[stack.name] = (items[stack.name] ?? 0) + stack.n;
    }
  }

  const problems: string[] = [];
  const escrow: AuctionWallet = { low: 0, mid: 0, high: 0 };
  const held = getDb().prepare('SELECT listing_id, bidder_id, amount FROM auction_bid_escrow').all() as Array<Record<string, unknown>>;
  for (const row of held) {
    const listing = bidListingRow(String(row['listing_id']));
    const amount = Number(row['amount']);
    if (!listing || listing.status !== 'active') {
      problems.push('escrow_on_closed:' + String(row['listing_id']));
      const grade = (listing?.currency ?? 'low') as SpiritStoneGrade;
      escrow[grade] += amount;
      continue;
    }
    escrow[listing.currency as SpiritStoneGrade] += amount;
    if (listing.highest_bid !== amount || listing.highest_bidder_id !== String(row['bidder_id'])) {
      problems.push('escrow_mismatch:' + listing.id);
    }
  }
  for (const row of getDb().prepare("SELECT * FROM auction_bid_listings WHERE status = 'active'").all() as Array<Record<string, unknown>>) {
    const listing = bidListingOf({
      id: String(row['id']), seller_id: String(row['seller_id']), item_key: String(row['item_key']),
      total_count: Number(row['total_count']), currency: String(row['currency']),
      start_price: Number(row['start_price']),
      highest_bid: row['highest_bid'] === null || row['highest_bid'] === undefined ? null : Number(row['highest_bid']),
      highest_bidder_id: row['highest_bidder_id'] === null || row['highest_bidder_id'] === undefined ? null : String(row['highest_bidder_id']),
      status: String(row['status']), revision: Number(row['revision']),
      created_at_utc: Number(row['created_at_utc']), ends_at_utc: Number(row['ends_at_utc']),
      extensions: Number(row['extensions']),
    });
    items[listing.itemKey] = (items[listing.itemKey] ?? 0) + listing.count;
    if (listing.highestBid !== null && !auctionBidEscrowOf(listing.id)) {
      problems.push('escrow_missing:' + listing.id);
    } else if (listing.highestBid === null && auctionBidEscrowOf(listing.id)) {
      problems.push('escrow_without_bid:' + listing.id);
    }
  }

  const sink: AuctionWallet = { low: 0, mid: 0, high: 0 };
  for (const row of getDb().prepare('SELECT sink_json FROM auction_bid_receipts').all() as Array<Record<string, unknown>>) {
    const parsed = JSON.parse(String(row['sink_json'])) as AuctionWallet;
    for (const grade of ['low', 'mid', 'high'] as const) sink[grade] += parsed[grade];
  }
  return { wallets, escrow, sink, items, consistent: problems.length === 0, problems };
}
