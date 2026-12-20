/**
 * AUC-01-A · 拍卖展示契约（前后端共享，无 IO）。
 *
 * 铁律：**公开列表只投影允许字段**。
 * 公开卡只有「物品 / 剩余 / 单价 / 品阶 / 到期 / revision」——不带卖家 id、买家 id、
 * 也不带任何私有任务、背包或钱包信息；本人卡才带状态与创建时间。
 *
 * `auctionHallView()` 会**显式逐字段重建**卡片：调用方即使把更富的对象塞进来，
 * 多余字段也会被丢弃（这是允许字段清单的唯一执行点，不靠"记得别传"）。
 */
export type AuctionViewCurrency = 'low' | 'mid' | 'high';
export type AuctionViewStatus = 'active' | 'sold' | 'cancelled' | 'expired';

/** 公开在售卡：**不含**卖家 / 买家身份。 */
export interface AuctionListingCard {
  id: string;
  itemKey: string;
  remaining: number;
  unitPrice: number;
  currency: AuctionViewCurrency;
  expiresAtUtc: number;
  /** 购买必须带上的乐观并发版本。 */
  revision: number;
}

/** 本人的挂单卡：比公开卡多状态与总数；仍然不含买家身份。 */
export interface AuctionOwnCard extends AuctionListingCard {
  status: AuctionViewStatus;
  totalCount: number;
  createdAtUtc: number;
}

/** 可上架的背包条目（服务端判好"能不能寄售"，前端只摆）。 */
export interface AuctionItemChoice {
  name: string;
  count: number;
  tradeable: boolean;
  reason: string;
}

/**
 * ★ AUC-02-E：竞价卡（只给 active）。
 *
 * 公开信息：物品 / 数量 / 起拍 / 最高价 / 下一次最低出价 / 截止 / revision；
 * 本人信息：`iAmHighest`、`myHeld`（我被锁住的钱）、`isMine`；
 * **不含**卖家 id、买家 id、任何人的钱包或背包。
 */
/** 拍卖场里的公开参拍者（NPC 名可见；玩家只以“你/其他买家”出现）。 */
export interface AuctionBidderView {
  name: string;
  isNamed: boolean;
  hasBid: boolean;
  isLeading: boolean;
}

export interface AuctionBidCardView {
  id: string;
  itemKey: string;
  count: number;
  currency: AuctionViewCurrency;
  startPrice: number;
  highestBid: number | null;
  /** 下一次出价至少多少（服务端算好，前端不做规则）。 */
  minNextBid: number;
  iAmHighest: boolean;
  /** 当前最高出价者的公开称呼：NPC 名 / “你” / “其他买家”；无人出价为 null。 */
  highestBidderLabel: string | null;
  /** 本场公开参拍者：NPC 名 + 是否出过价 / 是否领先；不含玩家身份。 */
  bidders: AuctionBidderView[];
  myHeld: number;
  isMine: boolean;
  endsAtUtc: number;
  revision: number;
  extensions: number;
  status: 'active';
}

export interface AuctionBidView {
  enabled: boolean;
  notice: string;
  /** 远程只读：false 时仍能看，但按钮应禁用。 */
  canTrade: boolean;
  blockedReason: string | null;
  listings: AuctionBidCardView[];
  own: AuctionBidCardView[];
}

/** 费用口径（万分比）：前端只显示，不据此结算。 */
export interface AuctionFeesView {
  listingFeeBp: number;
  minListingFee: number;
  saleTaxBp: number;
}

export interface AuctionHallView {
  notice: string;
  /** 远程只读：false 时仍能看行情，但寄售/购买/撤回按钮应禁用。 */
  canTrade: boolean;
  blockedReason: string | null;
  listings: AuctionListingCard[];
  own: AuctionOwnCard[];
  /** 真实背包里可寄售/不可寄售的条目（含原因）。 */
  items: AuctionItemChoice[];
  fees: AuctionFeesView;
  /** null = 现在可以上架；非空 = 为什么不能（功能未开 / 不在寄售点 / 背包无可交易物）。 */
  listBlockedReason: string | null;
}

function card(l: AuctionListingCard): AuctionListingCard {
  return {
    id: l.id, itemKey: l.itemKey, remaining: l.remaining, unitPrice: l.unitPrice,
    currency: l.currency, expiresAtUtc: l.expiresAtUtc, revision: l.revision,
  };
}

function ownCard(l: AuctionOwnCard): AuctionOwnCard {
  return {
    ...card(l),
    status: l.status, totalCount: l.totalCount, createdAtUtc: l.createdAtUtc,
  };
}

export function auctionHallView(input: {
  listings: readonly AuctionListingCard[];
  own: readonly AuctionOwnCard[];
  items?: readonly AuctionItemChoice[];
  fees?: AuctionFeesView;
  notice?: string;
  canTrade?: boolean;
  blockedReason?: string | null;
  listBlockedReason?: string | null;
}): AuctionHallView {
  return {
    notice: input.notice ?? '坊市寄售：把背包里的东西标价挂出，卖掉后扣成交税，撤单不退还挂单费。',
    canTrade: input.canTrade ?? true,
    blockedReason: input.blockedReason ?? null,
    listings: input.listings.map(card),
    own: input.own.map(ownCard),
    items: (input.items ?? []).map(item => ({
      name: item.name, count: item.count, tradeable: item.tradeable, reason: item.reason,
    })),
    fees: input.fees ?? { listingFeeBp: 200, minListingFee: 1, saleTaxBp: 500 },
    listBlockedReason: input.listBlockedReason ?? null,
  };
}
