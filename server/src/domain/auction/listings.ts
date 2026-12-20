/**
 * AUC-01-A · 一口价上架：可交易物品、冻结数量/价格、公开投影（纯领域，无 IO）。
 *
 * 这一层只回答三件事：
 * 1. **背包里哪些东西能寄售**：任务绑定物（`stack.quest`）与穿戴中的装备一律不可寄售；
 *    同名堆叠里只要还有普通堆叠，就按普通堆叠的数量可寄售。
 * 2. **这次上架请求合不合法**：请求信封 owner 必须是本人（越权拒绝）、数量/单价/品阶/期限
 *    走 AUC-TX-01 的同一套边界，最后产出一份 `AuctionListPlan`（交给持久层，不在这里写库）。
 * 3. **公开列表能看见什么**：只有允许字段；卖家/买家身份、背包与钱包一律不出现。
 *
 * ⚠️ 时间由调用方注入（`state.now` 或测试固定值），本文件不读时钟、不读 env。
 */
import type { AuctionListing } from './contracts.ts';
import {
  AUCTION_FEE_POLICY, AUCTION_LIMITS, isTimestamp, isValidCount, isValidCurrency, isValidId, isValidItemKey, safeAmount,
} from './contracts.ts';
import type { SpiritStoneGrade } from '../data/spirit-stones.ts';
import type { Player } from '../types.ts';
import type {
  AuctionHallView, AuctionListingCard, AuctionOwnCard,
} from '../../shared/auction-view.ts';
import { auctionHallView } from '../../shared/auction-view.ts';
import { auctionAccessOf } from './access.ts';
import { pgxItemByKey, pgxItemTransferAllowed } from '../data/post-golden/gear.ts';

/** 上架拒绝码（闭集）。新增一个码 = 补一条定向测试。 */
export const AUCTION_LIST_REFUSALS = [
  'INVALID_REQUEST',
  'INVALID_ITEM',
  'NOT_OWNER',
  'ITEM_MISSING',
  'ITEM_BOUND',
  'ITEM_EQUIPPED',
  'INSUFFICIENT_ITEMS',
  'INVALID_QUANTITY',
  'INVALID_PRICE',
  'INVALID_CURRENCY',
  'INVALID_WINDOW',
  'OVERFLOW',
] as const;

export type AuctionListRefusalCode = typeof AUCTION_LIST_REFUSALS[number];

export interface AuctionListRefusal {
  ok: false;
  code: AuctionListRefusalCode;
  message: string;
}

/** 玩家在寄售界面选择的一项：`tradeable=false` 时 `reason` 说明为什么不能选。 */
export interface AuctionItemOption {
  name: string;
  count: number;
  tradeable: boolean;
  reason: string;
}

/** 上架请求（客户端凭据解析后的结果；不含 owner）。 */
export interface AuctionListRequest {
  requestId: string;
  listingId: string;
  itemKey: string;
  count: number;
  unitPrice: number;
  currency: SpiritStoneGrade;
  expiresAtUtc: number;
}

/** 交给持久层的冻结计划：owner 已核验、数量/价格/期限已冻结、版本从 0 开始。 */
export interface AuctionListPlan extends AuctionListRequest {
  owner: string;
  expectedRevision: 0;
}

export type AuctionListPlanResult = { ok: true; plan: AuctionListPlan } | AuctionListRefusal;

const refuse = (code: AuctionListRefusalCode, message: string): AuctionListRefusal => ({ ok: false, code, message });

function transferRefusal(name: string): string | null {
  const item = pgxItemByKey(name);
  return item && !pgxItemTransferAllowed(item.id, 'trade') ? '这本传承书册仅供本人研习，不能寄售或送拍。' : null;
}

/** 普通、可转让堆叠的数量；寄售、竞价与送拍托管共用这一口径。 */
export function auctionTradeableCount(p: Player, name: string): number {
  if (transferRefusal(name)) return 0;
  let n = 0;
  for (const stack of p.items) {
    if (!stack || stack.name !== name || stack.quest !== undefined) continue;
    if (!Number.isSafeInteger(stack.n) || stack.n <= 0) continue;
    n += stack.n;
  }
  return n;
}

function equippedNames(p: Player): Set<string> {
  const out = new Set<string>();
  for (const value of Object.values(p.equip ?? {})) {
    if (typeof value === 'string' && value.length > 0) out.add(value);
  }
  return out;
}

/**
 * 背包里的可寄售清单（按名字聚合）。
 * 任务绑定物与穿戴中的装备也会列出来 —— 但 `tradeable=false` + `reason`，
 * 免得玩家在界面上"看得到却点不动、还不知道为什么"。
 */
export function auctionItemOptions(p: Player): AuctionItemOption[] {
  const names = [...new Set(p.items.map(stack => stack?.name).filter((x): x is string => typeof x === 'string' && x.length > 0))];
  const equipped = equippedNames(p);
  const out: AuctionItemOption[] = [];
  for (const name of names) {
    const count = auctionTradeableCount(p, name);
    const restriction = transferRefusal(name);
    if (restriction) {
      out.push({ name, count: 0, tradeable: false, reason: restriction });
      continue;
    }
    if (equipped.has(name)) {
      out.push({ name, count, tradeable: false, reason: '穿戴中的装备要先卸下才能寄售。' });
      continue;
    }
    if (count <= 0) {
      out.push({ name, count: 0, tradeable: false, reason: '任务绑定物品不能寄售。' });
      continue;
    }
    out.push({ name, count, tradeable: true, reason: '' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
}

export function auctionItemOption(p: Player, name: string): AuctionItemOption | null {
  return auctionItemOptions(p).find(option => option.name === name) ?? null;
}

/**
 * 解析客户端上架凭据（`Action.text` 的 JSON）。
 * 只接受闭集字段：多一个字段、少一个字段、类型不对，一律 `INVALID_REQUEST`
 * —— 不允许把"客户端多塞的字段"当成服务端参数。
 */
export function parseAuctionListProof(raw: string | undefined, ownerId: string): { ok: true; request: AuctionListRequest } | AuctionListRefusal {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return refuse('INVALID_REQUEST', '上架凭据缺失或过长，请刷新后重试。');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return refuse('INVALID_REQUEST', '上架凭据格式错误，请刷新后重试。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return refuse('INVALID_REQUEST', '上架凭据格式错误，请刷新后重试。');
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v).sort().join(',');
  const expected = ['count', 'currency', 'expiresAtUtc', 'itemKey', 'listingId', 'owner', 'requestId', 'unitPrice'].join(',');
  if (keys !== expected) return refuse('INVALID_REQUEST', '上架凭据字段不完整或有未知字段，请刷新后重试。');
  if (v.owner !== ownerId) return refuse('NOT_OWNER', '只能替自己上架。');
  if (!isValidId(v.requestId) || !isValidId(v.listingId)) return refuse('INVALID_REQUEST', '上架凭据编号无效，请刷新后重试。');
  if (!isValidItemKey(v.itemKey)) return refuse('INVALID_ITEM', '物品标识无效，请刷新后重试。');
  if (typeof v.count !== 'number' || typeof v.unitPrice !== 'number' || typeof v.expiresAtUtc !== 'number'
    || typeof v.currency !== 'string') {
    return refuse('INVALID_REQUEST', '上架凭据的数值字段无效，请刷新后重试。');
  }
  return {
    ok: true,
    request: {
      requestId: v.requestId, listingId: v.listingId, itemKey: v.itemKey,
      count: v.count, unitPrice: v.unitPrice,
      currency: v.currency as SpiritStoneGrade, expiresAtUtc: v.expiresAtUtc,
    },
  };
}

/** 从"真实背包"出发校验并冻结一次上架；不写库、不扣物。 */
export function planAuctionListing(p: Player, request: AuctionListRequest, nowUtc: number): AuctionListPlanResult {
  if (!isTimestamp(nowUtc)) return refuse('INVALID_REQUEST', '世界时间无效，无法上架。');
  if (!isValidId(request.requestId) || !isValidId(request.listingId)) {
    return refuse('INVALID_REQUEST', '上架凭据编号无效，请刷新后重试。');
  }
  if (!isValidItemKey(request.itemKey)) return refuse('INVALID_ITEM', '物品标识无效，请刷新后重试。');
  const option = auctionItemOption(p, request.itemKey);
  if (!option) return refuse('ITEM_MISSING', '背包里没有这件物品。');
  if (!option.tradeable) {
    return option.reason.includes('装备')
      ? refuse('ITEM_EQUIPPED', '穿戴中的装备要先卸下才能寄售。')
      : refuse('ITEM_BOUND', option.reason);
  }
  if (!isValidCount(request.count) || request.count > AUCTION_LIMITS.maxCountPerListing) {
    return refuse('INVALID_QUANTITY', '寄售数量必须是 1 至 ' + AUCTION_LIMITS.maxCountPerListing + ' 之间的整数。');
  }
  if (request.count > option.count) {
    return refuse('INSUFFICIENT_ITEMS', '背包里的' + request.itemKey + '只剩 ' + option.count + ' 件，不能多寄售。');
  }
  if (!isValidCount(request.unitPrice) || request.unitPrice > AUCTION_LIMITS.maxUnitPrice) {
    return refuse('INVALID_PRICE', '单价必须是正整数且不超过 ' + AUCTION_LIMITS.maxUnitPrice + '。');
  }
  if (!isValidCurrency(request.currency)) return refuse('INVALID_CURRENCY', '只能使用下品、中品或上品灵石标价。');
  if (!isTimestamp(request.expiresAtUtc)) return refuse('INVALID_WINDOW', '寄售到期时间无效，请刷新后重试。');
  const duration = request.expiresAtUtc - nowUtc;
  if (duration < AUCTION_LIMITS.minDurationMs || duration > AUCTION_LIMITS.maxDurationMs) {
    return refuse('INVALID_WINDOW', '寄售时长必须在 1 分钟至 7 天之间。');
  }
  if (safeAmount(request.unitPrice, request.count) === null) {
    return refuse('OVERFLOW', '金额超出可结算范围，请降低单价或数量。');
  }
  return {
    ok: true,
    plan: {
      owner: p.id,
      requestId: request.requestId, listingId: request.listingId, itemKey: request.itemKey,
      count: request.count, unitPrice: request.unitPrice,
      currency: request.currency, expiresAtUtc: request.expiresAtUtc,
      expectedRevision: 0,
    },
  };
}

/* ---------------- 投影 ---------------- */

/** 公开卡：只取允许字段；卖家/买家身份与背包信息不出现。 */
export function publicAuctionCard(l: AuctionListing): AuctionListingCard {
  return {
    id: l.id, itemKey: l.itemKey, remaining: l.remaining, unitPrice: l.unitPrice,
    currency: l.currency, expiresAtUtc: l.expiresAtUtc, revision: l.revision,
  };
}

/** 本人卡：只有寄售人本人能拿到；非本人一律 null（不是"空卡"）。 */
export function ownAuctionCard(l: AuctionListing, playerId: string): AuctionOwnCard | null {
  if (l.sellerId !== playerId) return null;
  return {
    ...publicAuctionCard(l),
    status: l.status, totalCount: l.count, createdAtUtc: l.createdAtUtc,
  };
}

/**
 * 坊市视图：公开在售（active 且未到期）+ 本人全部挂单。
 * `listBlockedReason` 由调用方给（功能开关 / 场所资格），本层不读 env。
 */
export function buildAuctionHall(
  p: Player, listings: readonly AuctionListing[], nowUtc: number, listBlockedReason: string | null = null,
): AuctionHallView {
  const open = listings.filter(l => l.status === 'active' && l.expiresAtUtc > nowUtc);
  const own: AuctionOwnCard[] = [];
  for (const listing of listings) {
    const card = ownAuctionCard(listing, p.id);
    if (card) own.push(card);
  }
  const items = auctionItemOptions(p);
  const blocked = listBlockedReason
    ?? (items.some(item => item.tradeable) ? null : '背包里暂时没有可寄售的东西。');
  const access = auctionAccessOf(p.loc);
  return auctionHallView({
    canTrade: access.canTrade, blockedReason: access.blockedReason,
    listings: open.map(publicAuctionCard), own, items,
    fees: {
      listingFeeBp: AUCTION_FEE_POLICY.listingFeeBp,
      minListingFee: AUCTION_FEE_POLICY.minListingFee,
      saleTaxBp: AUCTION_FEE_POLICY.saleTaxBp,
    },
    listBlockedReason: blocked,
  });
}
